"""Scheduled trainer-test extensions. Attempts still use the assessment runner."""
from datetime import date, datetime, time, timezone
from decimal import Decimal
import json
from pathlib import Path
import random
import re
import uuid
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

from modules.assessment import rules as _rules
from modules.assessment.assessment_workbooks import (
    CODING, FILL_BLANK, LETTERS, MAX_QUESTIONS, MCQ, SQL, WRITTEN, WorkbookQuestion, accepted_answers, keyword_list,
    question_errors,
)


KOLKATA = ZoneInfo("Asia/Kolkata")
SCHEMA_PATH = Path(__file__).resolve().parents[2] / "migrations" / "008_scheduled_trainer_tests.sql"


class AudienceGroup(BaseModel):
    department: str = Field(min_length=1, max_length=100)
    section: str = Field(min_length=1, max_length=40)


class DraftScheduleInput(BaseModel):
    description: str = Field(default="", max_length=3000)
    academic_year: str = Field(min_length=1, max_length=40)
    groups: list[AudienceGroup] = Field(min_length=1, max_length=60)
    scheduled_date: date
    start_time: time
    end_time: time
    shuffle_questions: bool = False
    shuffle_options: bool = False


class BankDraftScheduleInput(DraftScheduleInput):
    """Schedule for a question-bank draft: assigned cohorts or an open registration link."""
    academic_year: str = Field(default="", max_length=40)
    groups: list[AudienceGroup] = Field(default_factory=list, max_length=60)
    open_registration: bool = False
    # Marks taken away for a wrong multiple-choice answer; unanswered questions cost nothing.
    negative_marks: Decimal = Field(default=Decimal("0"), ge=0, le=100, decimal_places=2)

    @model_validator(mode="after")
    def _require_audience(self):
        if not self.open_registration and not (self.academic_year.strip() and self.groups):
            raise ValueError("Select the students, or let them register through a link.")
        return self


ROLL_NUMBER = re.compile(r"[A-Z0-9]{8,12}")
MAX_ROLL_NUMBERS = 3000


class ScheduledTestInput(DraftScheduleInput):
    request_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)
    duration_minutes: int = Field(ge=1, le=480)
    marks_per_question: Decimal = Field(gt=0, le=100, decimal_places=2)
    questions: list[WorkbookQuestion] = Field(min_length=1, max_length=MAX_QUESTIONS)
    # Open registration: students sign themselves up through a link, so no class is selected.
    open_registration: bool = False
    # Marks taken away for a wrong answer; unanswered questions cost nothing.
    negative_marks: Decimal = Field(default=Decimal("0"), ge=0, le=100, decimal_places=2)
    coding_marks_per_question: int | None = Field(default=None, ge=1, le=100)
    # Minutes for each section, taken in order. Empty means one timer for the whole test.
    section_minutes: dict[str, int] = Field(default_factory=dict, max_length=12)
    # Questions each student gets from a section, drawn at random from all of its questions.
    # A section left out gives every student all of its questions.
    section_draws: dict[str, int] = Field(default_factory=dict, max_length=12)
    academic_year: str = Field(default="", max_length=40)
    groups: list[AudienceGroup] = Field(default_factory=list, max_length=60)
    # Students named by roll number, such as a training group; added to any selected sections.
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)
    # Uploaded coding questions earn marks for each passed test case, with no minimum number of cases.
    split_coding_marks_evenly: bool = False

    @field_validator("roll_numbers")
    @classmethod
    def _clean_roll_numbers(cls, values: list[str]) -> list[str]:
        rolls = [" ".join(str(value).split()).upper() for value in values]
        invalid = [roll for roll in rolls if not ROLL_NUMBER.fullmatch(roll)]
        if invalid:
            raise ValueError("Roll numbers are 8 to 12 letters and digits: " + ", ".join(invalid[:5]) + ".")
        return list(dict.fromkeys(rolls))

    @model_validator(mode="after")
    def _require_audience(self):
        if self.open_registration and self.roll_numbers:
            raise ValueError("Use either a registration link or a list of roll numbers, not both.")
        if not self.open_registration and not (self.academic_year.strip() and self.groups) and not self.roll_numbers:
            raise ValueError("Select the students, or let them register through a link.")
        if self.negative_marks > self.marks_per_question:
            raise ValueError("A wrong answer cannot cost more than a correct answer earns.")
        return self


def normalize_cohort_record(record: dict) -> tuple[str, str, str, str]:
    roll = str(record.get("roll_number") or "").strip().upper()
    year = str(record.get("academic_year") or "").strip()
    department = str(record.get("department") or "").strip()
    section = str(record.get("section") or "").strip()
    if not re.fullmatch(r"[A-Z0-9]{8,12}", roll) or not all((year, department, section)):
        raise ValueError("Each cohort record needs a valid roll_number, academic_year, department and section.")
    if len(year) > 40 or len(department) > 100 or len(section) > 40:
        raise ValueError("A cohort field exceeds its maximum length.")
    return roll, year, department, section


def audience_groups(db) -> list[dict]:
    db.execute("""
        SELECT academic_year, department, section, COUNT(*) AS student_count
        FROM student_cohort_memberships
        GROUP BY academic_year, department, section
        ORDER BY academic_year, department, section
    """)
    return db.fetchall()


def _roll_members(db, roll_numbers: list[str], academic_year: str) -> list[dict]:
    """Assignments for listed roll numbers, with class details from the roster where it has them."""
    known = {}
    for offset in range(0, len(roll_numbers), 500):
        batch = roll_numbers[offset:offset + 500]
        db.execute("SELECT roll_number, academic_year, department, section FROM student_cohort_memberships "
                   "WHERE roll_number IN (" + ",".join(["%s"] * len(batch)) + ")", tuple(batch))
        known.update({row["roll_number"]: dict(row) for row in db.fetchall()})
    return [known.get(roll) or {"roll_number": roll, "academic_year": academic_year.strip(), "department": "",
                                "section": ""} for roll in roll_numbers]


def _upload_members(db, payload: "ScheduledTestInput") -> list[dict]:
    if payload.open_registration:
        return []
    members = (_audience_members(db, payload.academic_year, payload.groups)
               if payload.academic_year.strip() and payload.groups else [])
    seen = {row["roll_number"] for row in members}
    return members + [row for row in _roll_members(db, payload.roll_numbers, payload.academic_year)
                      if row["roll_number"] not in seen]


def _audience_members(db, academic_year: str, groups: list[AudienceGroup]) -> list[dict]:
    keys = {(group.department, group.section) for group in groups}
    db.execute(
        "SELECT roll_number, academic_year, department, section FROM student_cohort_memberships WHERE academic_year=%s",
        (academic_year,),
    )
    members = [row for row in db.fetchall() if (row["department"], row["section"]) in keys]
    if {(row["department"], row["section"]) for row in members} != keys:
        raise HTTPException(422, "One or more selected classes or sections have no students in this academic year.")
    return members


def scheduled_receipt(db, test_id: str, admin_id: str | None) -> dict | None:
    """The test a create request already made. With an admin, a test made by someone else is a clash."""
    db.execute("""
        SELECT t.title, t.owner_id, t.test_data, s.question_count,
               (SELECT COUNT(*) FROM trainer_test_assignments a WHERE a.test_id=t.test_id) AS assigned_count
        FROM trainer_tests t JOIN trainer_test_schedules s ON s.test_id=t.test_id WHERE t.test_id=%s
    """, (test_id,))
    saved = db.fetchone()
    if not saved:
        return None
    if admin_id is not None and saved["owner_id"] != admin_id:
        raise HTTPException(409, "This request ID is already in use.")
    data = saved["test_data"]
    data = json.loads(data) if isinstance(data, str) else (data or {})
    return {"id": test_id, "title": saved["title"], "question_count": saved["question_count"],
            "assigned_count": saved["assigned_count"],
            **({"open_registration": True} if data.get("openRegistration") else {})}


def _schedule_window(payload: DraftScheduleInput, now: datetime, duration_minutes: int, *, fit_duration: bool = False):
    if payload.start_time.tzinfo or payload.end_time.tzinfo:
        raise HTTPException(422, "Enter local start and end times in Asia/Kolkata.")
    start = datetime.combine(payload.scheduled_date, payload.start_time, KOLKATA).astimezone(timezone.utc)
    end = datetime.combine(payload.scheduled_date, payload.end_time, KOLKATA).astimezone(timezone.utc)
    if end <= start or end <= now:
        raise HTTPException(422, "End time must be after start time and in the future.")
    if fit_duration and (end - max(start, now)).total_seconds() < duration_minutes * 60:
        raise HTTPException(422, "Allow at least the full assessment duration in the remaining window.")
    return start, end


def _dealt(questions: list[dict]) -> tuple[int, Decimal]:
    """How many questions, and how many marks, each student is dealt."""
    sections: dict[str, list[dict]] = {}
    for question in questions:
        sections.setdefault(question.get("category") or "", []).append(question)
    count, marks = 0, Decimal("0")
    for members in sections.values():
        draw = min(int(members[0].get("section_draw") or len(members)), len(members))
        count += draw
        # Drawn sections have equal marks, so any draw is worth the same.
        marks += (Decimal(str(members[0]["marks"])) * draw if draw < len(members)
                  else Decimal(str(sum(q["marks"] for q in members))))
    return count, marks


def _save_schedule(db, test_id: str, payload: DraftScheduleInput, start, end, questions: list[dict], members: list[dict],
                   question_count: int | None = None):
    db.execute("""
        INSERT INTO trainer_test_schedules
            (test_id, starts_at, ends_at, description, shuffle_questions, shuffle_options, question_count, questions)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
    """, (test_id, start, end, payload.description.strip(), int(payload.shuffle_questions),
          int(payload.shuffle_options), question_count or len(questions), json.dumps(questions, ensure_ascii=False)))
    for offset in range(0, len(members), 150):
        batch = members[offset:offset + 150]
        placeholders = ",".join(["(%s,%s,%s,%s,%s)"] * len(batch))
        params = tuple(
            value for row in batch
            for value in (test_id, row["roll_number"], row["academic_year"], row["department"], row["section"])
        )
        db.execute(
            "INSERT INTO trainer_test_assignments (test_id, roll_number, academic_year, department, section) VALUES " + placeholders,
            params,
        )


def _schedule_metadata(start: datetime, end: datetime, now: datetime) -> dict:
    return {
        "scheduledStartsAt": start.isoformat(),
        "scheduledEndsAt": end.isoformat(),
        "startTime": start.astimezone(KOLKATA).strftime("%d %b %Y, %I:%M %p IST"),
        "endTime": end.astimezone(KOLKATA).strftime("%d %b %Y, %I:%M %p IST"),
        "publishedOn": now.astimezone(KOLKATA).strftime("%d %b %Y, %I:%M %p IST"),
    }


def publish_bank_draft(db, admin_id: str, test_id: str, draft: dict, payload: BankDraftScheduleInput,
                       sections: list[dict], questions: list[dict], now: datetime,
                       extra_metadata: dict | None = None) -> dict:
    duration = sum(section["timeLimit"] for section in sections)
    if not 1 <= duration <= 480:
        raise HTTPException(422, "The combined section duration must be between 1 and 480 minutes.")
    start, end = _schedule_window(payload, now, duration, fit_duration=True)
    penalty = payload.negative_marks
    if penalty:
        mcq_marks = [Decimal(str(q["marks"])) for q in questions if q.get("question_type") == "mcq"]
        if not mcq_marks:
            raise HTTPException(422, "Negative marking applies to multiple-choice questions. Add an MCQ section or set it to 0.")
        if penalty > min(mcq_marks):
            raise HTTPException(422, "A wrong answer cannot cost more than a correct answer earns.")
        questions = [{**q, "penalty": float(penalty)} if q.get("question_type") == "mcq" else q for q in questions]
    members = [] if payload.open_registration else _audience_members(db, payload.academic_year, payload.groups)
    metadata = {
        **_schedule_metadata(start, end, now),
        "scheduled": True,
        "sourceDraftId": draft["test_id"],
        "openRegistration": payload.open_registration,
        "assignedCount": len(members),
        **(extra_metadata or {}),
    }
    db.execute("""
        INSERT INTO trainer_tests (test_id, owner_id, title, role_name, status, total_time, total_score, test_data)
        VALUES (%s,%s,%s,%s,'Published',%s,%s,%s)
    """, (test_id, admin_id, draft["title"], draft["role_name"], duration,
          round(sum(q["marks"] for q in questions), 2), json.dumps(metadata)))
    for position, section in enumerate(sections):
        db.execute("""
            INSERT INTO trainer_test_sections
                (section_id, test_id, name, section_type, time_limit, questions_count, score, position, section_data)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (section["id"], test_id, section["name"], section["type"], section["timeLimit"],
              section["questionsCount"], section["score"], position, json.dumps(section, ensure_ascii=False)))
    _save_schedule(db, test_id, payload, start, end, questions, members)
    db.execute("UPDATE trainer_tests SET status='Archived', updated_at=CURRENT_TIMESTAMP WHERE test_id=%s", (draft["test_id"],))
    return {"id": test_id, "title": draft["title"], "question_count": len(questions), "assigned_count": len(members),
            **({"open_registration": True} if payload.open_registration else {})}


def _require_code_runner() -> None:
    """Refuse now rather than let every student find the compiler switched off."""
    from services.code_runner import policy as code_runner_policy

    if code_runner_policy.current_env() != "development":
        from services.code_runner import client as runner

        runnable, reason = runner.runner_configured(assessment=True)
        if not runnable:
            raise HTTPException(422, f"Coding questions are enabled but code execution is not ready. {reason}")


def _coding_marks() -> list[int]:
    """Marks for the coding questions this server adds to a new uploaded test."""
    # Imported here so scripts that only validate cohorts do not load server settings.
    from config import settings
    from modules.assessment import coding_grader

    count = settings.SCHEDULED_TEST_CODING_QUESTIONS
    if not count:
        return []
    _require_code_runner()
    marks = {int(question["marks"]) for question in coding_grader.assessment_coding_questions()}
    if len(marks) != 1:
        # Students are dealt different questions, so their totals must match.
        raise HTTPException(422, "Give every coding question the same marks.")
    return [marks.pop()] * count


def _row_marks(row: WorkbookQuestion, default: Decimal) -> float:
    return float(Decimal(row.marks)) if row.marks.strip() else float(default)


def _uploaded_question(question_id: str, section: str, row: WorkbookQuestion, payload, timers: dict) -> dict:
    """The saved question for one workbook row, in the shape the assessment runner grades."""
    kind = row.kind
    timer = {"section_minutes": timers[section]} if timers else {}
    topic = row.topic.strip() or (section if kind in {SQL, WRITTEN} else "Uploaded questions")
    # A row of one paper of a multi-paper test (college tests): each student sits one whole paper.
    paper = str(getattr(row, "paper", "") or "").strip()
    base = {"id": question_id, "category": section, "topic": topic,
            "difficulty": row.difficulty.strip().title() or "Medium", "question": row.question.strip(), **timer,
            **({"paper_set": paper} if paper else {})}
    if kind == MCQ:
        return {**base, "question_type": "mcq", "options": [option.strip() for option in row.options],
                "correct_option": row.correct_option.strip().upper(),
                "marks": _row_marks(row, payload.marks_per_question),
                **({"penalty": float(payload.negative_marks)} if payload.negative_marks else {})}
    if kind == FILL_BLANK:
        return {**base, "question_type": "fill_blank", "options": [], "accepted_answers": accepted_answers(row.answer),
                "marks": _row_marks(row, payload.marks_per_question)}
    if kind == CODING:
        details = [row.question.strip()]
        for label, text in (("Input Format", row.input_format), ("Output Format", row.output_format),
                            ("Constraints", row.constraints)):
            if text.strip():
                details.append(f"{label}\n{text.strip()}")
        cases = [{"stdin": case.stdin, "expected": case.expected} for case in row.tests]
        default = Decimal(payload.coding_marks_per_question or 10)
        return {**base, "category": "Coding", "topic": "Coding", "question_type": "coding", "options": [],
                "question": "\n\n".join(details), "test_cases": cases,
                "examples": [{"input": case["stdin"], "output": case["expected"]} for case in cases[:2]],
                "marks": _row_marks(row, default),
                **({"even_split": True} if payload.split_coding_marks_evenly else {}),
                **({"answer": json.dumps({"optimal_code": row.answer.strip()})} if row.answer.strip() else {})}
    marks = _row_marks(row, Decimal(10))
    keywords = keyword_list(row.keywords)
    rubrics = [{"criterion": "Includes the expected keywords", "marks": marks, "signals": keywords}] if keywords else []
    scenario = {**base, "question_type": "scenario", "options": [], "marks": marks, "rubrics": rubrics,
                "explanation": row.answer.strip() if kind == WRITTEN else ""}
    if kind == SQL:
        scenario["reference_sql"] = row.answer.strip()
        scenario["explanation"] = f"Reference query: {row.answer.strip()}"
        if row.schema_sql.strip():
            scenario["schema_sql"] = row.schema_sql
    return scenario


def create_scheduled_test(db, admin_id: str, payload: ScheduledTestInput, now: datetime,
                          extra_metadata: dict | None = None, pool_coding: bool = True) -> dict:
    errors = [
        {"row_number": row.row_number, **({"sheet": row.sheet} if row.sheet else {}), "errors": issues}
        for row, issues in zip(payload.questions, question_errors(payload.questions)) if issues
    ]
    if errors:
        raise HTTPException(422, {"message": "Resolve the workbook errors before creating the test.", "rows": errors})
    if len({(row.sheet, row.row_number) for row in payload.questions}) != len(payload.questions):
        raise HTTPException(422, "Question row numbers must be distinct.")
    if len(payload.title.strip()) < 2:
        raise HTTPException(422, "Enter a test name.")
    test_id = f"scheduled-{payload.request_id}"
    saved = scheduled_receipt(db, test_id, admin_id)
    if saved:
        return saved
    start, end = _schedule_window(payload, now, payload.duration_minutes,
                                  fit_duration=bool(payload.section_minutes))
    members = _upload_members(db, payload)
    uploaded_coding = any(row.kind == CODING for row in payload.questions)
    # Coding questions from the server's pool are added only when the workbook has none of its own.
    # Fixed-pattern tests (CDC training) pass pool_coding=False to keep exactly their own questions.
    coding_marks = [] if uploaded_coding or not pool_coding else _coding_marks()
    if uploaded_coding:
        _require_code_runner()
    if payload.coding_marks_per_question:
        coding_marks = [payload.coding_marks_per_question] * len(coding_marks)
    coding_count = len(coding_marks)
    # Sections keep the order in which they first appear in the workbook.
    names = [row.section_name or "Aptitude" for row in payload.questions]
    order = list(dict.fromkeys(names))
    rows = sorted(zip(names, payload.questions), key=lambda pair: order.index(pair[0]))
    timers = {name.strip(): minutes for name, minutes in payload.section_minutes.items()}
    if timers:
        expected = set(order) | ({"Coding"} if coding_count else set())
        if set(timers) != expected or min(timers.values()) < 1:
            raise HTTPException(422, "Give every section at least 1 minute: " + ", ".join(sorted(expected)) + ".")
        if sum(timers.values()) != payload.duration_minutes:
            raise HTTPException(422, "The section times must add up to the duration.")

    questions = [
        _uploaded_question(f"{test_id}-q{index}", name, row, payload, timers)
        for index, (name, row) in enumerate(rows, start=1)
    ]
    sizes = {name: sum(1 for q in questions if q["category"] == name) for name in order}
    for name, draw in payload.section_draws.items():
        name = name.strip()
        if name not in sizes:
            raise HTTPException(422, f'There is no section named "{name}" to draw questions from.')
        if not 1 <= draw <= sizes[name]:
            raise HTTPException(422, f'Draw 1 to {sizes[name]} questions from "{name}".')
        drawn = [q for q in questions if q["category"] == name]
        if draw < len(drawn) and len({q["question_type"] for q in drawn}) > 1:
            raise HTTPException(422, f'"{name}" mixes question types: draw from a section of one type only.')
        if draw < len(drawn) and len({q["marks"] for q in drawn}) > 1:
            raise HTTPException(422, f'Every question in "{name}" needs the same Marks when students get a random set.')
        for question in drawn:
            question["section_draw"] = draw
    dealt_count, dealt_marks = _dealt(questions)
    total_marks = dealt_marks + sum(coding_marks)
    metadata = {
        **_schedule_metadata(start, end, now),
        "scheduledUpload": True,
        "openRegistration": payload.open_registration,
        "assignedCount": len(members),
        **(extra_metadata or {}),
    }
    kinds = {row.kind for row in payload.questions}
    role_name = "Uploaded MCQ" if kinds == {MCQ} else "Uploaded questions"
    db.execute("""
        INSERT INTO trainer_tests (test_id, owner_id, title, role_name, status, total_time, total_score, test_data)
        VALUES (%s,%s,%s,%s,'Published',%s,%s,%s)
        ON CONFLICT(test_id) DO NOTHING
    """, (test_id, admin_id, payload.title.strip(), role_name, payload.duration_minutes, total_marks,
          json.dumps(metadata)))
    if db.rowcount != 1:
        raise HTTPException(409, "This test request was already submitted. Retry to retrieve the test.")

    # One section row per section of the test, in the order students see them; coding comes last.
    section_order = [name for name in order if name != "Coding"] + ["Coding"]

    def section_kind(members_of_section: list[dict]) -> str:
        types = {q["question_type"] for q in members_of_section}
        return "Coding" if "coding" in types else "MCQ" if types <= {"mcq", "fill_blank"} else "Written"

    groups = [
        (f"s{number}", name, "Coding" if name == "Coding" else section_kind(members_of_section), members_of_section)
        for number, name in enumerate(section_order, start=1)
        for members_of_section in [[q for q in questions if q["category"] == name]]
    ]
    position = 0
    for suffix, label, kind, members_of_section in groups:
        dealt_in_section, marks_in_section = _dealt(members_of_section)
        count = dealt_in_section + (coding_count if kind == "Coding" else 0)
        if not count:
            continue
        score = float(marks_in_section) + (sum(coding_marks) if kind == "Coding" else 0)
        section_id = f"{test_id}-{suffix}"
        section_data = {"id": section_id, "name": label, "type": kind, "questionsCount": count,
                        "timeLimit": payload.duration_minutes, "score": float(score), "questionBreakdown": []}
        db.execute("""
            INSERT INTO trainer_test_sections (section_id, test_id, name, section_type, time_limit, questions_count,
                                               score, position, section_data)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (section_id, test_id, label, kind, payload.duration_minutes, count, score, position,
              json.dumps(section_data)))
        position += 1
    if coding_marks:
        # Placeholders only: each student is dealt a question when they start.
        questions += [
            {"id": f"{test_id}-code{index}", "category": "Coding", "question_type": "coding",
             "coding_slot": True, "marks": marks, "all_or_nothing": True,
             **({"section_minutes": timers["Coding"]} if timers else {})}
            for index, marks in enumerate(coding_marks, start=1)
        ]
    _save_schedule(db, test_id, payload, start, end, questions, members, dealt_count + coding_count)
    return {"id": test_id, "title": payload.title.strip(), "question_count": dealt_count + coding_count,
            "assigned_count": len(members),
            **({"open_registration": True} if payload.open_registration else {})}


def schedule_for(db, test_id: str) -> dict | None:
    db.execute("SELECT * FROM trainer_test_schedules WHERE test_id=%s", (test_id,))
    return db.fetchone()


def assignment_for(db, test_id: str, roll_number: str) -> dict | None:
    db.execute("SELECT * FROM trainer_test_assignments WHERE test_id=%s AND roll_number=%s", (test_id, roll_number))
    return db.fetchone()


INSTITUTION_DOMAIN = "hitam.org"


def email_roll(email: str | None) -> str | None:
    """The roll number in a verified college email (24e51a0426@hitam.org is 24E51A0426)."""
    local, _, domain = (email or "").strip().lower().partition("@")
    roll = local.upper()
    return roll if domain == INSTITUTION_DOMAIN and ROLL_NUMBER.fullmatch(roll) else None


def _alias_roll(key: str, email: str | None) -> str | None:
    # Only a Google sign-in without a roster entry (an LU key) carries a verified email; a link
    # registration (GU key) typed its email itself, so it never claims a roll number.
    roll = email_roll(email) if key.startswith("LU") else None
    return roll if roll != key else None


def student_rolls(record_key: str, email: str | None) -> list[str]:
    """Roll numbers an assignment may name for this student: their record key, and the roll in
    their college email when they signed in without a roster entry (an internal LU key)."""
    key = record_key.strip().upper()
    roll = _alias_roll(key, email)
    return [key] + ([roll] if roll else [])


def claim_assignment(db, test_id: str, record_key: str, email: str | None) -> dict | None:
    """The student's assignment to a scheduled test. An assignment by the roll in their college
    email is bound to their account the first time they start, so the monitor finds the attempt."""
    key = record_key.strip().upper()
    assignment = assignment_for(db, test_id, key)
    if assignment:
        return assignment
    roll = _alias_roll(key, email)
    if not roll:
        return None
    assignment = assignment_for(db, test_id, roll)
    if not assignment:
        return None
    db.execute("SELECT record_key FROM trainer_test_claims WHERE test_id=%s AND roll_number=%s", (test_id, roll))
    claim = db.fetchone()
    if claim is None:
        db.execute("INSERT INTO trainer_test_claims (test_id, roll_number, record_key) VALUES (%s,%s,%s) "
                   "ON CONFLICT (test_id, roll_number) DO NOTHING", (test_id, roll, key))
        db.execute("SELECT record_key FROM trainer_test_claims WHERE test_id=%s AND roll_number=%s", (test_id, roll))
        claim = db.fetchone()
    if not claim or claim["record_key"] != key:
        raise HTTPException(409, "This roll number's test was already started from another account. "
                                 "Contact the placement team.")
    return {**assignment, "roll_number": key, "assigned_roll": roll}


def attempt_key(db, test_id: str, roll_number: str) -> str:
    """The key a scheduled test's attempts are saved under for the roll the monitor and results
    sheet show: a link registration's record key, or the account that claimed an email-matched
    roll. Any other roll is already the key."""
    roll = roll_number.strip().upper()
    db.execute("SELECT record_key FROM test_registrations WHERE test_id=%s AND roll_number=%s", (test_id, roll))
    if person := db.fetchone():
        return person["record_key"]
    db.execute("SELECT record_key FROM trainer_test_claims WHERE test_id=%s AND roll_number=%s", (test_id, roll))
    if claim := db.fetchone():
        return claim["record_key"]
    return roll


def as_utc(value: str | datetime) -> datetime:
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def schedule_status(starts_at, ends_at, now: datetime) -> str:
    if now < as_utc(starts_at):
        return "Upcoming"
    return "Live" if now < as_utc(ends_at) else "Completed"


def exam_rules(saved_questions) -> dict:
    """What a student should know before starting: the cost of a wrong answer and the section timers."""
    questions = json.loads(saved_questions) if isinstance(saved_questions, str) else (saved_questions or [])
    timers = {q.get("category"): q["section_minutes"] for q in questions if q.get("section_minutes")}
    return {"negative_marks": max((q.get("penalty", 0) for q in questions), default=0),
            "sections": [{"name": name, "minutes": minutes} for name, minutes in timers.items()],
            "all_or_nothing_coding": any(q.get("all_or_nothing") for q in questions)}


def draw_quotas(sizes: dict, draw: int) -> dict:
    """How many questions to take from each group (a topic and difficulty) so that every
    student gets the same mix, in proportion to the group sizes. The rounding is the same
    for every student: leftover places go to the largest remainders, then larger groups."""
    total = sum(sizes.values())
    exact = {key: draw * size / total for key, size in sizes.items()}
    quotas = {key: int(value) for key, value in exact.items()}
    order = sorted(sizes, key=lambda key: (-(exact[key] - quotas[key]), -sizes[key], key))
    for key in order[:draw - sum(quotas.values())]:
        quotas[key] += 1
    return quotas


def balanced_sample(items: list, draw: int, group_of) -> list:
    """A random sample of `draw` items with the same number from each group for every student."""
    groups: dict = {}
    for item in items:
        groups.setdefault(group_of(item), []).append(item)
    quotas = draw_quotas({key: len(members) for key, members in groups.items()}, draw)
    return [item for key, members in groups.items() for item in random.sample(members, quotas[key])]


def candidate_questions(schedule: dict) -> list[dict]:
    saved = schedule["questions"]
    questions = json.loads(saved) if isinstance(saved, str) else [dict(question) for question in saved]
    slots = [question for question in questions if question.get("coding_slot")]
    questions = [question for question in questions if not question.get("coding_slot")]
    # A test with several papers gives each student one whole paper, plus the questions every paper shares.
    papers = sorted({str(question["paper_set"]) for question in questions if question.get("paper_set")})
    if papers:
        paper = random.choice(papers)
        questions = [question for question in questions if question.get("paper_set") in (None, "", paper)]
    # Each student gets their own random set from sections with a draw, in the original order.
    pools: dict[str, list[int]] = {}
    for index, question in enumerate(questions):
        if question.get("section_draw"):
            pools.setdefault(question.get("category") or "", []).append(index)
    dropped = set()
    for indexes in pools.values():
        draw = int(questions[indexes[0]]["section_draw"])
        if draw < len(indexes):
            dropped |= set(indexes) - set(balanced_sample(indexes, draw, lambda index: (
                str(questions[index].get("topic") or ""), str(questions[index].get("difficulty") or ""))))
    questions = [question for index, question in enumerate(questions) if index not in dropped]
    if schedule["shuffle_questions"]:
        sections = {}
        for question in questions:
            sections.setdefault(question.get("section_id") or question.get("category"), []).append(question)
        for section in sections.values():
            random.shuffle(section)
        questions = [question for section in sections.values() for question in section]
    if schedule["shuffle_options"]:
        for question in questions:
            if question["question_type"] != "mcq":
                continue
            order = list(range(len(question["options"])))
            random.shuffle(order)
            correct_index = LETTERS.index(question["correct_option"])
            question["options"] = [question["options"][index] for index in order]
            question["correct_option"] = LETTERS[order.index(correct_index)]
    if slots:
        from modules.assessment import coding_grader

        # The marks and rules saved with the test override the question file.
        for slot, question in zip(slots, coding_grader.sample_assessment_coding_questions(len(slots))):
            rules = {key: slot[key] for key in ("marks", "all_or_nothing", "section_minutes") if key in slot}
            questions.append({**question, **rules})
    return questions


def written_sections(saved_questions: list[dict]) -> set[str]:
    """Sections marked by rubric or query (written and SQL answers) rather than an answer key."""
    return {q.get("category") or "" for q in saved_questions
            if q.get("question_type") == "scenario" and q.get("category") != "Coding"}


def _section_marks(db, test_id: str, written: set[str] = frozenset()) -> dict:
    """MCQ, written/SQL and coding marks of each finished attempt of one test."""
    db.execute("""
        SELECT r.session_id, r.section_name, r.marks, r.correct, r.wrong
        FROM section_results r JOIN test_sessions ts ON ts.session_id::text = r.session_id::text
        WHERE ts.test_id=%s
    """, (test_id,))
    totals = {}
    for row in db.fetchall():
        entry = totals.setdefault(str(row["session_id"]), {"mcq_marks": 0.0, "coding_marks": 0.0, "written_marks": 0.0,
                                                           "mcq_correct": 0, "mcq_wrong": 0, "section_marks": {}})
        if row["section_name"] != "Coding":
            entry["section_marks"][row["section_name"]] = float(row["marks"] or 0)
        if row["section_name"] == "Coding":
            entry["coding_marks"] += float(row["marks"] or 0)
        elif row["section_name"] in written:
            entry["written_marks"] += float(row["marks"] or 0)
        else:
            entry["mcq_marks"] += float(row["marks"] or 0)
            entry["mcq_correct"] += int(row["correct"] or 0)
            entry["mcq_wrong"] += int(row["wrong"] or 0)
    return totals


WEAK_TOPIC_PERCENT = 50
# Topic labels the server gives questions that have none of their own.
UNLABELLED_TOPICS = {"", "General", "Uploaded questions", "Coding"}


def _topic_scores(db, test_id: str) -> dict:
    """Correct answers and questions per topic of each finished attempt (coding is reported by marks)."""
    db.execute("""
        SELECT q.session_id, q.topic, q.is_correct
        FROM question_responses q JOIN test_sessions ts ON ts.session_id::text = q.session_id::text
        WHERE ts.test_id=%s AND q.section <> 'Coding'
    """, (test_id,))
    scores: dict = {}
    for row in db.fetchall():
        entry = scores.setdefault(str(row["session_id"]), {}).setdefault(row["topic"] or "", [0, 0])
        entry[0] += 1 if row["is_correct"] in (True, 1, "1", "true", "t") else 0
        entry[1] += 1
    return scores


def weak_topics(topics: dict) -> list[str]:
    """Topics where a student answered fewer than half of their questions correctly, weakest first."""
    rated = [(correct / total, name) for name, (correct, total) in topics.items() if total]
    return [name for share, name in sorted(rated) if share * 100 < WEAK_TOPIC_PERCENT]


def topic_summary(completed: list[dict]) -> list[dict]:
    """The group's share of correct answers in each topic, weakest first."""
    totals: dict = {}
    for student in completed:
        for name, (correct, total) in (student.get("topics") or {}).items():
            entry = totals.setdefault(name, [0, 0, 0])
            entry[0] += correct
            entry[1] += total
            entry[2] += 1 if name in student.get("weak_topics", []) else 0
    rows = [{"topic": name, "correct": correct, "questions": total,
             "percentage": round(correct * 100 / total, 1) if total else 0.0, "weak_students": weak}
            for name, (correct, total, weak) in totals.items()]
    return sorted(rows, key=lambda row: (row["percentage"], row["topic"]))


def results_published(db, test_id: str) -> bool:
    db.execute("SELECT test_data FROM trainer_tests WHERE test_id=%s", (test_id,))
    row = db.fetchone()
    data = (row or {}).get("test_data")
    data = json.loads(data) if isinstance(data, str) else (data or {})
    return bool(data.get("resultsPublished"))


def set_results_published(db, test_id: str, published: bool) -> dict:
    """Release a scheduled test's marks to its students, or take them back."""
    db.execute("SELECT test_data FROM trainer_tests WHERE test_id=%s", (test_id,))
    row = db.fetchone()
    if not row or not test_id.startswith("scheduled-"):
        raise HTTPException(404, "Scheduled test not found.")
    data = row["test_data"]
    data = json.loads(data) if isinstance(data, str) else dict(data or {})
    data["resultsPublished"] = published
    db.execute("UPDATE trainer_tests SET test_data=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s",
               (json.dumps(data), test_id))
    return {"id": test_id, "results_published": published}


def student_result(db, test_id: str, roll_number: str) -> dict | None:
    """A student's own marks and weak topics on a test whose results are published."""
    db.execute("""
        SELECT ts.session_id, r.result_data FROM test_sessions ts
        JOIN trainer_test_results r ON r.session_id=ts.session_id
        WHERE ts.test_id=%s AND ts.student_roll_number=%s AND ts.status IN ('completed', 'auto_submitted', 'disqualified')
        ORDER BY ts.end_time DESC LIMIT 1
    """, (test_id, roll_number))
    row = db.fetchone()
    if not row:
        return None
    data = row["result_data"]
    score = (json.loads(data) if isinstance(data, str) else (data or {})).get("score") or {}
    db.execute("SELECT topic, is_correct FROM question_responses WHERE session_id::text=%s AND section <> 'Coding'",
               (str(row["session_id"]),))
    topics: dict = {}
    for response in db.fetchall():
        entry = topics.setdefault(response["topic"] or "", [0, 0])
        entry[0] += 1 if response["is_correct"] in (True, 1, "1", "true", "t") else 0
        entry[1] += 1
    labelled = {name: score_ for name, score_ in topics.items() if name not in UNLABELLED_TOPICS}
    return {"total": score.get("total"), "max_marks": score.get("max_marks"), "percentage": score.get("percentage"),
            "weak_topics": weak_topics(labelled)}


RESULT_LABELS = {"COMPLETED": "Submitted", "AUTO_SUBMITTED": "Auto-submitted", "DISQUALIFIED": "Disqualified",
                 "IN_PROGRESS": "In progress", "NOT_STARTED": "Absent"}
REVIEW_LABELS = {"flagged": "Flagged for review", "cleared": "Flag cleared", "cancelled": "Cancelled by admin",
                 "zeroed": "Marked zero by admin"}
RESULT_COLUMNS = ("Rank", "Roll Number", "Student Name", "Email", "Department", "Section", "Year", "Result",
                  "MCQ Marks",
                  "Coding Marks", "Total Marks", "Max Marks", "Percentage", "MCQ Correct", "MCQ Wrong",
                  "Violations", "Violation Reasons (IST)", "Review", "Camera", "Started (IST)", "Submitted (IST)")


def violation_reasons(log) -> str:
    """One cell for the sheet: "10:42:05 Exited fullscreen; 10:44:31 Switched tab or app"."""
    def clock(value):
        moment = _rules._as_utc(value)
        return moment.astimezone(KOLKATA).strftime("%H:%M:%S") if moment else ""

    return "; ".join(f"{clock(v.get('at'))} {v.get('label') or v.get('type')}"
                     f"{'' if v.get('counted', True) else ' (not counted)'}".strip() for v in log or [])


def result_sheet(monitor: dict, names: dict) -> list[list]:
    """One row per assigned student: ranked scores first, then everyone else by roll number."""
    def local(value):
        return as_utc(value).astimezone(KOLKATA).strftime("%d %b %Y %H:%M") if value else ""

    def result_priority(student):
        status_order = {"COMPLETED": 3, "AUTO_SUBMITTED": 3, "DISQUALIFIED": 2, "IN_PROGRESS": 1}
        return (status_order.get(student["status"], 0), student.get("total_marks", 0),
                student.get("submitted_at", ""), student.get("started_at", ""))

    attempts = monitor["completed"] + monitor["in_progress"] + monitor["not_started"]
    students = []
    seen_rolls = set()
    seen_emails = set()
    for student in sorted(attempts, key=result_priority, reverse=True):
        roll = student["roll_number"].strip().upper()
        email = (student.get("email") or "").strip().lower()
        if roll in seen_rolls or email in seen_emails:
            continue
        students.append(student)
        seen_rolls.add(roll)
        if email:
            seen_emails.add(email)
    sections = monitor.get("test", {}).get("sections") or []
    has_written = bool(monitor.get("test", {}).get("written_sections"))
    topics = [row["topic"] for row in monitor.get("topic_summary") or []]
    scores = sorted((s["total_marks"] for s in students if s["status"] in {"COMPLETED", "AUTO_SUBMITTED"}),
                    reverse=True)
    rows = []
    for s in students:
        rank = scores.index(s["total_marks"]) + 1 if s["status"] in {"COMPLETED", "AUTO_SUBMITTED"} else ""
        # A typed roll number may match one of our own students; keep the name that was registered.
        name = s["full_name"] if s.get("registered") else names.get(s["roll_number"]) or s["full_name"]
        # Spreadsheet programs must not read typed text as a formula.
        typed = ["'" + value if str(value).startswith(("=", "+", "-", "@")) else value
                 for value in (s["roll_number"], name, s.get("email", ""), s["branch"], s["section"], s.get("year", ""))]
        rows.append([
            rank, *typed, RESULT_LABELS.get(s["status"], s["status"]),
            *(s.get("section_marks", {}).get(name, "") for name in sections),
            s.get("mcq_marks", ""), *([s.get("written_marks", "")] if has_written else []),
            s.get("coding_marks", ""), s.get("total_marks", ""), s.get("max_marks", ""),
            s.get("percentage", ""), s.get("mcq_correct", ""), s.get("mcq_wrong", ""), s.get("violations", ""),
            violation_reasons(s.get("violation_log")),
            REVIEW_LABELS.get(s.get("review"), ""),
            "No camera" if s.get("no_camera") else "",
            local(s.get("started_at")), local(s.get("submitted_at")),
            *(f"{s['topics'][name][0]}/{s['topics'][name][1]}" if name in (s.get("topics") or {}) else ""
              for name in topics),
            *(["; ".join(s.get("weak_topics", []))] if topics else []),
        ])
    rows.sort(key=lambda row: (row[0] == "", row[0] or 0, row[1]))
    columns = list(RESULT_COLUMNS)
    if has_written:
        columns.insert(columns.index("Coding Marks"), "Written/SQL Marks")
    at = columns.index("MCQ Marks")
    columns[at:at] = [f"{name} Marks" for name in sections]
    if topics:
        columns += [f"{name} (correct)" for name in topics] + [f"Weak areas (below {WEAK_TOPIC_PERCENT}%)"]
    return [columns, *rows]


def get_scheduled_monitor(db, test_id: str) -> dict:
    db.execute("""
        SELECT t.title, t.status, t.test_data, s.starts_at, s.ends_at, s.questions
        FROM trainer_tests t JOIN trainer_test_schedules s ON s.test_id=t.test_id WHERE t.test_id=%s
    """, (test_id,))
    test = db.fetchone()
    if not test:
        raise HTTPException(404, "Assessment drive not found.")
    db.execute("""
        SELECT a.roll_number, a.department, a.section, ts.session_id, ts.student_name, ts.status,
               ts.start_time, ts.deadline_at, ts.end_time, ts.total_marks, ts.percentage,
               ts.suspicious_events, t.total_score, h.current_question_index, h.last_heartbeat,
               a.academic_year, r.roll_number AS registered_roll, r.full_name AS registered_name, r.email
        FROM trainer_test_assignments a JOIN trainer_tests t ON t.test_id=a.test_id
        LEFT JOIN test_registrations r ON r.test_id=a.test_id AND r.record_key=a.roll_number
        LEFT JOIN trainer_test_claims c ON c.test_id=a.test_id AND c.roll_number=a.roll_number
        LEFT JOIN test_sessions ts ON ts.session_id=(
            -- One row per student, even after a retake: an attempt in progress, else their best result.
            SELECT pick.session_id FROM test_sessions pick
            WHERE pick.test_id=a.test_id AND pick.student_roll_number=COALESCE(c.record_key, a.roll_number)
            ORDER BY CASE WHEN pick.status='started' THEN 0 WHEN pick.status IN ('completed', 'auto_submitted') THEN 1
                          WHEN pick.status='disqualified' THEN 2 ELSE 3 END,
                     pick.total_marks DESC NULLS LAST, pick.start_time DESC, pick.session_id DESC LIMIT 1
        )
        LEFT JOIN test_candidate_sessions h ON h.id=(
            SELECT live.id FROM test_candidate_sessions live
            WHERE live.test_id=a.test_id AND live.session_id=ts.session_id::text
                 AND live.roll_number=COALESCE(c.record_key, a.roll_number) ORDER BY live.last_heartbeat DESC, live.id LIMIT 1
        )
        WHERE a.test_id=%s ORDER BY a.roll_number
    """, (test_id,))
    rows = db.fetchall()
    saved = test["questions"]
    saved = json.loads(saved) if isinstance(saved, str) else (saved or [])
    written = written_sections(saved)
    marks = _section_marks(db, test_id, written)
    topic_scores = _topic_scores(db, test_id)
    # Topics are reported only when the questions carry their own (a CDC bank, or a Topic column).
    labelled = {name for scores in topic_scores.values() for name in scores} - UNLABELLED_TOPICS
    groups = {"completed": [], "in_progress": [], "not_started": []}
    for row in rows:
        roll = row["registered_roll"] or row["roll_number"]
        events = row.get("suspicious_events") or []
        camera = {"violations": len(_rules.counted_events(events)),
                  "no_camera": any(event.get("type") == _rules.NO_CAMERA_EVENT for event in events),
                  "violation_log": _rules.violation_log(events),
                  "review": _rules.review_state(events, row["status"])}
        common = {"roll_number": roll, "branch": row["department"], "section": row["section"],
                  "year": row["academic_year"], "email": row["email"] or "",
                  "full_name": row["registered_name"] or row["student_name"] or roll,
                  "registered": row["registered_roll"] is not None}
        topics = {name: tuple(score) for name, score in topic_scores.get(str(row["session_id"]), {}).items()
                  if name in labelled}
        if row["session_id"] is None:
            groups["not_started"].append({**common, "status": "NOT_STARTED"})
        elif row["status"] in {"completed", "auto_submitted", "disqualified"}:
            groups["completed"].append({
                **common, "session_id": str(row["session_id"]), "status": row["status"].upper(), "total_marks": float(row["total_marks"] or 0),
                "max_marks": float(row["total_score"]), "percentage": float(row["percentage"] or 0),
                "submitted_at": str(row["end_time"] or ""), **camera,
                "started_at": str(row["start_time"] or ""),
                **marks.get(str(row["session_id"]), {"mcq_marks": 0.0, "coding_marks": 0.0, "written_marks": 0.0,
                                                     "mcq_correct": 0, "mcq_wrong": 0}),
                **({"topics": topics, "weak_topics": weak_topics(topics)} if labelled else {}),
            })
        else:
            groups["in_progress"].append({
                **common, "status": "IN_PROGRESS", "session_id": str(row["session_id"]),
                "started_at": str(row["start_time"]), "last_heartbeat": str(row["last_heartbeat"] or row["start_time"]),
                "deadline_at": as_utc(row["deadline_at"]).isoformat(),
                "current_question": row["current_question_index"] or 1,
                **camera,
            })
    data = test["test_data"]
    data = json.loads(data) if isinstance(data, str) else (data or {})
    metrics = {key: len(value) for key, value in groups.items()}
    sections = list(dict.fromkeys(q.get("category") for q in saved if q.get("category") not in (None, "Coding")))
    return {
        "status": "success",
        "test": {"id": test_id, "test_name": test["title"], "scheduled_upload": True,
                 "sections": [] if sections == ["Aptitude"] else sections,
                 "written_sections": sorted(written),
                 "open_registration": bool(data.get("openRegistration")),
                 **({"cdc_training_group": data["cdcTrainingGroup"]} if data.get("cdcTrainingGroup") else {}),
                 "results_published": bool(data.get("resultsPublished"))},
        "metrics": {**metrics, "total_registered": sum(metrics.values())},
        "topic_summary": topic_summary(groups["completed"]) if labelled else [],
        **groups,
    }
