"""CDC domain training tests: one question bank per training group, one fixed test pattern.

The banks hold answer keys, so they are not in git. They are read from
``$QUESTION_BANK_DIR/cdc_training_banks.json`` (build it with
``backend/scripts/build_cdc_training_bank.py``), shaped as::

    {"groups": [{"name": "SW 1", "track": "Software Engineering", "year": 3, "questions": [<workbook row>, ...]}]}

``year`` (1 to 4, optional) is the study year the admin page lists the group under.
A year can also have a bank file of its own, ``cdc_training_banks_year3.json`` (1 to 4), in the
same shape: its groups are added and belong to that year. Group names must be unique across the files.

Each test runs 60 minutes with one timer for the whole test and is worth 50 marks:

* a bank of MCQs only: 50 MCQs of 1 mark (a smaller bank: all its MCQs, 1 mark each);
* a bank with coding (or, without coding, SQL) questions: 20 MCQs of 1 mark and
  2 practical questions of 15 marks. Coding marks are split evenly across the test cases.

A bank of MCQs only can set ``"aptitude_percent"``: 40 makes a 50-mark test of 30 MCQs from the
group's bank and 20 from the shared aptitude bank (``cdc_aptitude.py``). A smaller bank keeps the split.

Every student gets their own random draw from the group's whole bank, with questions
and options shuffled. Marks stay with the placement team, as for every scheduled test.
"""
from __future__ import annotations

import json
import random
import re
import uuid
from datetime import date, time
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError, field_validator

from modules.assessment import bank_files, cdc_aptitude
from modules.assessment.assessment_workbooks import CODING, MAX_QUESTIONS, MCQ, SQL, WorkbookQuestion
from modules.assessment.scheduled_tests import MAX_ROLL_NUMBERS, ScheduledTestInput

BANK_FILE = "cdc_training_banks.json"
YEAR_BANK_FILES = {year: f"cdc_training_banks_year{year}.json" for year in range(1, 5)}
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
    year: int | None = Field(default=None, ge=1, le=4)
    aptitude_percent: int = Field(default=0, ge=0, le=90)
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
        percent = 0 if practical else self.aptitude_percent
        mcq_target = MIXED_MCQ_COUNT if practical else round(MCQ_ONLY_COUNT * (100 - percent) / 100)
        mcq_draw = min(mcq_target, len(self.mcqs))
        aptitude_draw = round(mcq_draw * percent / (100 - percent))
        practical_draw = PRACTICAL_COUNT if practical else 0
        # 1 mark per MCQ: a bank with fewer MCQs than the pattern gives all of them, for fewer marks.
        return {"mcq_questions": mcq_draw, "mcq_marks": mcq_draw,
                "aptitude_questions": aptitude_draw, "aptitude_marks": aptitude_draw,
                "practical_type": {CODING: "Coding", SQL: "SQL"}.get(practical or "", ""),
                "practical_questions": practical_draw, "practical_marks": practical_draw * PRACTICAL_MARKS,
                "total_marks": mcq_draw + aptitude_draw + practical_draw * PRACTICAL_MARKS, "minutes": TEST_MINUTES}

    def summary(self) -> dict:
        counts = {"mcq": 0, "coding": 0, "sql": 0}
        for row in self.questions:
            key = {MCQ: "mcq", CODING: "coding", SQL: "sql"}.get(row.kind or "")
            if key:
                counts[key] += 1
        return {"name": self.name, "track": self.track, "year": self.year, "question_counts": counts, "pattern": self.pattern()}


@lru_cache(maxsize=8)
def _read_bank(path: str, modified: float) -> tuple[TrainingGroup, ...]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        groups = tuple(TrainingGroup.model_validate(group) for group in data["groups"])
    except (OSError, ValueError, KeyError, TypeError, ValidationError) as exc:
        raise HTTPException(503, f"The CDC training bank ({Path(path).name}) could not be read: {type(exc).__name__}.") from exc
    return groups


def training_groups() -> tuple[TrainingGroup, ...]:
    try:
        path = bank_files.bank_file(BANK_FILE)
    except bank_files.QuestionBankMissing as exc:
        raise HTTPException(503, f"The CDC training question bank is not installed. {exc}") from exc
    groups = list(_read_bank(str(path), path.stat().st_mtime))
    for year, name in YEAR_BANK_FILES.items():
        extra = path.with_name(name)
        if extra.is_file():
            groups += [group.model_copy(update={"year": year}) for group in _read_bank(str(extra), extra.stat().st_mtime)]
    repeated = bank_files.repeated_names(group.name for group in groups)
    if repeated:
        raise HTTPException(503, f"The CDC training bank files name a group twice: {repeated}. Group names must be unique across all years.")
    return tuple(groups)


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


def _aptitude_rows(count: int, start: int, seed: str) -> list[WorkbookQuestion]:
    """Up to ``count`` aptitude questions, the same number from every topic. A test holds a limited number of
    questions, so the pool is a random part of the bank; the seed keeps it the same when a request is retried."""
    bank = cdc_aptitude.aptitude_bank()
    topics: dict[str, list[WorkbookQuestion]] = {}
    for row in bank._main():
        topics.setdefault(row.topic.strip(), []).append(row)
    picker = random.Random(seed)
    each = count // len(topics)
    rows = [row for members in topics.values() for row in picker.sample(members, min(each, len(members)))]
    return [cdc_aptitude._row(row, number, cdc_aptitude.MAIN_SECTION) for number, row in enumerate(rows, start=start)]


def test_input(payload: TrainingTestInput) -> tuple[ScheduledTestInput, TrainingGroup]:
    group = group_named(payload.group)
    pattern = group.pattern()
    if pattern["mcq_questions"] == 0:
        raise HTTPException(422, f"{group.name} has no MCQs in its question bank.")
    practical = group.practical_kind
    rows = [_row(row, number, MCQ_SECTION, 1) for number, row in enumerate(group.mcqs, start=2)]
    draws = {MCQ_SECTION: pattern["mcq_questions"]}
    if practical:
        section = "Coding" if practical == CODING else "SQL"
        rows += [_row(row, len(rows) + number, section, PRACTICAL_MARKS)
                 for number, row in enumerate((row for row in group.questions if row.kind == practical), start=2)]
        draws[section] = PRACTICAL_COUNT
    if pattern["aptitude_questions"]:
        aptitude = _aptitude_rows(MAX_QUESTIONS - len(rows), len(rows) + 2, str(payload.request_id))
        if len(aptitude) < pattern["aptitude_questions"]:
            raise HTTPException(422, "The aptitude question bank has too few questions for this test.")
        rows += aptitude
        draws[cdc_aptitude.MAIN_SECTION] = pattern["aptitude_questions"]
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
