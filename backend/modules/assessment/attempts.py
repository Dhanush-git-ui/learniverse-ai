"""Attempt state shared by start and submit: deadlines, section windows, proctor tokens, expiry."""
import logging
import os
import json
from hashlib import sha256
from hmac import compare_digest
import uuid
from datetime import datetime, timezone, timedelta
from fastapi import HTTPException

from modules.assessment import db as _db
from modules.assessment import results as _results
from modules.assessment import rules as _rules
from modules.assessment import schemas as _schemas

logger = logging.getLogger("learniverse.assessment")



def _attempt_deadline(session):
    deadline = _rules._as_utc(session.get("deadline_at"))
    if deadline:
        return deadline
    start = _rules._as_utc(session.get("start_time"))
    if not start:
        raise HTTPException(status_code=409, detail="The attempt has no valid start time. Contact the placement team.")
    # Older attempts used a fixed two-hour duration.
    return start + timedelta(hours=2)


def _finished_sections(session):
    """Sections the student finished early: {section: finished_at}."""
    finished = session.get("section_finished") or {}
    if isinstance(finished, str):
        try:
            finished = json.loads(finished)
        except ValueError:
            finished = {}
    times = {name: _rules._as_utc(value) for name, value in finished.items()} if isinstance(finished, dict) else {}
    return {name: value for name, value in times.items() if value}


def _section_windows(session):
    """(section, opens_at, closes_at) in order, for a test with a timer on each section.

    A section the student finished early closes when they finished it, and the next
    one opens then. Its closing time stays as planned, so the unused minutes carry over.
    """
    windows = []
    finished = _finished_sections(session)
    opens = planned_close = _rules._as_utc(session.get("start_time"))
    for question in session.get("questions") or []:
        minutes = question.get("section_minutes")
        name = question.get("category")
        if not opens or not minutes or any(window[0] == name for window in windows):
            continue
        planned_close += timedelta(minutes=minutes)
        closes = planned_close
        done = finished.get(name)
        if done and opens <= done < closes:
            closes = done
        windows.append((name, opens, closes))
        opens = closes
    return windows


def _sections_for_client(session, now):
    """The section clock the exam page shows, in seconds from now."""
    return [
        {"name": name, "opens_in": (opens - now).total_seconds(), "closes_in": (closes - now).total_seconds()}
        for name, opens, closes in _section_windows(session)
    ]


def _question_answered(question, answers, coding):
    key = str(question.get("id"))
    submission = coding.get(key)
    if isinstance(submission, dict):
        submission = submission.get("code")
    return bool(str(answers.get(key) or "").strip() or str(submission or "").strip())


def _keep_closed_sections(session, answers, coding):
    """Outside a section's own time, what was already saved for it stands."""
    windows = _section_windows(session)
    if not windows:
        return answers, coding
    now = datetime.now(timezone.utc)
    finished = _finished_sections(session)
    # A section finished early is closed at once: no save grace, no going back.
    open_now = {name for name, opens, closes in windows
                if name not in finished and opens <= now < closes + _rules.SECTION_SAVE_GRACE}
    locked = {str(question.get("id")) for question in session.get("questions") or []
              if question.get("category") not in open_now}
    return tuple(
        {**{key: value for key, value in sent.items() if key not in locked},
         **{key: value for key, value in (saved or {}).items() if key in locked}}
        for sent, saved in ((answers, session.get("answers")), (coding, session.get("coding_submissions")))
    )


# Columns the 15-second heartbeat needs. Skipping the large questions/answers JSON keeps
# each heartbeat light when hundreds of students are in a live test.
HEARTBEAT_FIELDS = ("session_id, student_roll_number, student_name, status, test_id, start_time, deadline_at, "
                    "proctor_token_hash, suspicious_events")


def _find_assessment_session(db, attempt_id=None, roll=None, *, draft_only=False, test_id=_rules.PLACEMENT_TEST_ID,
                             include_disqualified=False, prefer_saved_result=False, fields=None):
    lock = " FOR UPDATE" if isinstance(db, _db.PostgresCursorAdapter) else ""
    if attempt_id and lock:
        try:
            attempt_id = str(uuid.UUID(attempt_id))
        except ValueError:
            return None
    if prefer_saved_result:
        if attempt_id and isinstance(db, (_db.PostgresCursorAdapter, _db.SQLiteCursorAdapter)):
            placeholders = ", ".join(["%s"] * len(_rules.FINAL_ASSESSMENT_STATUSES))
            db.execute(
                "SELECT session_id, student_roll_number, status, test_id, proctor_token_hash "
                f"FROM test_sessions WHERE session_id = %s AND status IN ({placeholders})",
                (attempt_id, *_rules.FINAL_ASSESSMENT_STATUSES),
            )
            if session := db.fetchone():
                return session
        _db._lock_sqlite_writes(db)
    if attempt_id:
        if fields is None:
            fields = ("session_id, student_roll_number, status, start_time, deadline_at, draft_revision, proctor_token_hash, "
                      "questions, answers, coding_submissions, section_finished") if draft_only else "*"
        db.execute(f"SELECT {fields} FROM test_sessions WHERE session_id = %s" + lock, (attempt_id,))
    else:
        statuses = ("(status = 'started' OR (status = 'disqualified' AND proctor_token_hash IS NOT NULL))"
                    if include_disqualified else "status = 'started'")
        db.execute(
            f"""
            SELECT * FROM test_sessions
            WHERE student_roll_number = %s AND test_id = %s AND {statuses}
            ORDER BY start_time DESC, session_id DESC LIMIT 1
            """ + lock,
            (roll, test_id),
        )
    return db.fetchone()


def _proctor_token_hash(token):
    return sha256(token.bytes).hexdigest() if token else ""


def _check_proctor_token(session, token):
    expected = session.get("proctor_token_hash")
    if session["status"] == "started" and expected and not compare_digest(expected, _proctor_token_hash(token)):
        raise HTTPException(403, "This attempt is locked to the tab where it started. Return to that tab or contact your proctor.")


def _candidate_result(session, result):
    from modules.assessment import weekly_tests

    if weekly_tests.is_weekly_test(session.get("test_id")):
        # Weekly and practice tests are for the student's own revision: show the marks.
        return {"status": result.get("status"), "assessment_status": result.get("assessment_status"),
                "violation_count": result.get("violation_count"), "scheduled_assessment": True, "report": [],
                "weekly_assessment": True, **weekly_tests.candidate_view(result)}
    if str(session.get("test_id") or "").startswith("scheduled-"):
        # Marks of a scheduled test are for the placement team only.
        score = result.get("score") or {}
        return {"status": result.get("status"), "assessment_status": result.get("assessment_status"),
                "violation_count": result.get("violation_count"), "scheduled_assessment": True, "report": [],
                "score": {key: score.get(key) for key in ("attempted", "question_count")}}
    # Protected question pools are reused. Keep per-question grading in the staff records.
    return {**result, "report": []} if session.get("proctor_token_hash") else result


def _saved_result(db, session):
    if str(session.get("test_id") or "").startswith("scheduled-"):
        db.execute("SELECT result_data FROM trainer_test_results WHERE session_id=%s", (str(session["session_id"]),))
        row = db.fetchone()
        result = row["result_data"] if row else None
        if isinstance(result, str):
            result = json.loads(result)
    else:
        result = _results._existing_submission_result(db, str(session["session_id"]))
    if result is None and str(session.get("test_id") or "").startswith("restarted-"):
        raise HTTPException(status_code=409, detail="The placement team restarted this test for you. "
                                                    "Reopen the test link to start again.")
    if result is None:
        raise HTTPException(status_code=409, detail="This attempt is closed and its result is unavailable. Contact the placement team.")
    shown = _candidate_result(session, result)
    if shown.get("scheduled_assessment") and not shown.get("weekly_assessment"):
        from modules.assessment import scheduled_tests

        # Marks reach the student only once the placement team publishes them.
        if scheduled_tests.results_published(db, session["test_id"]):
            score = result.get("score") or {}
            shown["score"] = {**shown["score"], **{key: score.get(key) for key in ("total", "max_marks", "percentage")}}
            shown["results_published"] = True
    return shown


def _draft_submission(session):
    return _schemas.SubmitTestRequest(
        attempt_id=str(session["session_id"]),
        answers=session.get("answers") or {},
        coding_submissions=session.get("coding_submissions") or {},
    )
