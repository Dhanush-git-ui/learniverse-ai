"""Tests for visiting colleges: pick a batch, paste the present students, share one registration link.

The papers hold answer keys, so they are not in git. They are read from
``$QUESTION_BANK_DIR/college_test_papers.json``, shaped as::

    {"college": "AVNIET",
     "batches": [{"name": "Batch 1", "papers": ["1A", "1B"],
                  "sections": [{"name": "Quantitative", "minutes": 20}, ..., {"name": "Coding", "minutes": 45}],
                  "questions": [<workbook row with "section", "marks" and "paper">, ...]}]}

Each student gets one whole paper of their batch, picked at random when they start (a row with an
empty "paper" goes to every student). Every paper of a batch must have the same number of questions
and marks in each section, so every student sits the same pattern. Sections are timed one after
another, and a student may move on to the next section early.

Students have no account here: they register through the test's link. Only the roll numbers the
admin pasted (the students present) can register; the admin can add latecomers while it runs.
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
from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator

from modules.assessment import bank_files
from modules.assessment.assessment_workbooks import CODING, MAX_QUESTIONS, WorkbookQuestion
from modules.assessment.scheduled_tests import KOLKATA, MAX_ROLL_NUMBERS, ScheduledTestInput, as_utc

BANK_FILE = "college_test_papers.json"
# Saved in the test's data: the roll numbers allowed to register, and their names from the admin's list.
ROSTER_KEY = "joinRoster"
BATCH_KEY = "collegeBatch"
JOIN_ROLL = re.compile(r"[A-Z0-9][A-Z0-9./_-]{1,29}")


def clean_roll(value: str) -> str:
    """The same normalisation the registration form applies to a typed roll number."""
    return "".join(str(value).split()).upper()


class PaperQuestion(WorkbookQuestion):
    paper: str = Field(default="", max_length=20)
    source: str = Field(default="", max_length=80)


class Section(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    minutes: int = Field(ge=1, le=480)


class CollegeBatch(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    papers: list[str] = Field(min_length=1, max_length=6)
    sections: list[Section] = Field(min_length=1, max_length=12)
    questions: list[PaperQuestion] = Field(min_length=1, max_length=MAX_QUESTIONS)

    def section_names(self) -> list[str]:
        return [section.name for section in self.sections]

    def check(self) -> None:
        names = self.section_names()
        if len(set(names)) != len(names):
            raise ValueError(f"{self.name} names a section twice")
        for row in self.questions:
            if row.section_name not in names:
                raise ValueError(f'{self.name} row {row.row_number} is in "{row.section_name}", which has no timer')
            if row.paper and row.paper not in self.papers:
                raise ValueError(f'{self.name} row {row.row_number} is in paper "{row.paper}", which the batch does not list')
        # Every paper must deal the same number of questions and marks in each section.
        for name in names:
            shared = [row for row in self.questions if row.section_name == name and not row.paper]
            shapes = {
                paper: sorted(row.marks or "1" for row in self.questions if row.section_name == name and row.paper == paper)
                for paper in self.papers
            }
            if len({tuple(shape) for shape in shapes.values()}) != 1:
                raise ValueError(f'the papers of {self.name} differ in "{name}": '
                                 + ", ".join(f"{paper} has {len(shape)}" for paper, shape in shapes.items()))
            if not shared and not any(shapes.values()):
                raise ValueError(f'{self.name} has no questions in "{name}"')

    def per_student(self) -> list[PaperQuestion]:
        """What one student is dealt: shared rows plus one paper's rows."""
        first = self.papers[0]
        return [row for row in self.questions if not row.paper or row.paper == first]

    def pattern(self) -> dict:
        dealt = self.per_student()
        sections = []
        for section in self.sections:
            rows = [row for row in dealt if row.section_name == section.name]
            sections.append({"name": section.name, "minutes": section.minutes, "questions": len(rows),
                             "marks": float(sum(Decimal(row.marks or "1") for row in rows))})
        return {"name": self.name, "papers": self.papers, "sections": sections,
                "questions": len(dealt), "total_marks": sum(section["marks"] for section in sections),
                "minutes": sum(section.minutes for section in self.sections)}


class CollegePapers(BaseModel):
    college: str = Field(default="College", min_length=1, max_length=80)
    batches: list[CollegeBatch] = Field(min_length=1, max_length=20)


def _bank_path() -> Path:
    try:
        return bank_files.bank_file(BANK_FILE)
    except bank_files.QuestionBankMissing as exc:
        raise HTTPException(503, f"The college test papers are not installed. {exc}") from exc


@lru_cache(maxsize=4)
def _read(path: str, modified: float) -> CollegePapers:
    try:
        papers = CollegePapers.model_validate(json.loads(Path(path).read_text(encoding="utf-8")))
        names = [batch.name for batch in papers.batches]
        if len(set(names)) != len(names):
            raise ValueError("a batch is named twice")
        for batch in papers.batches:
            batch.check()
    except (OSError, ValueError, TypeError, ValidationError) as exc:
        reason = str(exc) if type(exc) is ValueError else type(exc).__name__
        raise HTTPException(503, f"The college test papers ({BANK_FILE}) could not be used: {reason}.") from exc
    return papers


def college_papers() -> CollegePapers:
    path = _bank_path()
    return _read(str(path), path.stat().st_mtime)


def batch_named(name: str) -> CollegeBatch:
    for batch in college_papers().batches:
        if batch.name == name:
            return batch
    raise HTTPException(404, f'There is no batch named "{name}".')


def overview() -> dict:
    """Batches and their patterns, without questions."""
    papers = college_papers()
    return {"college": papers.college, "batches": [batch.pattern() for batch in papers.batches]}


class Student(BaseModel):
    roll_number: str = Field(min_length=1, max_length=40)
    name: str = Field(default="", max_length=120)

    @field_validator("roll_number")
    @classmethod
    def _roll(cls, value: str) -> str:
        roll = clean_roll(value)
        if not JOIN_ROLL.fullmatch(roll):
            raise ValueError(f"{value!r} is not a roll number")
        return roll

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        value = " ".join(value.split())
        # Spreadsheet programs would read this as a formula in the result files.
        return value.lstrip("=+-@")


def _unique(students: list[Student]) -> list[Student]:
    seen: dict[str, Student] = {}
    for student in students:
        if student.roll_number not in seen or (student.name and not seen[student.roll_number].name):
            seen[student.roll_number] = student
    return list(seen.values())


class CollegeTestInput(BaseModel):
    request_id: uuid.UUID
    batch: str = Field(min_length=1, max_length=60)
    title: str = Field(default="", max_length=200)
    scheduled_date: date
    start_time: time
    end_time: time
    students: list[Student] = Field(min_length=1, max_length=MAX_ROLL_NUMBERS)

    @model_validator(mode="after")
    def _dedupe(self):
        self.students = _unique(self.students)
        return self


class AddStudentsInput(BaseModel):
    students: list[Student] = Field(min_length=1, max_length=MAX_ROLL_NUMBERS)


def test_input(payload: CollegeTestInput) -> tuple[ScheduledTestInput, CollegeBatch, str]:
    papers = college_papers()
    batch = batch_named(payload.batch)
    # Rows go in section order so the saved question ids follow the timers.
    order = batch.section_names()
    rows = sorted(batch.questions, key=lambda row: order.index(row.section_name))
    rows = [row.model_copy(update={"row_number": number, "sheet": "", "topic": row.paper or "All papers",
                                   "difficulty": ""})
            for number, row in enumerate(rows, start=2)]
    pattern = batch.pattern()
    per_paper = {section["name"]: section["questions"] for section in pattern["sections"]}
    draws = {name: count for name, count in per_paper.items()
             if count < sum(1 for row in rows if row.section_name == name)}
    title = payload.title.strip() or f"{papers.college} {batch.name} test"
    try:
        scheduled = ScheduledTestInput(
            request_id=payload.request_id, title=title,
            description=f"{papers.college} {batch.name}: papers {', '.join(batch.papers)}.",
            scheduled_date=payload.scheduled_date, start_time=payload.start_time, end_time=payload.end_time,
            duration_minutes=pattern["minutes"], marks_per_question=Decimal(1), questions=rows,
            section_minutes={section.name: section.minutes for section in batch.sections},
            section_draws=draws, open_registration=True, shuffle_questions=False, shuffle_options=True,
            split_coding_marks_evenly=True,
        )
    except ValidationError as exc:
        raise HTTPException(422, " ".join(re.sub(r"^Value error, ", "", issue["msg"]) for issue in exc.errors())) from exc
    if any(row.kind == CODING for row in rows) and "Coding" not in per_paper:
        raise HTTPException(503, f"{batch.name} has coding questions but no Coding section timer.")
    return scheduled, batch, papers.college


def roster_metadata(batch: CollegeBatch, college: str, students: list[Student]) -> dict:
    return {BATCH_KEY: batch.name, "cdcTrainingGroup": f"{college} {batch.name}"[:200],
            ROSTER_KEY: {student.roll_number: student.name for student in students}}


def _decode(value) -> dict:
    if isinstance(value, dict):
        return value
    try:
        return json.loads(value or "{}")
    except (TypeError, ValueError):
        return {}


def allowed_to_join(test_data, roll_number: str) -> bool:
    """A test without a roster takes anyone with the link; one with a roster only its roll numbers."""
    roster = _decode(test_data).get(ROSTER_KEY)
    return roster is None or clean_roll(roll_number) in roster


def _college_test(db, test_id: str, lock: str = "") -> dict:
    db.execute(f"SELECT test_id, title, status, test_data FROM trainer_tests WHERE test_id=%s{lock}", (test_id,))
    test = db.fetchone()
    data = _decode(test["test_data"]) if test else {}
    if not test or BATCH_KEY not in data or test["status"] == "Archived":
        raise HTTPException(404, "There is no college test with that ID.")
    return {**test, "data": data}


def add_students(db, test_id: str, payload: AddStudentsInput, lock: str = "") -> dict:
    """Let more roll numbers register, such as latecomers."""
    test = _college_test(db, test_id, lock)
    data = test["data"]
    roster = dict(data.get(ROSTER_KEY) or {})
    added = [student for student in _unique(payload.students) if student.roll_number not in roster]
    if len(roster) + len(added) > MAX_ROLL_NUMBERS:
        raise HTTPException(422, f"A test can list at most {MAX_ROLL_NUMBERS} students.")
    roster.update({student.roll_number: student.name for student in added})
    data[ROSTER_KEY] = roster
    db.execute("UPDATE trainer_tests SET test_data=%s WHERE test_id=%s", (json.dumps(data), test_id))
    db.commit()
    return {"added": [student.roll_number for student in added], "student_count": len(roster)}


def tests_list(db, now: datetime) -> list[dict]:
    """College tests that are not archived, newest window first, with how many have registered."""
    db.execute("""
        SELECT t.test_id, t.title, t.status, t.test_data, s.starts_at, s.ends_at,
               (SELECT COUNT(*) FROM test_registrations r WHERE r.test_id=t.test_id) AS registered
        FROM trainer_tests t JOIN trainer_test_schedules s ON s.test_id=t.test_id
        WHERE t.status <> 'Archived'
    """)
    tests = []
    for row in db.fetchall():
        data = _decode(row["test_data"])
        if BATCH_KEY not in data:
            continue
        start, end = as_utc(row["starts_at"]), as_utc(row["ends_at"])
        tests.append({
            "id": row["test_id"], "title": row["title"], "batch": data[BATCH_KEY],
            "starts_at": start.isoformat(), "ends_at": end.isoformat(),
            "window": f"{start.astimezone(KOLKATA).strftime('%d %b %Y, %I:%M %p')} to "
                      f"{end.astimezone(KOLKATA).strftime('%I:%M %p')}",
            "student_count": len(data.get(ROSTER_KEY) or {}), "registered": int(row["registered"] or 0),
            "past": now >= end,
        })
    return sorted(tests, key=lambda test: test["starts_at"], reverse=True)
