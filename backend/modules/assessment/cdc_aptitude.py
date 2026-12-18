"""CDC aptitude test: one shared aptitude bank, scheduled for whole training batches.

Two private files in ``$QUESTION_BANK_DIR`` (they hold answer keys and roll numbers, so
they are not in git; build both with ``backend/scripts/build_cdc_aptitude_bank.py``):

``cdc_aptitude_bank.json``::

    {"name": "Aptitude", "track": "...", "per_topic": 4, "extra": 2,
     "questions": [<workbook MCQ row with "topic" and "section">, ...]}

Rows in the "Mixed aptitude" section form the pool for the extra questions; every other
row is in the "Aptitude" section. Each student gets ``per_topic`` questions from every
topic of the main section, plus ``extra`` drawn from the mixed pool. The extras need a
pool of their own: a balanced draw hands leftover places to the same topics for every
student, so drawing them from the main section would never be random.

``cdc_training_rosters.json``::

    {"groups": [{"name": "AIML 1", "roll_numbers": ["25E51A0501", ...]}, ...]}

The admin ticks batches (several or all) and may paste more roll numbers; the server
turns the batches into roll numbers. The test runs 60 minutes, 1 mark per question.
"""
from __future__ import annotations

import json
import re
import uuid
from collections import Counter
from datetime import date, time
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError, field_validator

from modules.assessment import bank_files
from modules.assessment.assessment_workbooks import MAX_QUESTIONS, MCQ, WorkbookQuestion
from modules.assessment.scheduled_tests import MAX_ROLL_NUMBERS, ScheduledTestInput

BANK_FILE = "cdc_aptitude_bank.json"
ROSTER_FILE = "cdc_training_rosters.json"
TEST_MINUTES = 60
MAIN_SECTION = "Aptitude"
EXTRA_SECTION = "Mixed aptitude"


class AptitudeBank(BaseModel):
    name: str = Field(default="Aptitude", min_length=1, max_length=60)
    track: str = Field(default="", max_length=120)
    per_topic: int = Field(default=4, ge=1, le=50)
    extra: int = Field(default=2, ge=0, le=50)
    questions: list[WorkbookQuestion] = Field(min_length=1, max_length=MAX_QUESTIONS)

    def _main(self) -> list[WorkbookQuestion]:
        return [row for row in self.questions if row.section.strip() != EXTRA_SECTION]

    def _extra(self) -> list[WorkbookQuestion]:
        return [row for row in self.questions if row.section.strip() == EXTRA_SECTION]

    def topics(self) -> list[str]:
        return list(dict.fromkeys(row.topic.strip() for row in self._main()))

    def check(self) -> None:
        """Every student must get the same mix, so the bank has to allow an exact draw."""
        if any(row.kind != MCQ for row in self.questions):
            raise ValueError("the aptitude bank holds MCQs only")
        sizes = Counter(row.topic.strip() for row in self._main())
        if "" in sizes:
            raise ValueError("every Aptitude question needs a topic")
        if len(set(sizes.values())) != 1:
            raise ValueError("every topic needs the same number of questions")
        if min(sizes.values()) < self.per_topic:
            raise ValueError(f"every topic needs at least {self.per_topic} questions")
        if len(self._extra()) < self.extra:
            raise ValueError(f"the {EXTRA_SECTION} section needs at least {self.extra} questions")

    def pattern(self) -> dict:
        topics = self.topics()
        count = self.per_topic * len(topics) + self.extra
        return {"topics": topics, "per_topic": self.per_topic, "extra": self.extra,
                "questions": count, "total_marks": count, "minutes": TEST_MINUTES}

    def summary(self) -> dict:
        return {"name": self.name, "track": self.track, "bank_questions": len(self.questions), "pattern": self.pattern()}


class Batch(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers")
    @classmethod
    def _clean(cls, values: list[str]) -> list[str]:
        return list(dict.fromkeys(" ".join(str(value).split()).upper() for value in values if str(value).strip()))


def _bank_path(name: str, label: str) -> Path:
    try:
        return bank_files.bank_file(name)
    except bank_files.QuestionBankMissing as exc:
        raise HTTPException(503, f"The {label} is not installed. {exc}") from exc


@lru_cache(maxsize=4)
def _read_bank(path: str, modified: float) -> AptitudeBank:
    try:
        bank = AptitudeBank.model_validate(json.loads(Path(path).read_text(encoding="utf-8")))
        bank.check()
    except (OSError, ValueError, TypeError, ValidationError) as exc:
        reason = str(exc) if type(exc) is ValueError else type(exc).__name__
        raise HTTPException(503, f"The aptitude bank ({BANK_FILE}) could not be used: {reason}.") from exc
    return bank


@lru_cache(maxsize=4)
def _read_batches(path: str, modified: float) -> tuple[Batch, ...]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        batches = tuple(Batch.model_validate(group) for group in data["groups"])
    except (OSError, ValueError, KeyError, TypeError, ValidationError) as exc:
        raise HTTPException(503, f"The training batches ({ROSTER_FILE}) could not be read: {type(exc).__name__}.") from exc
    names = [batch.name for batch in batches]
    if len(set(names)) != len(names):
        raise HTTPException(503, f"The training batches ({ROSTER_FILE}) name a batch twice.")
    return batches


def aptitude_bank() -> AptitudeBank:
    path = _bank_path(BANK_FILE, "aptitude question bank")
    return _read_bank(str(path), path.stat().st_mtime)


def batches() -> tuple[Batch, ...]:
    path = _bank_path(ROSTER_FILE, "training batch list")
    return _read_batches(str(path), path.stat().st_mtime)


def batch_summaries() -> list[dict]:
    """Batch names and sizes only: roll numbers stay on the server."""
    return [{"name": batch.name, "student_count": len(batch.roll_numbers)} for batch in batches()]


class AptitudeTestInput(BaseModel):
    request_id: uuid.UUID
    title: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=3000)
    scheduled_date: date
    start_time: time
    end_time: time
    batches: list[str] = Field(default_factory=list, max_length=60)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers")
    @classmethod
    def _clean(cls, values: list[str]) -> list[str]:
        rolls = [" ".join(str(value).split()).upper() for value in values]
        return [roll for roll in dict.fromkeys(rolls) if roll]

    @field_validator("batches")
    @classmethod
    def _names(cls, values: list[str]) -> list[str]:
        return list(dict.fromkeys(value.strip() for value in values if value.strip()))


def roll_numbers_for(payload: AptitudeTestInput) -> list[str]:
    known = {batch.name: batch for batch in batches()} if payload.batches else {}
    missing = [name for name in payload.batches if name not in known]
    if missing:
        raise HTTPException(404, "There is no training batch named " + ", ".join(f'"{name}"' for name in missing) + ".")
    rolls = [roll for name in payload.batches for roll in known[name].roll_numbers] + payload.roll_numbers
    rolls = list(dict.fromkeys(rolls))
    if not rolls:
        raise HTTPException(422, "Choose at least one batch or paste the roll numbers of the students who take this test.")
    return rolls


def _row(row: WorkbookQuestion, number: int, section: str) -> WorkbookQuestion:
    return row.model_copy(update={"row_number": number, "sheet": "", "section": section, "marks": "1",
                                  "topic": row.topic.strip() if section == MAIN_SECTION else "Mixed"})


def test_input(payload: AptitudeTestInput) -> tuple[ScheduledTestInput, AptitudeBank, list[str]]:
    bank = aptitude_bank()
    rolls = roll_numbers_for(payload)
    main = [_row(row, number, MAIN_SECTION) for number, row in enumerate(bank._main(), start=2)]
    extra = [_row(row, len(main) + number, EXTRA_SECTION) for number, row in enumerate(bank._extra(), start=2)]
    draws = {MAIN_SECTION: bank.per_topic * len(bank.topics())}
    if bank.extra:
        draws[EXTRA_SECTION] = bank.extra
    title = payload.title.strip() or f"{bank.name} test"
    try:
        scheduled = ScheduledTestInput(
            request_id=payload.request_id, title=title, description=payload.description,
            scheduled_date=payload.scheduled_date, start_time=payload.start_time, end_time=payload.end_time,
            duration_minutes=TEST_MINUTES, marks_per_question=Decimal(1),
            questions=main + (extra if bank.extra else []),
            section_draws=draws, roll_numbers=rolls, shuffle_questions=True, shuffle_options=True,
        )
    except ValidationError as exc:
        raise HTTPException(422, " ".join(re.sub(r"^Value error, ", "", issue["msg"]) for issue in exc.errors())) from exc
    return scheduled, bank, payload.batches
