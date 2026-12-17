"""CDC domain training tests: one question bank per training group, one fixed test pattern.

The banks hold answer keys, so they are not in git. They are read from
``$QUESTION_BANK_DIR/cdc_training_banks.json`` (build it with
``backend/scripts/build_cdc_training_bank.py``), shaped as::

    {"groups": [{"name": "SW 1", "track": "Software Engineering", "questions": [<workbook row>, ...]}]}

Each test runs 60 minutes with one timer for the whole test and is worth 50 marks:

* a bank of MCQs only: 50 MCQs of 1 mark (a smaller bank: all its MCQs, sharing the 50 marks);
* a bank with coding (or, without coding, SQL) questions: 20 MCQs of 1 mark and
  2 practical questions of 15 marks. Coding marks are split evenly across the test cases.

Every student gets their own random draw from the group's whole bank, with questions
and options shuffled. Marks stay with the placement team, as for every scheduled test.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import date, datetime, time
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError, field_validator

from modules.assessment import bank_files
from modules.assessment.assessment_workbooks import CODING, MCQ, SQL, WorkbookQuestion
from modules.assessment.scheduled_tests import MAX_ROLL_NUMBERS, ScheduledTestInput

BANK_FILE = "cdc_training_banks.json"
TEST_MINUTES = 60
TOTAL_MARKS = 50
MCQ_ONLY_COUNT = 50
MIXED_MCQ_COUNT = 20
PRACTICAL_COUNT = 2
PRACTICAL_MARKS = 15
MCQ_SECTION = "MCQ"


class TrainingGroup(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    track: str = Field(default="", max_length=120)
    questions: list[WorkbookQuestion] = Field(default_factory=list)

    @property
    def mcqs(self) -> list[WorkbookQuestion]:
        return [row for row in self.questions if row.kind == MCQ]

    @property
    def practical_kind(self) -> str | None:
        """The type of the two long-answer questions: coding, else SQL, else none."""
        for kind in (CODING, SQL):
            if sum(1 for row in self.questions if row.kind == kind) >= PRACTICAL_COUNT:
                return kind
        return None

    def pattern(self) -> dict:
        practical = self.practical_kind
        target = MIXED_MCQ_COUNT if practical else MCQ_ONLY_COUNT
        mcq_draw = min(target, len(self.mcqs))
        practical_draw = PRACTICAL_COUNT if practical else 0
        mcq_marks = self.mcq_marks_each(mcq_draw, target) * mcq_draw
        return {"mcq_questions": mcq_draw, "mcq_marks": float(mcq_marks), "mcq_marks_each": float(self.mcq_marks_each(mcq_draw, target)),
                "practical_type": {CODING: "Coding", SQL: "SQL"}.get(practical or "", ""),
                "practical_questions": practical_draw, "practical_marks": practical_draw * PRACTICAL_MARKS,
                "total_marks": float(mcq_marks) + practical_draw * PRACTICAL_MARKS, "minutes": TEST_MINUTES}

    @staticmethod
    def mcq_marks_each(draw: int, target: int) -> Decimal:
        """1 mark per MCQ; a bank with fewer MCQs than the pattern spreads the same MCQ marks over
        all of them (40 MCQs for a 50-mark paper are 1.25 each) when that is exact to 0.01."""
        if not draw or draw >= target:
            return Decimal(1)
        each = Decimal(target) / Decimal(draw)
        return each if each == each.quantize(Decimal("0.01")) else Decimal(1)

    def summary(self) -> dict:
        counts = {"mcq": 0, "coding": 0, "sql": 0}
        for row in self.questions:
            key = {MCQ: "mcq", CODING: "coding", SQL: "sql"}.get(row.kind or "")
            if key:
                counts[key] += 1
        return {"name": self.name, "track": self.track, "question_counts": counts, "pattern": self.pattern()}


@lru_cache(maxsize=4)
def _read_bank(path: str, modified: float) -> tuple[TrainingGroup, ...]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        groups = tuple(TrainingGroup.model_validate(group) for group in data["groups"])
    except (OSError, ValueError, KeyError, TypeError, ValidationError) as exc:
        raise HTTPException(503, f"The CDC training bank ({BANK_FILE}) could not be read: {type(exc).__name__}.") from exc
    names = [group.name for group in groups]
    if len(set(names)) != len(names):
        raise HTTPException(503, f"The CDC training bank ({BANK_FILE}) names a group twice.")
    return groups


def training_groups() -> tuple[TrainingGroup, ...]:
    try:
        path = bank_files.bank_file(BANK_FILE)
    except bank_files.QuestionBankMissing as exc:
        raise HTTPException(503, f"The CDC training question bank is not installed. {exc}") from exc
    return _read_bank(str(path), path.stat().st_mtime)


def group_named(name: str) -> TrainingGroup:
    for group in training_groups():
        if group.name == name:
            return group
    raise HTTPException(404, f'There is no training group named "{name}".')


class TrainingTestInput(BaseModel):
    request_id: uuid.UUID
    group: str = Field(min_length=1, max_length=60)
    title: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=3000)
    scheduled_date: date
    start_time: time
    end_time: time
    roll_numbers: list[str] = Field(min_length=1, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers")
    @classmethod
    def _clean(cls, values: list[str]) -> list[str]:
        rolls = [" ".join(str(value).split()).upper() for value in values]
        return [roll for roll in dict.fromkeys(rolls) if roll]


def _row(row: WorkbookQuestion, number: int, section: str, marks) -> WorkbookQuestion:
    # Rows are renumbered on one sheet so the bank's own sheets and sections never collide.
    # The bank's own section (a paper's part, such as "Linked Lists") becomes the topic for a balanced draw.
    return row.model_copy(update={"row_number": number, "sheet": "", "section": section, "marks": str(marks),
                                  "topic": row.topic or (row.section if row.section.strip() != section else "")})


def test_input(payload: TrainingTestInput) -> tuple[ScheduledTestInput, TrainingGroup]:
    group = group_named(payload.group)
    pattern = group.pattern()
    if pattern["mcq_questions"] == 0:
        raise HTTPException(422, f"{group.name} has no MCQs in its question bank.")
    practical = group.practical_kind
    each = Decimal(str(pattern["mcq_marks_each"]))
    rows = [_row(row, number, MCQ_SECTION, each) for number, row in enumerate(group.mcqs, start=2)]
    draws = {MCQ_SECTION: pattern["mcq_questions"]}
    if practical:
        section = "Coding" if practical == CODING else "SQL"
        rows += [_row(row, len(rows) + number, section, PRACTICAL_MARKS)
                 for number, row in enumerate((row for row in group.questions if row.kind == practical), start=2)]
        draws[section] = PRACTICAL_COUNT
    title = payload.title.strip() or f"{group.name} domain test"
    try:
        scheduled = ScheduledTestInput(
            request_id=payload.request_id, title=title, description=payload.description,
            scheduled_date=payload.scheduled_date, start_time=payload.start_time, end_time=payload.end_time,
            duration_minutes=TEST_MINUTES, marks_per_question=Decimal(1), questions=rows,
            section_draws=draws, roll_numbers=payload.roll_numbers, shuffle_questions=True, shuffle_options=True,
            split_coding_marks_evenly=True,
        )
    except ValidationError as exc:
        raise HTTPException(422, " ".join(re.sub(r"^Value error, ", "", issue["msg"]) for issue in exc.errors())) from exc
    return scheduled, group
