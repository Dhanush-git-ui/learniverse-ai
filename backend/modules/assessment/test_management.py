"""Change, re-run and copy scheduled tests from the admin panel.

Every attempt saves the questions it was dealt, and grading reads that saved copy, so a change here
never alters an attempt that has already started. Changes that would treat students in the same
sitting differently (the opening time, shuffling, the questions) are refused once anyone has started.
"""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal, InvalidOperation
import json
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
    """Students to add to a test, or (before anyone starts) the full new list of students."""
    mode: Literal["keep", "add", "replace"] = "keep"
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
        if self.mode == "add" and self.open_registration:
            raise ValueError("Students join a link test by registering; there is no one to add.")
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
    # Reopening a finished test brings it back to the student list.
    status = "Published" if test["status"] in {"Completed"} else test["status"]
    db.execute("UPDATE trainer_tests SET title=%s, status=%s, test_data=%s, updated_at=CURRENT_TIMESTAMP "
               "WHERE test_id=%s", (payload.title.strip(), status, json.dumps(metadata), test_id))
    return {"id": test_id, "title": payload.title.strip(), "assigned_count": metadata["assignedCount"],
            "attempts": started, **({"open_registration": True} if open_link else {})}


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


SCHEDULE_KEYS = {"scheduledStartsAt", "scheduledEndsAt", "startTime", "endTime", "publishedOn", "assignedCount",
                 "openRegistration", "resultsPublished", "createdBy", "description", "reconductOf"}


def reconduct(db, source_id: str, payload: ReconductInput, admin_id: str, admin_email: str | None,
              now: datetime) -> dict:
    source, schedule = _scheduled_test(db, source_id)
    test_id = f"scheduled-{payload.request_id}"
    if saved := scheduled_tests.scheduled_receipt(db, test_id, admin_id):
        return saved
    db.execute("SELECT section_id, name, section_type, time_limit, questions_count, score, position, section_data "
               "FROM trainer_test_sections WHERE test_id=%s ORDER BY position", (source_id,))
    sections = [dict(row) for row in db.fetchall()]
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
    db.execute("""
        INSERT INTO trainer_tests (test_id, owner_id, title, role_name, status, total_time, total_score, test_data)
        VALUES (%s,%s,%s,%s,'Published',%s,%s,%s) ON CONFLICT(test_id) DO NOTHING
    """, (test_id, admin_id, payload.title.strip(), source["role_name"], duration, source["total_score"],
          json.dumps(metadata)))
    if db.rowcount != 1:
        raise HTTPException(409, "This request was already submitted. Refresh the list.")
    for section in sections:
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
    copied = [{**question, "id": _rekey(question["id"], source_id, test_id),
               **({"section_id": _rekey(question["section_id"], source_id, test_id)} if "section_id" in question else {})}
              for question in questions]
    scheduled_tests._save_schedule(db, test_id, payload, start, end, copied, members, int(schedule["question_count"]))
    return {"id": test_id, "title": payload.title.strip(), "question_count": int(schedule["question_count"]),
            "assigned_count": len(members), **({"open_registration": True} if open_link else {})}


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


def restart_attempts(db, test_id: str, payload: RestartInput, now: datetime, lock: str = "") -> dict:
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
    return {"id": test_id, "restarted": len(rolls), "in_progress_closed": in_progress, "archived_as": archive_id}
