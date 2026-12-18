"""Change, re-run and copy scheduled tests from the admin panel.

Every attempt saves the questions it was dealt, and grading reads that saved copy, so a change here
never alters an attempt that has already started. Changes that would treat students in the same
sitting differently (the opening time, shuffling, the questions) are refused once anyone has started.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
import json
from types import SimpleNamespace
import uuid
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

from modules.assessment.assessment_workbooks import LETTERS, MAX_QUESTIONS
from modules.assessment import scheduled_tests
from modules.assessment.scheduled_tests import (
    KOLKATA, MAX_ROLL_NUMBERS, ROLL_NUMBER, AudienceGroup, DraftScheduleInput,
)

# Tests that the server makes for itself (weekly practice) are not shown or changed here.
SYSTEM_OWNER_PREFIX = "system:"


def _decode(value, fallback):
    if value is None or value == "":
        return fallback
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return fallback


def attempt_count(db, test_id: str) -> int:
    db.execute("SELECT COUNT(*) AS n FROM test_sessions WHERE test_id=%s", (test_id,))
    row = db.fetchone()
    return int((row or {}).get("n") or 0)


def attempt_counts(db, test_ids: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for offset in range(0, len(test_ids), 500):
        batch = test_ids[offset:offset + 500]
        if not batch:
            continue
        db.execute("SELECT test_id, COUNT(*) AS n FROM test_sessions WHERE test_id IN ("
                   + ",".join(["%s"] * len(batch)) + ") GROUP BY test_id", tuple(batch))
        counts.update({row["test_id"]: int(row["n"]) for row in db.fetchall()})
    return counts


def _scheduled_test(db, test_id: str, lock: str = "") -> tuple[dict, dict]:
    db.execute("SELECT test_id, owner_id, title, role_name, status, total_time, total_score, test_data "
               "FROM trainer_tests WHERE test_id=%s" + lock, (test_id,))
    test = db.fetchone()
    if not test or str(test["owner_id"]).startswith(SYSTEM_OWNER_PREFIX):
        raise HTTPException(404, "Test not found.")
    schedule = scheduled_tests.schedule_for(db, test_id)
    if not schedule:
        raise HTTPException(409, "Only published tests with a schedule can be changed here. Open a draft to edit it.")
    return dict(test), dict(schedule)


# ---------------------------------------------------------------------------
# Edit the details of a published test
# ---------------------------------------------------------------------------

class AudienceChange(BaseModel):
    """Students to add to a test, or (before anyone starts) the full new list of students.

    "set" names every student who should be on the test, picked one by one: students not named are taken
    off, which is refused for anyone who has started.
    """
    mode: Literal["keep", "add", "replace", "set"] = "keep"
    academic_year: str = Field(default="", max_length=40)
    groups: list[AudienceGroup] = Field(default_factory=list, max_length=60)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)
    open_registration: bool = False

    @field_validator("roll_numbers")
    @classmethod
    def _clean_rolls(cls, values: list[str]) -> list[str]:
        return _clean_roll_numbers(values)

    @model_validator(mode="after")
    def _require_students(self):
        if self.mode in {"add", "set"} and self.open_registration:
            raise ValueError("Students join a link test by registering; there is no one to add.")
        if self.mode == "set" and not self.roll_numbers:
            raise ValueError("Pick at least one student.")
        if self.mode != "keep" and not self.open_registration and not (
                (self.academic_year.strip() and self.groups) or self.roll_numbers):
            raise ValueError("Choose classes or enter roll numbers.")
        return self


def _clean_roll_numbers(values: list[str]) -> list[str]:
    rolls = [" ".join(str(value).split()).upper() for value in values]
    rolls = [roll for roll in rolls if roll]
    invalid = [roll for roll in rolls if not ROLL_NUMBER.fullmatch(roll)]
    if invalid:
        raise ValueError("Roll numbers are 8 to 12 letters and digits: " + ", ".join(invalid[:5]) + ".")
    return list(dict.fromkeys(rolls))


class ScheduleEditInput(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=3000)
    scheduled_date: date
    start_time: time
    end_time: time
    shuffle_questions: bool = False
    shuffle_options: bool = False
    audience: AudienceChange = Field(default_factory=AudienceChange)
    # For a test on hold: False releases it to students for the saved window. Left out, it stays on hold.
    hold: bool | None = None


def _window(scheduled_date: date, start_time: time, end_time: time) -> tuple[datetime, datetime]:
    if start_time.tzinfo or end_time.tzinfo:
        raise HTTPException(422, "Enter local start and end times in Asia/Kolkata.")
    start = datetime.combine(scheduled_date, start_time, KOLKATA).astimezone(timezone.utc)
    end = datetime.combine(scheduled_date, end_time, KOLKATA).astimezone(timezone.utc)
    if end <= start:
        raise HTTPException(422, "End time must be after start time.")
    return start, end


def _members(db, audience) -> list[dict]:
    return scheduled_tests._upload_members(db, audience)


def _insert_members(db, test_id: str, members: list[dict]) -> int:
    added = 0
    for row in members:
        db.execute("""
            INSERT INTO trainer_test_assignments (test_id, roll_number, academic_year, department, section)
            VALUES (%s,%s,%s,%s,%s) ON CONFLICT (test_id, roll_number) DO NOTHING
        """, (test_id, row["roll_number"], row["academic_year"], row["department"], row["section"]))
        added += max(db.rowcount, 0)
    return added


def _assigned(db, test_id: str) -> int:
    db.execute("SELECT COUNT(*) AS n FROM trainer_test_assignments WHERE test_id=%s", (test_id,))
    return int((db.fetchone() or {}).get("n") or 0)


def edit_schedule(db, test_id: str, payload: ScheduleEditInput, now: datetime, lock: str = "") -> dict:
    test, schedule = _scheduled_test(db, test_id, lock)
    if test["status"] == "Archived":
        raise HTTPException(409, "Archived tests cannot be changed. Duplicate or re-conduct it instead.")
    started = attempt_count(db, test_id)
    old_start = scheduled_tests.as_utc(schedule["starts_at"])
    old_end = scheduled_tests.as_utc(schedule["ends_at"])
    start, end = _window(payload.scheduled_date, payload.start_time, payload.end_time)
    if end <= now and end != old_end:
        raise HTTPException(422, "The closing time must be in the future.")
    # The same rule as creating the test: section timers need the whole duration inside the window.
    timed = any(question.get("section_minutes") for question in _decode(schedule["questions"], []))
    if (timed and (start, end) != (old_start, old_end)
            and (end - max(start, now)).total_seconds() < int(test["total_time"] or 0) * 60):
        raise HTTPException(422, "Allow at least the full assessment duration in the remaining window.")
    metadata = _decode(test["test_data"], {})
    if started:
        if start != old_start:
            raise HTTPException(409, f"{started} student(s) have already started, so the opening time can't change. "
                                     "You can still move the closing time later.")
        if end < old_end:
            raise HTTPException(409, f"{started} student(s) have already started, so the window can only be extended.")
        if (bool(payload.shuffle_questions) != bool(schedule["shuffle_questions"])
                or bool(payload.shuffle_options) != bool(schedule["shuffle_options"])):
            raise HTTPException(409, "Students have already started, so shuffling can't change now.")
        if payload.audience.mode == "replace":
            raise HTTPException(409, "Students have already started, so you can add students but not replace the list.")

    audience = payload.audience
    open_link = bool(metadata.get("openRegistration"))
    changes: dict = {"added": [], "removed": []}
    if audience.mode == "add":
        if open_link:
            raise HTTPException(409, "Students join this test through its link; there is no list to add to.")
        _insert_members(db, test_id, _members(db, audience))
    elif audience.mode == "replace":
        db.execute("SELECT 1 FROM test_registrations WHERE test_id=%s LIMIT 1", (test_id,))
        if db.fetchone():
            raise HTTPException(409, "Students have already registered through the link, so the list can't be replaced.")
        db.execute("DELETE FROM trainer_test_assignments WHERE test_id=%s", (test_id,))
        _insert_members(db, test_id, _members(db, audience))
        open_link = audience.open_registration
    elif audience.mode == "set":
        if open_link:
            raise HTTPException(409, "Students join this test through its link; there is no list to pick from.")
        changes = set_students(db, test_id, audience.roll_numbers)

    db.execute("""
        UPDATE trainer_test_schedules SET starts_at=%s, ends_at=%s, description=%s, shuffle_questions=%s,
            shuffle_options=%s WHERE test_id=%s
    """, (start, end, payload.description.strip(), int(payload.shuffle_questions), int(payload.shuffle_options),
          test_id))
    published_on = metadata.get("publishedOn")
    metadata.update(scheduled_tests._schedule_metadata(start, end, now))
    if published_on:
        metadata["publishedOn"] = published_on
    metadata["openRegistration"] = open_link
    metadata["assignedCount"] = 0 if open_link else _assigned(db, test_id)
    # Reopening a finished test brings it back to the student list; a test on hold stays hidden
    # until the admin releases it.
    status = "Published" if test["status"] == "Completed" else test["status"]
    if test["status"] == ON_HOLD and payload.hold is False:
        status = "Published"
    db.execute("UPDATE trainer_tests SET title=%s, status=%s, test_data=%s, updated_at=CURRENT_TIMESTAMP "
               "WHERE test_id=%s", (payload.title.strip(), status, json.dumps(metadata), test_id))
    return {"id": test_id, "title": payload.title.strip(), "assigned_count": metadata["assignedCount"],
            "attempts": started, "added": changes["added"], "removed": changes["removed"],
            **({"open_registration": True} if open_link else {})}


# ---------------------------------------------------------------------------
# View and edit the questions of a published test
# ---------------------------------------------------------------------------

EDITABLE_TYPES = {"mcq", "fill_blank", "scenario", "coding"}


class QuestionEdit(BaseModel):
    """One question as the admin left it. A question with no id is a new multiple-choice question."""
    id: str | None = Field(default=None, max_length=200)
    section: str = Field(default="", max_length=200)
    question: str = Field(min_length=1, max_length=8000)
    options: list[str] = Field(default_factory=list, max_length=len(LETTERS))
    correct_option: str = Field(default="", max_length=1)
    accepted_answers: list[str] = Field(default_factory=list, max_length=20)
    marks: Decimal = Field(gt=0, le=100, decimal_places=2)
    explanation: str = Field(default="", max_length=4000)


class QuestionsEditInput(BaseModel):
    questions: list[QuestionEdit] = Field(min_length=1, max_length=MAX_QUESTIONS)


def _section_key(question: dict) -> str:
    return str(question.get("section_name") or question.get("category") or "")


def question_view(db, test_id: str) -> dict:
    test, schedule = _scheduled_test(db, test_id)
    questions = _decode(schedule["questions"], [])
    items = []
    for question in questions:
        if question.get("coding_slot"):
            items.append({"id": question["id"], "section": "Coding", "question_type": "coding_slot",
                          "question": "A coding question is picked for each student when they start.",
                          "marks": question.get("marks"), "editable": False})
            continue
        kind = question.get("question_type")
        items.append({
            "id": question["id"], "section": _section_key(question), "question_type": kind,
            "question": question.get("question") or "", "options": question.get("options") or [],
            "correct_option": question.get("correct_option") or "",
            "accepted_answers": question.get("accepted_answers") or [],
            "marks": question.get("marks"), "penalty": question.get("penalty") or 0,
            "explanation": question.get("explanation") or "",
            "topic": question.get("topic") or "", "difficulty": question.get("difficulty") or "",
            "section_draw": question.get("section_draw"),
            "editable": kind in EDITABLE_TYPES,
        })
    return {"id": test_id, "title": test["title"], "attempts": attempt_count(db, test_id), "questions": items}


def _money(value) -> Decimal:
    try:
        return Decimal(str(value))
    except InvalidOperation:
        return Decimal(0)


def _apply_edit(original: dict, edit: QuestionEdit) -> dict:
    kind = original.get("question_type")
    if kind not in EDITABLE_TYPES:
        raise HTTPException(422, f"Question {original['id']} can't be edited here.")
    updated = {**original, "question": edit.question.strip(), "marks": float(edit.marks)}
    if not updated["question"]:
        raise HTTPException(422, "Every question needs text.")
    if edit.explanation.strip() or kind in {"mcq", "fill_blank"}:
        updated["explanation"] = edit.explanation.strip()
    if kind == "mcq":
        options = [option.strip() for option in edit.options]
        correct = edit.correct_option.strip().upper()
        if not 2 <= len(options) <= len(LETTERS) or any(not option for option in options):
            raise HTTPException(422, f"Give each multiple-choice question 2 to {len(LETTERS)} options with text.")
        if len({option.casefold() for option in options}) != len(options):
            raise HTTPException(422, "The options of a question must be different.")
        if correct not in LETTERS[:len(options)]:
            raise HTTPException(422, "Choose the correct option for every multiple-choice question.")
        if _money(updated.get("penalty") or 0) > edit.marks:
            raise HTTPException(422, "A wrong answer cannot cost more than a correct answer earns.")
        updated.update(options=options, correct_option=correct)
    elif kind == "fill_blank":
        answers = [answer.strip() for answer in edit.accepted_answers if answer.strip()]
        if not answers:
            raise HTTPException(422, "Give every fill-in-the-blank question at least one accepted answer.")
        updated["accepted_answers"] = answers
    elif kind == "scenario":
        # Rubric marks follow the question's marks when there is a single rubric.
        rubrics = original.get("rubrics") or []
        if len(rubrics) == 1:
            updated["rubrics"] = [{**rubrics[0], "marks": float(edit.marks)}]
    return updated


def _new_mcq(test_id: str, edit: QuestionEdit, sibling: dict) -> dict:
    template = {key: sibling[key] for key in ("category", "section_id", "section_name", "section_minutes",
                                               "section_draw", "penalty") if key in sibling}
    question = {"id": f"{test_id}-e{uuid.uuid4().hex[:10]}", **template, "question_type": "mcq",
                "topic": sibling.get("topic") or "General", "difficulty": "Medium",
                "question": "", "options": [], "correct_option": "", "marks": 1}
    return _apply_edit(question, edit)


def edit_questions(db, test_id: str, payload: QuestionsEditInput, lock: str = "") -> dict:
    test, schedule = _scheduled_test(db, test_id, lock)
    if test["status"] == "Archived":
        raise HTTPException(409, "Archived tests cannot be changed. Duplicate or re-conduct it instead.")
    started = attempt_count(db, test_id)
    if started:
        raise HTTPException(409, f"{started} student(s) have already started this test, so its questions are fixed. "
                                 "Re-conduct it to run a changed version.")
    saved = _decode(schedule["questions"], [])
    slots = [question for question in saved if question.get("coding_slot")]
    by_id = {str(question["id"]): question for question in saved if not question.get("coding_slot")}
    first_in_section: dict[str, dict] = {}
    for question in by_id.values():
        first_in_section.setdefault(_section_key(question), question)

    seen: set[str] = set()
    updated: list[dict] = []
    for edit in payload.questions:
        if edit.id and edit.id in seen:
            raise HTTPException(422, "A question appears twice.")
        if edit.id:
            original = by_id.get(edit.id)
            if not original:
                raise HTTPException(409, "This test changed. Reload its questions and try again.")
            seen.add(edit.id)
            updated.append(_apply_edit(original, edit))
            continue
        sibling = first_in_section.get(edit.section.strip())
        if not sibling or sibling.get("question_type") != "mcq":
            raise HTTPException(422, "New questions can be added to multiple-choice sections only.")
        updated.append(_new_mcq(test_id, edit, sibling))

    # Keep sections together in their original order; new questions follow their section.
    order = list(dict.fromkeys(_section_key(question) for question in saved if not question.get("coding_slot")))
    updated.sort(key=lambda question: order.index(_section_key(question)))

    sections: dict[str, list[dict]] = {}
    for question in updated:
        sections.setdefault(_section_key(question), []).append(question)
    for name, members in sections.items():
        draw = members[0].get("section_draw")
        if draw:
            draw = min(int(draw), len(members))
            for question in members:
                question["section_draw"] = draw
            if draw < len(members) and len({_money(q["marks"]) for q in members}) > 1:
                raise HTTPException(422, f'Every question in "{name}" needs the same marks, because each student '
                                         "gets a random set from it.")

    final = updated + slots
    dealt_count, dealt_marks = scheduled_tests._dealt(updated)
    slot_marks = sum(_money(slot.get("marks") or 0) for slot in slots)
    question_count = dealt_count + len(slots)
    total = float(dealt_marks + slot_marks)
    db.execute("UPDATE trainer_test_schedules SET questions=%s, question_count=%s WHERE test_id=%s",
               (json.dumps(final, ensure_ascii=False), question_count, test_id))
    db.execute("UPDATE trainer_tests SET total_score=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s",
               (round(total, 2), test_id))
    _refresh_sections(db, test_id, updated, slots)
    return {"id": test_id, "question_count": question_count, "total_score": round(total, 2)}


def _refresh_sections(db, test_id: str, questions: list[dict], slots: list[dict]) -> None:
    """Bring the stored section counts and marks in line with the edited questions."""
    db.execute("SELECT section_id, name, section_type, section_data FROM trainer_test_sections "
               "WHERE test_id=%s ORDER BY position", (test_id,))
    for row in db.fetchall():
        members = [q for q in questions if q.get("section_id") == row["section_id"]] or \
                  [q for q in questions if not q.get("section_id") and q.get("category") == row["name"]]
        extra = slots if row["section_type"] == "Coding" else []
        if row["section_type"] == "Coding":
            members = members or [q for q in questions if q.get("question_type") == "coding"]
        if not members and not extra:
            db.execute("DELETE FROM trainer_test_sections WHERE section_id=%s", (row["section_id"],))
            continue
        count, marks = scheduled_tests._dealt(members) if members else (0, Decimal(0))
        count += len(extra)
        score = float(marks + sum(_money(slot.get("marks") or 0) for slot in extra))
        data = _decode(row["section_data"], {})
        data.update(questionsCount=count, score=score)
        if isinstance(data.get("selectedQuestionIds"), list):
            kept = {str(q["id"]) for q in members}
            data["selectedQuestionIds"] = [qid for qid in data["selectedQuestionIds"] if str(qid) in kept]
        db.execute("UPDATE trainer_test_sections SET questions_count=%s, score=%s, section_data=%s WHERE section_id=%s",
                   (count, score, json.dumps(data, ensure_ascii=False), row["section_id"]))


# ---------------------------------------------------------------------------
# Re-conduct: run a published test again with a new window and students
# ---------------------------------------------------------------------------

class ReconductInput(DraftScheduleInput):
    request_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)
    academic_year: str = Field(default="", max_length=40)
    groups: list[AudienceGroup] = Field(default_factory=list, max_length=60)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)
    open_registration: bool = False
    # Assign the same students as the original test (or reopen its link).
    same_students: bool = False

    @field_validator("roll_numbers")
    @classmethod
    def _clean_rolls(cls, values: list[str]) -> list[str]:
        return _clean_roll_numbers(values)

    @model_validator(mode="after")
    def _require_audience(self):
        if self.same_students:
            return self
        if self.open_registration and self.roll_numbers:
            raise ValueError("Use either a registration link or a list of roll numbers, not both.")
        if not self.open_registration and not (self.academic_year.strip() and self.groups) and not self.roll_numbers:
            raise ValueError("Select the students, or let them register through a link.")
        return self


def _rekey(value, old: str, new: str):
    text = str(value)
    return new + text[len(old):] if text.startswith(old + "-") else value


def _copied_questions(questions: list[dict], source_id: str, test_id: str) -> list[dict]:
    return [{**question, "id": _rekey(question["id"], source_id, test_id),
             **({"section_id": _rekey(question["section_id"], source_id, test_id)} if "section_id" in question else {})}
            for question in questions]


SCHEDULE_KEYS = {"scheduledStartsAt", "scheduledEndsAt", "startTime", "endTime", "publishedOn", "assignedCount",
                 "openRegistration", "resultsPublished", "createdBy", "description", "reconductOf", "duplicateOf"}


def reconduct(db, source_id: str, payload: ReconductInput, admin_id: str, admin_email: str | None,
              now: datetime) -> dict:
    source, schedule = _scheduled_test(db, source_id)
    test_id = f"scheduled-{payload.request_id}"
    if saved := scheduled_tests.scheduled_receipt(db, test_id, admin_id):
        return saved
    questions = _decode(schedule["questions"], [])
    duration = int(source["total_time"])
    timed = any(question.get("section_minutes") for question in questions)
    start, end = scheduled_tests._schedule_window(payload, now, duration, fit_duration=timed)
    if any(question.get("question_type") == "coding" for question in questions):
        scheduled_tests._require_code_runner()

    old_meta = _decode(source["test_data"], {})
    if payload.same_students:
        open_link = bool(old_meta.get("openRegistration"))
        # Link registrations are re-made on the new link, so only assigned students are copied.
        db.execute("SELECT roll_number, academic_year, department, section FROM trainer_test_assignments a "
                   "WHERE a.test_id=%s AND NOT EXISTS (SELECT 1 FROM test_registrations r "
                   "WHERE r.test_id=a.test_id AND r.roll_number=a.roll_number) ORDER BY roll_number", (source_id,))
        members = [] if open_link else [dict(row) for row in db.fetchall()]
        if not open_link and not members:
            raise HTTPException(422, "The original test has no assigned students. Choose who takes it.")
    else:
        open_link = payload.open_registration
        members = _members(db, payload)

    metadata = {key: value for key, value in old_meta.items() if key not in SCHEDULE_KEYS}
    metadata.update(scheduled_tests._schedule_metadata(start, end, now))
    metadata.update(openRegistration=open_link, assignedCount=len(members), reconductOf=source_id,
                    **({"createdBy": admin_email} if admin_email else {}))
    _copy_into(db, source_id, source, schedule, test_id, payload.title, admin_id, "Published", metadata)
    copied = _copied_questions(questions, source_id, test_id)
    scheduled_tests._save_schedule(db, test_id, payload, start, end, copied, members, int(schedule["question_count"]))
    return {"id": test_id, "title": payload.title.strip(), "question_count": int(schedule["question_count"]),
            "assigned_count": len(members), **({"open_registration": True} if open_link else {})}


# ---------------------------------------------------------------------------
# Activity log: who changed a test, and how
# ---------------------------------------------------------------------------

def record(db, test_id: str, actor: str | None, action: str, detail: dict | None = None) -> None:
    """Keep a line in the test's activity log. Admin changes go straight to the database, so this is
    the only record of who opened, closed or changed a test."""
    # The time is written here, to the microsecond, so changes made in the same second keep their order.
    db.execute("INSERT INTO admin_audit_log (event_id, test_id, actor, action, detail, created_at) "
               "VALUES (%s,%s,%s,%s,%s,%s)",
               (str(uuid.uuid4()), test_id, actor or "unknown", action,
                json.dumps(detail or {}, ensure_ascii=False, default=str),
                # UTC without a zone, matching the column type on both databases.
                datetime.now(timezone.utc).replace(tzinfo=None)))


def activity(db, test_id: str) -> dict:
    db.execute("SELECT actor, action, detail, created_at FROM admin_audit_log WHERE test_id=%s "
               "ORDER BY created_at DESC, event_id LIMIT 200", (test_id,))
    return {"id": test_id, "items": [{**dict(row), "detail": _decode(row["detail"], {}),
                                      "created_at": str(row["created_at"] or "")} for row in db.fetchall()]}


# ---------------------------------------------------------------------------
# Start and stop: open a test now, close it now, put it on hold, restore it
# ---------------------------------------------------------------------------

# A published test that students cannot see or start until an admin opens it.
ON_HOLD = "On Hold"
ACTIVE = {"Published", "In Progress"}


class OpenInput(BaseModel):
    # How long the test stays open from now. Left out: exactly the test's duration.
    window_minutes: int | None = Field(default=None, ge=1, le=7 * 24 * 60)


class CloseInput(BaseModel):
    # Also end the attempts of students who are still writing; their saved answers are submitted.
    end_attempts: bool = False


def _set_window(db, test: dict, test_id: str, start: datetime, end: datetime, now: datetime, status: str) -> None:
    db.execute("UPDATE trainer_test_schedules SET starts_at=%s, ends_at=%s WHERE test_id=%s", (start, end, test_id))
    metadata = _decode(test["test_data"], {})
    published_on = metadata.get("publishedOn")
    metadata.update(scheduled_tests._schedule_metadata(start, end, now))
    if published_on:
        metadata["publishedOn"] = published_on
    db.execute("UPDATE trainer_tests SET status=%s, test_data=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s",
               (status, json.dumps(metadata), test_id))


def open_now(db, test_id: str, payload: OpenInput, now: datetime, actor: str | None, lock: str = "") -> dict:
    """Open a test to its students now: an upcoming or on-hold test starts, a closed test reopens."""
    test, schedule = _scheduled_test(db, test_id, lock)
    if test["status"] == "Archived":
        raise HTTPException(409, "Restore this test before opening it.")
    start = scheduled_tests.as_utc(schedule["starts_at"])
    end = scheduled_tests.as_utc(schedule["ends_at"])
    live = start <= now < end
    if live and test["status"] in ACTIVE:
        raise HTTPException(409, "This test is already open.")
    duration = int(test["total_time"] or 1)
    minutes = payload.window_minutes or duration
    if minutes < duration:
        raise HTTPException(422, f"Keep the test open for at least its duration ({duration} minutes).")
    started = attempt_count(db, test_id)
    # Once anyone has started, the opening time stays (as when editing); only the closing time moves.
    new_start = start if started or live else now
    new_end = max(end, now + timedelta(minutes=minutes)) if live else now + timedelta(minutes=minutes)
    if any(question.get("question_type") == "coding" for question in _decode(schedule["questions"], [])):
        scheduled_tests._require_code_runner()
    _set_window(db, test, test_id, new_start, new_end, now, "Published")
    record(db, test_id, actor, "opened", {"closes_at": new_end.isoformat(), "reopened": bool(started)})
    return {"id": test_id, "status": "Live", "starts_at": new_start.isoformat(), "ends_at": new_end.isoformat()}


def close_now(db, test_id: str, payload: CloseInput, now: datetime, actor: str | None, lock: str = "") -> dict:
    """Stop a test: a live test closes now; an upcoming test is put on hold until an admin opens it."""
    test, schedule = _scheduled_test(db, test_id, lock)
    if test["status"] == "Archived":
        raise HTTPException(409, "This test is archived.")
    if test["status"] == ON_HOLD:
        raise HTTPException(409, "This test is already on hold.")
    start = scheduled_tests.as_utc(schedule["starts_at"])
    end = scheduled_tests.as_utc(schedule["ends_at"])
    if now < start:
        db.execute("UPDATE trainer_tests SET status=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s",
                   (ON_HOLD, test_id))
        record(db, test_id, actor, "put_on_hold")
        return {"id": test_id, "status": ON_HOLD, "ended_attempts": 0, "still_writing": 0}
    if now >= end:
        raise HTTPException(409, "This test has already closed.")
    # The window must stay longer than zero: a test opened this very second keeps a one-second window
    # that has already ended.
    new_end = now
    new_start = min(start, now - timedelta(seconds=1))
    db.execute("UPDATE trainer_test_schedules SET starts_at=%s, ends_at=%s WHERE test_id=%s",
               (new_start, new_end, test_id))
    metadata = _decode(test["test_data"], {})
    metadata.update(scheduledStartsAt=new_start.isoformat(), scheduledEndsAt=new_end.isoformat(),
                    endTime=new_end.astimezone(KOLKATA).strftime("%d %b %Y, %I:%M %p IST"))
    db.execute("UPDATE trainer_tests SET test_data=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s",
               (json.dumps(metadata), test_id))
    ended = 0
    if payload.end_attempts:
        # The background worker submits each one with its saved answers within seconds.
        db.execute("UPDATE test_sessions SET deadline_at=%s WHERE test_id=%s AND status='started' AND deadline_at>%s",
                   (now, test_id, now))
        ended = max(db.rowcount, 0)
    db.execute("SELECT COUNT(*) AS n FROM test_sessions WHERE test_id=%s AND status='started' AND deadline_at>%s",
               (test_id, now))
    writing = int((db.fetchone() or {}).get("n") or 0)
    record(db, test_id, actor, "closed", {"ended_attempts": ended, "still_writing": writing})
    return {"id": test_id, "status": "Completed", "ended_attempts": ended, "still_writing": writing}


def restore(db, test_id: str, actor: str | None, lock: str = "") -> dict:
    """Bring an archived test back: a draft becomes a draft again, a published test is put on hold
    so that it never reaches students without an admin opening it."""
    db.execute("SELECT test_id, owner_id, status FROM trainer_tests WHERE test_id=%s" + lock, (test_id,))
    test = db.fetchone()
    if not test or str(test["owner_id"]).startswith(SYSTEM_OWNER_PREFIX):
        raise HTTPException(404, "Test not found.")
    if test["status"] != "Archived":
        raise HTTPException(409, "Only archived tests can be restored.")
    if scheduled_tests.schedule_for(db, test_id):
        status = ON_HOLD
    else:
        published = f"scheduled-{uuid.uuid5(uuid.NAMESPACE_URL, f'learniverse:trainer-draft:{test_id}')}"
        db.execute("SELECT 1 FROM trainer_tests WHERE test_id=%s", (published,))
        if db.fetchone():
            raise HTTPException(409, "This draft was published. Duplicate the published test instead.")
        status = "Draft"
    db.execute("UPDATE trainer_tests SET status=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s", (status, test_id))
    record(db, test_id, actor, "restored", {"status": status})
    return {"id": test_id, "status": status}


# ---------------------------------------------------------------------------
# Duplicate: an independent copy, on hold until an admin opens it
# ---------------------------------------------------------------------------

class DuplicateInput(BaseModel):
    request_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)
    # Copy the student list (assigned students; a link test gets a new, empty link).
    same_students: bool = True


def duplicate(db, source_id: str, payload: DuplicateInput, admin_id: str, admin_email: str | None,
              now: datetime) -> dict:
    """Copy a published test (questions, marks, timers, settings and, if asked, its students) into a new
    test that is on hold: students see it only once an admin opens it, independently of the original."""
    source, schedule = _scheduled_test(db, source_id)
    test_id = f"scheduled-{payload.request_id}"
    if saved := scheduled_tests.scheduled_receipt(db, test_id, admin_id):
        return saved
    old_meta = _decode(source["test_data"], {})
    open_link = bool(old_meta.get("openRegistration"))
    members: list[dict] = []
    if payload.same_students and not open_link:
        db.execute("SELECT roll_number, academic_year, department, section FROM trainer_test_assignments a "
                   "WHERE a.test_id=%s AND NOT EXISTS (SELECT 1 FROM test_registrations r "
                   "WHERE r.test_id=a.test_id AND r.roll_number=a.roll_number) ORDER BY roll_number", (source_id,))
        members = [dict(row) for row in db.fetchall()]
    start = scheduled_tests.as_utc(schedule["starts_at"])
    end = scheduled_tests.as_utc(schedule["ends_at"])
    metadata = {key: value for key, value in old_meta.items() if key not in SCHEDULE_KEYS}
    metadata.update(scheduled_tests._schedule_metadata(start, end, now))
    metadata.update(openRegistration=open_link, assignedCount=len(members), duplicateOf=source_id,
                    **({"createdBy": admin_email} if admin_email else {}))
    _copy_into(db, source_id, source, schedule, test_id, payload.title, admin_id, ON_HOLD, metadata)
    copied = _copied_questions(_decode(schedule["questions"], []), source_id, test_id)
    # The copy keeps the original's instructions and shuffling; its window is set when it is opened.
    settings = SimpleNamespace(description=schedule.get("description") or "",
                               shuffle_questions=bool(schedule["shuffle_questions"]),
                               shuffle_options=bool(schedule["shuffle_options"]))
    scheduled_tests._save_schedule(db, test_id, settings, start, end, copied, members, int(schedule["question_count"]))
    record(db, test_id, admin_email or admin_id, "created_as_copy", {"source": source_id})
    record(db, source_id, admin_email or admin_id, "duplicated", {"copy": test_id})
    return {"id": test_id, "title": payload.title.strip(), "status": ON_HOLD,
            "question_count": int(schedule["question_count"]), "assigned_count": len(members),
            **({"open_registration": True} if open_link else {})}


def _copy_into(db, source_id: str, source: dict, schedule: dict, test_id: str, title: str, admin_id: str,
               status: str, metadata: dict) -> None:
    """The new test row and copies of the source's sections."""
    db.execute("""
        INSERT INTO trainer_tests (test_id, owner_id, title, role_name, status, total_time, total_score, test_data)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(test_id) DO NOTHING
    """, (test_id, admin_id, title.strip(), source["role_name"], status, int(source["total_time"]),
          source["total_score"], json.dumps(metadata)))
    if db.rowcount != 1:
        raise HTTPException(409, "This request was already submitted. Refresh the list.")
    db.execute("SELECT section_id, name, section_type, time_limit, questions_count, score, position, section_data "
               "FROM trainer_test_sections WHERE test_id=%s ORDER BY position", (source_id,))
    for section in [dict(row) for row in db.fetchall()]:
        data = _decode(section["section_data"], {})
        section_id = _rekey(section["section_id"], source_id, test_id)
        if section_id == section["section_id"]:
            section_id = f"{test_id}-{uuid.uuid4().hex[:8]}"
        data["id"] = section_id
        db.execute("""
            INSERT INTO trainer_test_sections
                (section_id, test_id, name, section_type, time_limit, questions_count, score, position, section_data)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (section_id, test_id, section["name"], section["section_type"], section["time_limit"],
              section["questions_count"], section["score"], section["position"], json.dumps(data, ensure_ascii=False)))


# ---------------------------------------------------------------------------
# Students of a test: see, add, edit, remove
# ---------------------------------------------------------------------------

FINISHED = {"completed", "auto_submitted", "disqualified"}


class StudentsAddInput(BaseModel):
    academic_year: str = Field(default="", max_length=40)
    groups: list[AudienceGroup] = Field(default_factory=list, max_length=60)
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers")
    @classmethod
    def _clean_rolls(cls, values: list[str]) -> list[str]:
        return _clean_roll_numbers(values)

    @model_validator(mode="after")
    def _require_students(self):
        if not ((self.academic_year.strip() and self.groups) or self.roll_numbers):
            raise ValueError("Choose classes or enter roll numbers.")
        return self


class StudentsRemoveInput(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=MAX_ROLL_NUMBERS)


class StudentEditInput(BaseModel):
    academic_year: str = Field(default="", max_length=40)
    department: str = Field(default="", max_length=100)
    section: str = Field(default="", max_length=40)
    # A link registration's name and email (students on the class list take theirs from the roster).
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    email: str | None = Field(default=None, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _changeable(test: dict) -> None:
    if test["status"] == "Archived":
        raise HTTPException(409, "Archived tests cannot be changed. Restore it first.")


def _refresh_assigned(db, test: dict, test_id: str) -> int:
    metadata = _decode(test["test_data"], {})
    metadata["assignedCount"] = 0 if metadata.get("openRegistration") else _assigned(db, test_id)
    db.execute("UPDATE trainer_tests SET test_data=%s, updated_at=CURRENT_TIMESTAMP WHERE test_id=%s",
               (json.dumps(metadata), test_id))
    return metadata["assignedCount"]


def _shown_attempt_order(attempt: dict):
    rank = {"started": 0, "completed": 1, "auto_submitted": 1, "disqualified": 2}.get(attempt["status"], 3)
    return rank, -float(attempt["total_marks"] or 0)


def student_list(db, test_id: str, names: dict[str, str]) -> dict:
    """Every student of a test with their class, registration and attempt."""
    test, _schedule = _scheduled_test(db, test_id)
    db.execute("""
        SELECT a.roll_number AS student_key, a.academic_year, a.department, a.section,
               r.roll_number AS registered_roll, r.full_name, r.email, c.record_key AS claimed_by
        FROM trainer_test_assignments a
        LEFT JOIN test_registrations r ON r.test_id=a.test_id AND r.record_key=a.roll_number
        LEFT JOIN trainer_test_claims c ON c.test_id=a.test_id AND c.roll_number=a.roll_number
        WHERE a.test_id=%s ORDER BY a.roll_number
    """, (test_id,))
    rows = [dict(row) for row in db.fetchall()]
    db.execute("SELECT student_roll_number, status, start_time, end_time, total_marks, percentage FROM test_sessions "
               "WHERE test_id=%s ORDER BY start_time, session_id", (test_id,))
    attempts: dict[str, list[dict]] = {}
    for row in db.fetchall():
        attempts.setdefault(str(row["student_roll_number"]).strip().upper(), []).append(dict(row))
    db.execute("SELECT roll_number FROM assessment_retake_grants WHERE test_id=%s AND used_at IS NULL", (test_id,))
    open_retakes = {str(row["roll_number"]).strip().upper() for row in db.fetchall()}
    students = []
    for row in rows:
        attempt_roll = str(row["claimed_by"] or row["student_key"]).strip().upper()
        mine = attempts.get(attempt_roll, [])
        # The attempt the monitor and results sheet show: one in progress, else the best result.
        # Newest first, so of two equal attempts the later one is shown.
        latest = min(reversed(mine), key=_shown_attempt_order) if mine else None
        roll = row["registered_roll"] or row["student_key"]
        status = "not_started" if not latest else "in_progress" if latest["status"] == "started" else latest["status"]
        students.append({
            "key": row["student_key"], "roll_number": roll, "name": row["full_name"] or names.get(roll) or "",
            "email": row["email"] or "", "registered": row["registered_roll"] is not None,
            "academic_year": row["academic_year"], "department": row["department"], "section": row["section"],
            "status": status, "attempts": len(mine),
            "total_marks": float(latest["total_marks"]) if latest and latest["status"] in FINISHED
                           and latest["total_marks"] is not None else None,
            "percentage": float(latest["percentage"]) if latest and latest["status"] in FINISHED
                          and latest["percentage"] is not None else None,
            "started_at": str(latest["start_time"] or "") if latest else "",
            "retake_open": attempt_roll in open_retakes,
        })
    metadata = _decode(test["test_data"], {})
    return {"id": test_id, "title": test["title"], "status": test["status"], "max_marks": float(test["total_score"]),
            "open_registration": bool(metadata.get("openRegistration")), "students": students}


def add_students(db, test_id: str, payload: StudentsAddInput, actor: str | None, lock: str = "") -> dict:
    test, _schedule = _scheduled_test(db, test_id, lock)
    _changeable(test)
    if _decode(test["test_data"], {}).get("openRegistration"):
        raise HTTPException(409, "Students join this test by registering through its link.")
    audience = AudienceChange(mode="add", academic_year=payload.academic_year, groups=payload.groups,
                              roll_numbers=payload.roll_numbers)
    added = _insert_members(db, test_id, _members(db, audience))
    total = _refresh_assigned(db, test, test_id)
    record(db, test_id, actor, "students_added", {"added": added})
    return {"id": test_id, "added": added, "assigned_count": total}


def remove_students(db, test_id: str, payload: StudentsRemoveInput, actor: str | None, lock: str = "") -> dict:
    """Take students off a test. Anyone who has started keeps their place, so their attempt stays on record."""
    test, _schedule = _scheduled_test(db, test_id, lock)
    _changeable(test)
    removed, kept = [], []
    for key in dict.fromkeys(" ".join(str(value).split()).upper() for value in payload.keys):
        if not key:
            continue
        if _has_started(db, test_id, key):
            kept.append(key)
            continue
        if _drop_member(db, test_id, key):
            removed.append(key)
    total = _refresh_assigned(db, test, test_id)
    if removed:
        record(db, test_id, actor, "students_removed", {"removed": removed})
    return {"id": test_id, "removed": removed, "kept_started": kept, "assigned_count": total}


def _has_started(db, test_id: str, key: str) -> bool:
    return attempt_count_for(db, test_id, scheduled_tests.attempt_key(db, test_id, key)) > 0


def _drop_member(db, test_id: str, key: str) -> bool:
    """Take one student off a test with their registration, claims and unused retakes."""
    db.execute("DELETE FROM trainer_test_assignments WHERE test_id=%s AND roll_number=%s", (test_id, key))
    if not db.rowcount:
        return False
    db.execute("DELETE FROM test_registrations WHERE test_id=%s AND record_key=%s", (test_id, key))
    db.execute("DELETE FROM trainer_test_claims WHERE test_id=%s AND roll_number=%s", (test_id, key))
    db.execute("DELETE FROM assessment_retake_grants WHERE test_id=%s AND roll_number=%s AND used_at IS NULL",
               (test_id, key))
    return True


def set_students(db, test_id: str, rolls: list[str]) -> dict:
    """Make the test's students exactly `rolls`. Nobody who has started can be taken off."""
    db.execute("SELECT roll_number FROM trainer_test_assignments WHERE test_id=%s", (test_id,))
    current = {row["roll_number"] for row in db.fetchall()}
    wanted = list(dict.fromkeys(rolls))
    removing = sorted(current - set(wanted))
    started = [key for key in removing if _has_started(db, test_id, key)]
    if started:
        shown = ", ".join(started[:5]) + (f" and {len(started) - 5} more" if len(started) > 5 else "")
        raise HTTPException(409, f"{shown} already started, so they stay on the test. Reload the list and try again.")
    for key in removing:
        _drop_member(db, test_id, key)
    adding = [roll for roll in wanted if roll not in current]
    _insert_members(db, test_id, scheduled_tests._roll_members(db, adding, ""))
    return {"added": adding, "removed": removing}


class StudentsSetInput(BaseModel):
    roll_numbers: list[str] = Field(min_length=1, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers")
    @classmethod
    def _clean_rolls(cls, values: list[str]) -> list[str]:
        rolls = _clean_roll_numbers(values)
        if not rolls:
            raise ValueError("Pick at least one student.")
        return rolls


def replace_students(db, test_id: str, payload: StudentsSetInput, actor: str | None, lock: str = "") -> dict:
    """The students list as picked one by one: add the newly ticked, remove the unticked."""
    test, _schedule = _scheduled_test(db, test_id, lock)
    _changeable(test)
    if _decode(test["test_data"], {}).get("openRegistration"):
        raise HTTPException(409, "Students join this test through its link; there is no list to pick from.")
    changes = set_students(db, test_id, payload.roll_numbers)
    total = _refresh_assigned(db, test, test_id)
    if changes["added"] or changes["removed"]:
        record(db, test_id, actor, "students_changed", {"added": changes["added"], "removed": changes["removed"]})
    return {"id": test_id, **changes, "assigned_count": total}


def attempt_count_for(db, test_id: str, roll: str) -> int:
    db.execute("SELECT COUNT(*) AS n FROM test_sessions WHERE test_id=%s AND UPPER(TRIM(student_roll_number))=%s",
               (test_id, roll.strip().upper()))
    return int((db.fetchone() or {}).get("n") or 0)


def edit_student(db, test_id: str, key: str, payload: StudentEditInput, actor: str | None, lock: str = "") -> dict:
    """Correct a student's class details (and a link registration's name or email). Their attempt is unchanged."""
    test, _schedule = _scheduled_test(db, test_id, lock)
    _changeable(test)
    key = key.strip().upper()
    db.execute("SELECT roll_number FROM trainer_test_assignments WHERE test_id=%s AND roll_number=%s", (test_id, key))
    if not db.fetchone():
        raise HTTPException(404, "This student is not on the test.")
    year, department, section = payload.academic_year.strip(), payload.department.strip(), payload.section.strip()
    db.execute("UPDATE trainer_test_assignments SET academic_year=%s, department=%s, section=%s "
               "WHERE test_id=%s AND roll_number=%s", (year, department, section, test_id, key))
    db.execute("SELECT full_name, email FROM test_registrations WHERE test_id=%s AND record_key=%s", (test_id, key))
    registration = db.fetchone()
    if registration:
        db.execute("UPDATE test_registrations SET academic_year=%s, department=%s, section=%s, full_name=%s, email=%s "
                   "WHERE test_id=%s AND record_key=%s",
                   (year, department, section, (payload.full_name or registration["full_name"]).strip(),
                    (payload.email or registration["email"]).strip().lower(), test_id, key))
    elif payload.full_name is not None or payload.email is not None:
        raise HTTPException(422, "Names of listed students come from the college roster.")
    record(db, test_id, actor, "student_edited", {"student": key, "department": department, "section": section,
                                                  "academic_year": year})
    return {"id": test_id, "key": key, "academic_year": year, "department": department, "section": section}


# ---------------------------------------------------------------------------
# Restart: give students a fresh attempt at the same test
# ---------------------------------------------------------------------------

RESTARTED_PREFIX = "restarted-"


class RestartInput(BaseModel):
    """Everyone who has started, or only the listed roll numbers."""
    everyone: bool = False
    roll_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROLL_NUMBERS)

    @field_validator("roll_numbers")
    @classmethod
    def _clean_rolls(cls, values: list[str]) -> list[str]:
        return _clean_roll_numbers(values)

    @model_validator(mode="after")
    def _require_students(self):
        if not self.everyone and not self.roll_numbers:
            raise ValueError("Choose everyone, or enter the roll numbers to restart.")
        return self


def _table_exists(db, name: str) -> bool:
    from modules.assessment.db import SQLiteCursorAdapter

    if isinstance(db, SQLiteCursorAdapter):
        db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=%s", (name,))
    else:
        db.execute("SELECT 1 WHERE to_regclass(%s) IS NOT NULL", (name,))
    return db.fetchone() is not None


def restart_attempts(db, test_id: str, payload: RestartInput, now: datetime, actor: str | None = None,
                     lock: str = "") -> dict:
    """Move the chosen students' attempts out of the test, so each can start again from the link.

    The old attempts are kept, under a `restarted-...` test id, with their answers and marks. An attempt
    still in progress is closed; the student reopens the link to start a fresh one.
    """
    test, _ = _scheduled_test(db, test_id, lock)
    if test["status"] == "Archived":
        raise HTTPException(409, "Archived tests cannot be restarted. Re-conduct it instead.")
    if payload.everyone:
        db.execute("SELECT session_id, student_roll_number, status FROM test_sessions WHERE test_id=%s", (test_id,))
    else:
        keys = list(dict.fromkeys(scheduled_tests.attempt_key(db, test_id, roll) for roll in payload.roll_numbers))
        db.execute("SELECT session_id, student_roll_number, status FROM test_sessions WHERE test_id=%s AND "
                   "UPPER(TRIM(student_roll_number)) IN (" + ",".join(["%s"] * len(keys)) + ")", (test_id, *keys))
    sessions = db.fetchall()
    if not sessions:
        raise HTTPException(409, "None of these students has started this test, so there is nothing to restart.")
    archive_id = f"{RESTARTED_PREFIX}{now.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:6]}-{test_id}"
    in_progress = 0
    live_table = _table_exists(db, "test_candidate_sessions")
    for session in sessions:
        active = session["status"] not in {"completed", "auto_submitted", "disqualified"}
        in_progress += active
        db.execute(
            "UPDATE test_sessions SET test_id=%s" + (", status='disqualified', end_time=%s" if active else "")
            + " WHERE session_id=%s",
            (archive_id, *((now,) if active else ()), session["session_id"]),
        )
        if live_table:
            # Clear the live-monitor row of the closed attempt.
            db.execute("DELETE FROM test_candidate_sessions WHERE test_id=%s AND session_id=%s",
                       (test_id, str(session["session_id"])))
    rolls = sorted({str(session["student_roll_number"]).strip().upper() for session in sessions})
    db.execute("UPDATE trainer_tests SET updated_at=CURRENT_TIMESTAMP WHERE test_id=%s", (test_id,))
    record(db, test_id, actor, "restarted", {"students": len(rolls), "everyone": payload.everyone,
                                             "in_progress_closed": in_progress})
    return {"id": test_id, "restarted": len(rolls), "in_progress_closed": in_progress, "archived_as": archive_id}
