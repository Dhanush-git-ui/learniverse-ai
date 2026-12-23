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

    {"groups": [{"name": "AIML 1", "students": [{"roll_number": "...", "name": "...", "branch": "..."}]}, ...]}

(``"roll_numbers": [...]`` in place of ``"students"`` also works, without names. A group's
optional ``"year"``, 1 to 4, is the study year the admin page lists the batch under.)
A year can also have a roster file of its own, ``cdc_training_rosters_year3.json`` (1 to 4),
in the same shape: its batches are added to the ones above and belong to that year.
Batch names must be unique across all the files.

The admin ticks batches (several or all), sees their students and can leave some out,
and may paste more roll numbers; the server turns the batches into roll numbers. The test runs 60 minutes, 1 mark per question.
"""
from __future__ import annotations

import json
import re
import uuid
from collections import Counter
from datetime import date, datetime, time, timezone
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator

from modules.assessment import bank_files
from modules.assessment.assessment_workbooks import MAX_QUESTIONS, MCQ, WorkbookQuestion
from modules.assessment.scheduled_tests import KOLKATA, MAX_ROLL_NUMBERS, ScheduledTestInput, as_utc

BANK_FILE = "cdc_aptitude_bank.json"
ROSTER_FILE = "cdc_training_rosters.json"
YEAR_ROSTER_FILES = {year: f"cdc_training_rosters_year{year}.json" for year in range(1, 5)}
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


class Student(BaseModel):
    roll_number: str = Field(min_length=1, max_length=20)
    name: str = Field(default="", max_length=200)
    branch: str = Field(default="", max_length=60)

    @field_validator("roll_number")
    @classmethod
    def _roll(cls, value: str) -> str:
        return " ".join(value.split()).upper()


class Batch(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    year: int | None = Field(default=None, ge=1, le=4)
    students: list[Student] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)

    @model_validator(mode="after")
    def _merge(self):
        # Older files list roll numbers only; both shapes end up as students, in file order, once each.
        known = {student.roll_number for student in self.students}
        extra = [Student(roll_number=roll) for roll in self.roll_numbers if roll.strip()]
        merged = {student.roll_number: student for student in [*self.students, *(s for s in extra if s.roll_number not in known)]}
        self.students = list(merged.values())
        self.roll_numbers = list(merged)
        return self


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


@lru_cache(maxsize=8)
def _read_batches(path: str, modified: float) -> tuple[Batch, ...]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        batches = tuple(Batch.model_validate(group) for group in data["groups"])
    except (OSError, ValueError, KeyError, TypeError, ValidationError) as exc:
        raise HTTPException(503, f"The training batches ({Path(path).name}) could not be read: {type(exc).__name__}.") from exc
    return batches


def aptitude_bank() -> AptitudeBank:
    path = _bank_path(BANK_FILE, "aptitude question bank")
    return _read_bank(str(path), path.stat().st_mtime)


def batches() -> tuple[Batch, ...]:
    path = _bank_path(ROSTER_FILE, "training batch list")
    found = list(_read_batches(str(path), path.stat().st_mtime))
    for year, name in YEAR_ROSTER_FILES.items():
        extra = path.with_name(name)
        if extra.is_file():
            found += [batch.model_copy(update={"year": year}) for batch in _read_batches(str(extra), extra.stat().st_mtime)]
    repeated = bank_files.repeated_names(batch.name for batch in found)
    if repeated:
        raise HTTPException(503, f"The training batch files name a batch twice: {repeated}. Batch names must be unique across all years.")
    return tuple(found)


def batch_summaries() -> list[dict]:
    """Batch names, years and sizes only: roll numbers stay on the server."""
    return [{"name": batch.name, "year": batch.year, "student_count": len(batch.roll_numbers)} for batch in batches()]


def batch_students(name: str) -> dict:
    """One batch's roster for the admin: roll number, name and branch of every student."""
    for batch in batches():
        if batch.name == name:
            return {"name": batch.name, "students": [student.model_dump() for student in batch.students]}
    raise HTTPException(404, f'There is no training batch named "{name}".')


class Pick(BaseModel):
    """Who takes the test: ticked batches, minus left-out students, plus pasted roll numbers."""
    batches: list[str] = Field(default_factory=list, max_length=60)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)
    # Students of the ticked batches whom the admin left out.
    exclude_roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers", "exclude_roll_numbers")
    @classmethod
    def _clean(cls, values: list[str]) -> list[str]:
        rolls = [" ".join(str(value).split()).upper() for value in values]
        return [roll for roll in dict.fromkeys(rolls) if roll]

    @field_validator("batches")
    @classmethod
    def _names(cls, values: list[str]) -> list[str]:
        return list(dict.fromkeys(value.strip() for value in values if value.strip()))


class Audience(Pick):
    """Who takes the test, and when."""
    scheduled_date: date
    start_time: time
    end_time: time


class AptitudeTestInput(Audience):
    request_id: uuid.UUID
    title: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=3000)


def roll_numbers_for(payload: Pick) -> list[str]:
    known = {batch.name: batch for batch in batches()} if payload.batches else {}
    missing = [name for name in payload.batches if name not in known]
    if missing:
        raise HTTPException(404, "There is no training batch named " + ", ".join(f'"{name}"' for name in missing) + ".")
    left_out = set(payload.exclude_roll_numbers)
    rolls = [roll for name in payload.batches for roll in known[name].roll_numbers if roll not in left_out]
    rolls = list(dict.fromkeys(rolls + payload.roll_numbers))
    if not rolls:
        raise HTTPException(422, "Choose at least one batch or paste the roll numbers of the students who take this test.")
    return rolls


def clashes(db, payload: Audience, ignore_test_id: str = "") -> list[dict]:
    """Other scheduled tests whose window overlaps this one and that already include some of these students.
    Only a warning: the admin may still schedule."""
    start = datetime.combine(payload.scheduled_date, payload.start_time, KOLKATA).astimezone(timezone.utc)
    end = datetime.combine(payload.scheduled_date, payload.end_time, KOLKATA).astimezone(timezone.utc)
    if end <= start:
        return []
    try:
        rolls = set(roll_numbers_for(payload))
    except HTTPException:
        return []
    db.execute("""
        SELECT t.test_id, t.title, s.starts_at, s.ends_at
        FROM trainer_tests t JOIN trainer_test_schedules s ON s.test_id=t.test_id
        WHERE t.status <> 'Archived'
    """)
    overlapping = [row for row in db.fetchall() if row["test_id"] != ignore_test_id
                   and as_utc(row["starts_at"]) < end and as_utc(row["ends_at"]) > start]
    found = []
    for row in overlapping:
        db.execute("SELECT roll_number FROM trainer_test_assignments WHERE test_id=%s", (row["test_id"],))
        shared = sorted(rolls & {str(item["roll_number"]).strip().upper() for item in db.fetchall()})
        if shared:
            found.append({
                "test_id": row["test_id"], "title": row["title"],
                "starts_at": as_utc(row["starts_at"]).astimezone(KOLKATA).strftime("%d %b %Y, %I:%M %p"),
                "ends_at": as_utc(row["ends_at"]).astimezone(KOLKATA).strftime("%I:%M %p"),
                "student_count": len(shared), "roll_numbers": shared[:20],
            })
    return sorted(found, key=lambda item: -item["student_count"])


def _row(row: WorkbookQuestion, number: int, section: str) -> WorkbookQuestion:
    # One difficulty for every row: the draw balances (topic, difficulty) pairs, and uneven
    # difficulties within a topic could otherwise move a question from one topic to another.
    return row.model_copy(update={"row_number": number, "sheet": "", "section": section, "marks": "1", "difficulty": "",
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


# ---------------------------------------------------------------------------
# Scheduled aptitude tests: list, change before they start, and readiness checks
# ---------------------------------------------------------------------------

def audience_metadata(payload: Pick) -> dict:
    """Saved with the test so it can be edited or duplicated with the same batches."""
    return {"cdcAptitudeBatches": payload.batches, "cdcAptitudeExcluded": payload.exclude_roll_numbers,
            "cdcAptitudeExtraRolls": payload.roll_numbers}


def _decode(value) -> dict:
    if isinstance(value, dict):
        return value
    try:
        return json.loads(value or "{}")
    except (TypeError, ValueError):
        return {}


def _saved_audience(db, test_id: str, data: dict) -> tuple[list[str], list[str], list[str]]:
    """Batches, left-out rolls and pasted extra rolls of a test. Tests made before the exclusions and extras
    were saved only kept their batches, so those two are worked out from the actual assignments."""
    names = list(data.get("cdcAptitudeBatches") or [])
    if "cdcAptitudeExcluded" in data and "cdcAptitudeExtraRolls" in data:
        return names, list(data.get("cdcAptitudeExcluded") or []), list(data.get("cdcAptitudeExtraRolls") or [])
    db.execute("SELECT roll_number FROM trainer_test_assignments WHERE test_id=%s", (test_id,))
    assigned = [str(row["roll_number"]).upper() for row in db.fetchall()]
    known = {batch.name: batch for batch in batches()}
    in_batches = [roll.upper() for name in names if name in known for roll in known[name].roll_numbers]
    assigned_set, batch_set = set(assigned), set(in_batches)
    excluded = [roll for roll in dict.fromkeys(in_batches) if roll not in assigned_set]
    extras = [roll for roll in assigned if roll not in batch_set]
    return names, excluded, extras


def scheduled_tests_list(db, now: datetime) -> list[dict]:
    """Aptitude tests made from this card (not archived), newest window first."""
    from modules.assessment import test_management

    db.execute("""
        SELECT t.test_id, t.title, t.status, t.test_data, s.starts_at, s.ends_at,
               (SELECT COUNT(*) FROM trainer_test_assignments a WHERE a.test_id=t.test_id) AS assigned_count
        FROM trainer_tests t JOIN trainer_test_schedules s ON s.test_id=t.test_id
        WHERE t.status <> 'Archived' AND t.owner_id NOT LIKE %s
    """, (test_management.SYSTEM_OWNER_PREFIX + "%",))
    rows = [row for row in db.fetchall() if "cdcAptitudeBatches" in _decode(row["test_data"])]
    attempts = test_management.attempt_counts(db, [row["test_id"] for row in rows])
    tests = []
    for row in rows:
        data = _decode(row["test_data"])
        start, end = as_utc(row["starts_at"]), as_utc(row["ends_at"])
        local_start, local_end = start.astimezone(KOLKATA), end.astimezone(KOLKATA)
        started = attempts.get(row["test_id"], 0)
        names, excluded, extras = _saved_audience(db, row["test_id"], data)
        tests.append({
            "id": row["test_id"], "title": row["title"], "status": row["status"],
            "scheduled_date": local_start.date().isoformat(), "start_time": local_start.strftime("%H:%M"),
            "end_time": local_end.strftime("%H:%M"), "starts_at": start.isoformat(), "ends_at": end.isoformat(),
            "batches": names, "exclude_roll_numbers": excluded, "roll_numbers": extras, "assigned_count": int(row["assigned_count"] or 0),
            "attempts": started,
            # Time, batches and students can change until the window opens and nobody has started.
            "editable": not started and now < start and row["status"] != "Completed",
            "past": now >= end,
        })
    return sorted(tests, key=lambda test: test["starts_at"], reverse=True)


class AptitudeEditInput(Audience):
    title: str = Field(min_length=2, max_length=200)


def edit_test(db, test_id: str, payload: AptitudeEditInput, now: datetime, actor: str | None, lock: str = "") -> dict:
    """Change the time, batches and students of an aptitude test before it starts."""
    from modules.assessment import test_management

    test, schedule = test_management._scheduled_test(db, test_id, lock)
    metadata = _decode(test["test_data"])
    if "cdcAptitudeBatches" not in metadata or test["status"] == "Archived":
        raise HTTPException(404, "There is no scheduled aptitude test with that ID.")
    started = test_management.attempt_count(db, test_id)
    if started or now >= as_utc(schedule["starts_at"]):
        raise HTTPException(409, "This test has already started, so its time and batches can't change here. "
                                 "Use Manage on the assessments page to extend it or add students.")
    start = datetime.combine(payload.scheduled_date, payload.start_time, KOLKATA).astimezone(timezone.utc)
    if start <= now:
        raise HTTPException(422, "The new start time must be in the future.")
    rolls = roll_numbers_for(payload)
    change = test_management.ScheduleEditInput(
        title=payload.title, description=schedule.get("description") or "", scheduled_date=payload.scheduled_date,
        start_time=payload.start_time, end_time=payload.end_time,
        shuffle_questions=bool(schedule["shuffle_questions"]), shuffle_options=bool(schedule["shuffle_options"]),
        audience=test_management.AudienceChange(mode="set", roll_numbers=rolls))
    result = test_management.edit_schedule(db, test_id, change, now, lock)
    db.execute("SELECT test_data FROM trainer_tests WHERE test_id=%s", (test_id,))
    saved = _decode((db.fetchone() or {}).get("test_data"))
    group = ", ".join(payload.batches) or "selected students"
    bank_name = str(saved.get("cdcTrainingGroup") or "Aptitude").split(":", 1)[0]
    saved.update(audience_metadata(payload), cdcTrainingGroup=f"{bank_name}: {group}"[:200])
    db.execute("UPDATE trainer_tests SET test_data=%s WHERE test_id=%s", (json.dumps(saved), test_id))
    test_management.record(db, test_id, actor, "aptitude_edited",
                           {"batches": payload.batches, "added": result["added"], "removed": result["removed"]})
    return {**result, "batches": payload.batches}


def readiness(db, payload: Pick) -> dict:
    """Students worth chasing before the test: pasted roll numbers that are in no batch's roster,
    and picked students with no Learniverse test attempt yet (most likely never signed in)."""
    rosters = {student.roll_number: (batch.name, student) for batch in batches() for student in batch.students}
    rolls = roll_numbers_for(payload)
    not_in_roster = [roll for roll in payload.roll_numbers if roll not in rosters]
    seen: set[str] = set()
    for offset in range(0, len(rolls), 500):
        chunk = rolls[offset:offset + 500]
        db.execute("SELECT DISTINCT UPPER(student_roll_number) AS roll FROM test_sessions WHERE UPPER(student_roll_number) IN ("
                   + ",".join(["%s"] * len(chunk)) + ")", tuple(chunk))
        seen.update(str(row["roll"]) for row in db.fetchall())
    never = []
    for roll in rolls:
        if roll in seen or roll in not_in_roster:
            continue
        batch, student = rosters.get(roll, ("", None))
        never.append({"roll_number": roll, "name": student.name if student else "", "batch": batch})
    return {"checked": len(rolls), "not_in_roster": not_in_roster, "no_attempt_yet": never}
