"""Exam-day tools for admins: light live counts, the flagged review list, the absent list and the results workbook.

Everything here reads a few plain columns, never the heavy live monitor query, except the results workbook,
which is downloaded once after the test and reuses the monitor so its numbers match the monitor and CSV.
"""
from __future__ import annotations

import io
import json
from collections import Counter
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from modules.identity import User, require_admin
from modules.assessment import attempts as _attempts
from modules.assessment import cdc_aptitude, rules, scheduled_tests, test_management
from modules.assessment.db import _lock_sqlite_writes, get_db_cursor
from modules.assessment.question_bank_admin import ensure_question_bank_schema

router = APIRouter(prefix="/api/admin/exam-day", tags=["Admin exam day"], dependencies=[Depends(require_admin)])

FINISHED = {"completed", "auto_submitted", "disqualified"}
MAX_COUNT_TESTS = 50
# The branch code is characters 7-8 of a HITAM roll number (23E51A0561 -> 05).
BRANCH_CODES = {"05": "CSE", "66": "CSM", "67": "CSD", "04": "ECE", "02": "EEE", "03": "MECH"}
OTHER = "Other"


def _events(value) -> list:
    if isinstance(value, list):
        return value
    try:
        decoded = json.loads(value or "[]")
    except (TypeError, ValueError):
        return []
    return decoded if isinstance(decoded, list) else []


def _key(roll) -> str:
    return str(roll or "").strip().upper()


def _ready_db(db=Depends(get_db_cursor)):
    """The database cursor, with the test tables in place (a fresh database may not have them yet)."""
    ensure_question_bank_schema(db)
    return db


def _in(values) -> str:
    return ",".join(["%s"] * len(values))


# ---------------------------------------------------------------------------
# Live counts for the test list
# ---------------------------------------------------------------------------

def live_counts(db, test_ids: list[str]) -> dict[str, dict]:
    """Per test: assigned, joined, writing, submitted, flagged and not started. Two small queries for all tests."""
    ids = list(dict.fromkeys(test_id for test_id in test_ids if test_id.startswith("scheduled-")))[:MAX_COUNT_TESTS]
    if not ids:
        return {}
    db.execute(f"SELECT test_id, COUNT(*) AS n FROM trainer_test_assignments WHERE test_id IN ({_in(ids)}) "
               "GROUP BY test_id", tuple(ids))
    assigned = {row["test_id"]: int(row["n"]) for row in db.fetchall()}
    db.execute(f"SELECT test_id, student_roll_number, status, suspicious_events FROM test_sessions "
               f"WHERE test_id IN ({_in(ids)})", tuple(ids))
    joined: dict[str, set] = {test_id: set() for test_id in ids}
    writing: dict[str, set] = {test_id: set() for test_id in ids}
    finished: dict[str, set] = {test_id: set() for test_id in ids}
    flagged: Counter = Counter()
    for row in db.fetchall():
        test_id, roll, status = row["test_id"], _key(row["student_roll_number"]), row["status"]
        joined[test_id].add(roll)
        if status == "started":
            writing[test_id].add(roll)
        elif status in FINISHED:
            finished[test_id].add(roll)
        if rules.review_state(_events(row["suspicious_events"]), status) == "flagged":
            flagged[test_id] += 1
    counts = {}
    for test_id in ids:
        total = assigned.get(test_id, 0)
        # Someone on a retake is writing again, so they are not counted as submitted.
        submitted = len(finished[test_id] - writing[test_id])
        counts[test_id] = {"assigned": total, "joined": len(joined[test_id]), "writing": len(writing[test_id]),
                           "submitted": submitted, "flagged": flagged[test_id],
                           "not_started": max(total - len(joined[test_id]), 0)}
    return counts


@router.get("/counts")
def get_live_counts(ids: str = Query(min_length=1, max_length=6000), db=Depends(_ready_db)):
    return {"counts": live_counts(db, [value.strip() for value in ids.split(",") if value.strip()])}


# ---------------------------------------------------------------------------
# Flagged attempts
# ---------------------------------------------------------------------------

def _test(db, test_id: str) -> dict:
    db.execute("SELECT t.title, t.total_score, t.test_data, s.starts_at, s.ends_at FROM trainer_tests t "
               "JOIN trainer_test_schedules s ON s.test_id=t.test_id WHERE t.test_id=%s", (test_id,))
    test = db.fetchone()
    if not test or not test_id.startswith("scheduled-"):
        raise HTTPException(404, "Test not found.")
    test = dict(test)
    data = test.get("test_data")
    test["test_data"] = (json.loads(data) if isinstance(data, str) and data else data) or {}
    return test


def _closed_for_violations(events, status) -> bool:
    return status == "disqualified" and len(rules.counted_events(events)) >= rules.FLAG_VIOLATIONS


def flagged_attempts(db, test_id: str) -> dict:
    """Attempts waiting for a decision first, then those disqualified for violations, then the ones decided."""
    test = _test(db, test_id)
    db.execute("SELECT session_id, student_roll_number, student_name, status, total_marks, percentage, "
               "start_time, end_time, suspicious_events FROM test_sessions WHERE test_id=%s", (test_id,))
    names = _names()
    items = []
    for row in db.fetchall():
        events = _events(row["suspicious_events"])
        state = rules.review_state(events, row["status"]) or (
            "disqualified" if _closed_for_violations(events, row["status"]) else "")
        if not state:
            continue
        roll = _key(row["student_roll_number"])
        items.append({
            "session_id": str(row["session_id"]), "roll_number": roll,
            "name": row["student_name"] or names.get(roll, ""), "status": row["status"], "review": state,
            "finished": row["status"] in FINISHED, "violations": len(rules.counted_events(events)),
            "violation_log": rules.violation_log(events),
            "total_marks": float(row["total_marks"]) if row["status"] in FINISHED and row["total_marks"] is not None else None,
            "started_at": str(row["start_time"] or ""), "submitted_at": str(row["end_time"] or ""),
        })
    order = {"flagged": 0, "disqualified": 1}
    items.sort(key=lambda item: (order.get(item["review"], 2), item["roll_number"]))
    return {"id": test_id, "title": test["title"], "waiting": sum(item["review"] == "flagged" for item in items),
            "items": items}


@router.get("/tests/{test_id}/flagged")
def get_flagged_attempts(test_id: str, db=Depends(_ready_db)):
    return flagged_attempts(db, test_id)


# ---------------------------------------------------------------------------
# Let a student carry on with a closed attempt
# ---------------------------------------------------------------------------

RESUMED = "resumed"
MIN_RESUME_MINUTES = 5


class ResumeInput(BaseModel):
    # Left out: the time the student had left when the attempt closed (at least 5 minutes).
    minutes: int | None = Field(default=None, ge=1, le=480)
    reason: str = Field(default="", max_length=500)


def resume_attempt(db, test_id: str, session_id: str, payload: ResumeInput, actor: str,
                   now: datetime | None = None) -> dict:
    """Reopen a finished attempt with its saved answers and the time it had left.

    Its strikes start again from zero (they stay in the violation log, marked as before the resume), so the
    student is not disqualified by the next slip. The marks are worked out again when the student submits;
    the old marks are kept in the review event and the activity log.
    """
    now = now or datetime.now(timezone.utc)
    _lock_sqlite_writes(db)
    session = _attempts._find_assessment_session(db, attempt_id=session_id)
    if not session or str(session["test_id"]) != test_id or not test_id.startswith("scheduled-"):
        raise HTTPException(404, "Attempt not found.")
    if session["status"] not in FINISHED:
        raise HTTPException(409, "This attempt is still open. The student can carry on from the test link.")
    roll = _key(session["student_roll_number"])
    db.execute("SELECT session_id FROM test_sessions WHERE test_id=%s AND UPPER(TRIM(student_roll_number))=%s "
               "AND status='started'", (test_id, roll))
    if db.fetchone():
        raise HTTPException(409, f"{roll} already has an attempt in progress on this test.")
    db.execute("SELECT status FROM trainer_tests WHERE test_id=%s", (test_id,))
    test = db.fetchone()
    if not test or test["status"] == "Archived":
        raise HTTPException(409, "Archived tests cannot be resumed.")

    deadline = rules._as_utc(session.get("deadline_at"))
    ended = rules._as_utc(session.get("end_time")) or now
    left = max(int(((deadline - ended).total_seconds() + 59) // 60), 0) if deadline else 0
    minutes = payload.minutes or max(left, MIN_RESUME_MINUTES)
    new_deadline = now + timedelta(minutes=minutes)

    events = list(session.get("suspicious_events") or [])
    before = {"status": session["status"], "total_marks": float(session.get("total_marks") or 0),
              "percentage": float(session.get("percentage") or 0), "minutes_left": left,
              "violations": len(rules.counted_events(events))}
    for event in events:
        if event.get("type") not in rules.NOTE_EVENTS and event.get("counted", True):
            event["counted"] = False
            event["before_resume"] = True
    events.append({"type": rules.REVIEW_EVENT, "decision": RESUMED, "by": actor, "reason": payload.reason,
                   "violations": 0, "minutes": minutes, "before": before, "timestamp": now.isoformat()})
    # The student may come back on another computer, so the attempt is no longer tied to the first tab.
    db.execute("UPDATE test_sessions SET status='started', end_time=NULL, deadline_at=%s, proctor_token_hash=NULL, "
               "suspicious_events=%s WHERE session_id=%s", (new_deadline, events, session["session_id"]))
    if _attempts._section_windows(session):
        # Section timers count from the start time: move it (and early finishes) on by the time the attempt was
        # closed, so each section picks up with the time it had left instead of reopening already expired.
        gap = now - ended
        finished = {name: (moment + gap).isoformat() for name, moment in _attempts._finished_sections(session).items()}
        db.execute("UPDATE test_sessions SET start_time=%s, section_finished=%s WHERE session_id=%s",
                   (rules._as_utc(session.get("start_time")) + gap, finished, session["session_id"]))
    sid = str(session["session_id"])
    # Submitting again writes these afresh; the counted strikes move aside so the limit starts from zero.
    db.execute("DELETE FROM section_results WHERE session_id::text=%s", (sid,))
    db.execute("DELETE FROM question_responses WHERE session_id::text=%s", (sid,))
    db.execute("DELETE FROM trainer_test_results WHERE session_id=%s", (sid,))
    db.execute("UPDATE violations SET attempt_id=%s WHERE attempt_id=%s", (f"{sid}:before-resume", sid))
    test_management.record(db, test_id, actor, "attempt_resumed",
                           {"student": roll, "session_id": sid, "minutes": minutes, "reason": payload.reason,
                            "before": before})
    return {"session_id": sid, "status": "started", "minutes": minutes, "deadline_at": new_deadline.isoformat()}


@router.post("/tests/{test_id}/attempts/{session_id}/resume")
def post_resume_attempt(test_id: str, session_id: str, payload: ResumeInput,
                        user: User = Depends(require_admin), db=Depends(_ready_db)):
    return resume_attempt(db, test_id, session_id, payload, user.email or user.id)


# ---------------------------------------------------------------------------
# Batch and department of each student
# ---------------------------------------------------------------------------

def _names() -> dict[str, str]:
    from modules.assessment.candidates import _get_roster

    try:
        return {_key(row.get("roll_number")): row.get("name") or "" for row in _get_roster()}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def _training_batches() -> dict[str, tuple[str, str, str]]:
    """Roll number -> (batch, branch, name) from the CDC training batch list; empty when it is not installed."""
    try:
        batches = cdc_aptitude.batches()
    except HTTPException:
        return {}
    found: dict[str, tuple[str, str, str]] = {}
    for batch in batches:
        for student in batch.students:
            found.setdefault(student.roll_number, (batch.name, student.branch.strip(), student.name))
    return found


def department(roll: str, branch: str = "") -> str:
    """The roster's branch (it keeps ITP-CSE apart), else the branch code inside the roll number."""
    if branch.strip():
        return branch.strip().upper()
    return BRANCH_CODES.get(_key(roll)[6:8], OTHER)


class Placement:
    """Where each student of a test belongs, for the absent list and the results workbook."""

    def __init__(self, test: dict):
        self.batches = _training_batches()
        data = test.get("test_data") or {}
        # A domain test is for one group: use it when the batch list does not know the student.
        self.group = str(data.get("cdcTrainingGroup") or "").split(":")[-1].strip()

    def batch(self, roll: str, fallback: str = "") -> str:
        found = self.batches.get(_key(roll))
        return found[0] if found else (self.group if self.group and "," not in self.group else fallback or OTHER)

    def department(self, roll: str, fallback: str = "") -> str:
        found = self.batches.get(_key(roll))
        dept = department(roll, found[1] if found else "")
        if dept == OTHER and fallback.strip():
            return fallback.strip().upper()
        return dept

    def name(self, roll: str) -> str:
        found = self.batches.get(_key(roll))
        return found[2] if found else ""


# ---------------------------------------------------------------------------
# Absent list
# ---------------------------------------------------------------------------

def absent_students(db, test_id: str, now: datetime | None = None) -> dict:
    """Picked students with no attempt yet, by batch and department, so invigilators can find them."""
    test = _test(db, test_id)
    now = now or datetime.now(timezone.utc)
    db.execute("""
        SELECT a.roll_number, a.department, a.section, r.roll_number AS registered_roll, r.full_name,
               c.record_key AS claimed_by
        FROM trainer_test_assignments a
        LEFT JOIN test_registrations r ON r.test_id=a.test_id AND r.record_key=a.roll_number
        LEFT JOIN trainer_test_claims c ON c.test_id=a.test_id AND c.roll_number=a.roll_number
        WHERE a.test_id=%s ORDER BY a.roll_number
    """, (test_id,))
    members = [dict(row) for row in db.fetchall()]
    db.execute("SELECT DISTINCT student_roll_number FROM test_sessions WHERE test_id=%s", (test_id,))
    started = {_key(row["student_roll_number"]) for row in db.fetchall()}
    place, names = Placement(test), _names()
    students = []
    for row in members:
        if _key(row["claimed_by"] or row["roll_number"]) in started:
            continue
        roll = _key(row["registered_roll"] or row["roll_number"])
        students.append({"roll_number": roll,
                         "name": row["full_name"] or names.get(roll) or place.name(roll),
                         "batch": place.batch(roll), "department": place.department(roll, row["department"] or ""),
                         "section": row["section"] or ""})
    students.sort(key=lambda s: (s["batch"], s["department"], s["roll_number"]))
    starts_at = scheduled_tests.as_utc(test["starts_at"])
    return {"id": test_id, "title": test["title"], "assigned": len(members), "absent": len(students),
            "starts_at": starts_at.isoformat(),
            "minutes_since_start": max(int((now - starts_at).total_seconds() // 60), 0) if now >= starts_at else None,
            "students": students}


@router.get("/tests/{test_id}/absent")
def get_absent_students(test_id: str, db=Depends(_ready_db)):
    return absent_students(db, test_id)


# ---------------------------------------------------------------------------
# Results workbook
# ---------------------------------------------------------------------------

HEADER_FILL = PatternFill("solid", fgColor="DCE6F1")
SHEET_NAME_BAD = set('[]:*?/\\')


def _sheet_title(name: str, used: set[str]) -> str:
    title = "".join("-" if ch in SHEET_NAME_BAD else ch for ch in name).strip("'")[:31] or "Sheet"
    base, n = title, 2
    while title.lower() in used:
        suffix = f" ({n})"
        title, n = base[:31 - len(suffix)] + suffix, n + 1
    used.add(title.lower())
    return title


def _write(sheet, header: list, rows: list[list]) -> None:
    sheet.append(header)
    for cell in sheet[1]:
        cell.font, cell.fill = Font(bold=True), HEADER_FILL
    for row in rows:
        sheet.append(row)
    sheet.freeze_panes = "A2"
    for index, title in enumerate(header, start=1):
        width = max([len(str(title))] + [len(str(row[index - 1])) for row in rows[:300] if index - 1 < len(row)])
        sheet.column_dimensions[get_column_letter(index)].width = min(max(width + 2, 8), 60)


def _reranked(header: list, rows: list[list]) -> list[list]:
    """Ranks within one batch or department, ties sharing a rank like the main sheet."""
    rank_at, total_at = header.index("Rank"), header.index("Total Marks")
    scores = sorted((row[total_at] for row in rows if row[rank_at] != ""), reverse=True)
    return [[scores.index(row[total_at]) + 1 if row[rank_at] != "" else "", *row[1:]] for row in rows]


def results_workbook(monitor: dict, names: dict, place: Placement) -> bytes:
    """The result sheet (best attempt per student), with Batch and Department, split by batch and by department."""
    header, *rows = scheduled_tests.result_sheet(monitor, names)
    roll_at, dept_at = header.index("Roll Number"), header.index("Department")
    result_at, total_at, pct_at = header.index("Result"), header.index("Total Marks"), header.index("Percentage")
    header = header[:dept_at] + ["Batch"] + header[dept_at:]
    full = []
    for row in rows:
        roll = str(row[roll_at]).lstrip("'")
        full.append(row[:dept_at] + [place.batch(roll)] + [place.department(roll, str(row[dept_at] or ""))]
                    + row[dept_at + 1:])
    result_at, total_at, pct_at = result_at + 1, total_at + 1, pct_at + 1
    batch_at, dept_at = dept_at, dept_at + 1

    workbook = Workbook()
    summary = workbook.active
    summary.title = "Summary"
    used = {"summary"}
    _write(workbook.create_sheet(_sheet_title("All students", used)), header, full)

    def summarise(label: str, at: int) -> list[list]:
        out = []
        for value in sorted({row[at] for row in full}):
            group = [row for row in full if row[at] == value]
            present = [row for row in group if row[result_at] != "Absent"]
            scored = [row for row in group if row[0] != ""]
            marks = [float(row[total_at]) for row in scored if row[total_at] != ""]
            out.append([label, value, len(group), len(present), len(group) - len(present),
                        sum(row[result_at] == "Disqualified" for row in group),
                        round(sum(marks) / len(marks), 2) if marks else "", max(marks) if marks else ""])
        return out

    _write(summary, ["Group by", "Name", "Assigned", "Present", "Absent", "Disqualified", "Average marks", "Highest"],
           summarise("Batch", batch_at) + summarise("Department", dept_at))
    for label, at in (("Batch", batch_at), ("Dept", dept_at)):
        values = sorted({row[at] for row in full})
        if len(values) < 2:
            continue  # One batch or department is already the whole "All students" sheet.
        for value in values:
            _write(workbook.create_sheet(_sheet_title(f"{label} {value}", used)), header,
                   _reranked(header, [row for row in full if row[at] == value]))
    absent = [row for row in full if row[result_at] == "Absent"]
    _write(workbook.create_sheet(_sheet_title("Absent", used)), header, absent)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


@router.get("/tests/{test_id}/results.xlsx")
def download_results(test_id: str, db=Depends(_ready_db)):
    from modules.assessment.admin_routes import get_assessment_drive_monitor

    test = _test(db, test_id)
    monitor = get_assessment_drive_monitor(db, test_id)
    place = Placement(test)
    names = {roll: found[2] for roll, found in place.batches.items() if found[2]}
    names.update({key: value for key, value in _names().items() if value})
    content = results_workbook(monitor, names, place)
    safe = "".join(ch if ch.isalnum() or ch in " -_" else "_" for ch in test["title"]).strip()[:80] or "test"
    return Response(content=content,
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{safe} - results.xlsx"'})
