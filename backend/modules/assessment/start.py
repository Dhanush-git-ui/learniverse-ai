"""Starting and resuming an attempt, and listing published tests."""
import logging
import os
import json
import re
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from fastapi import Depends, HTTPException, BackgroundTasks
from config import settings
from modules.assessment import coding_grader
from modules.identity import User, get_current_user

from modules.assessment import attempts as _attempts
from modules.assessment import candidates as _candidates
from modules.assessment import db as _db
from modules.assessment import grading as _grading
from modules.assessment import questions as _questions
from modules.assessment import retake as _retake
from modules.assessment import rules as _rules
from modules.assessment import schemas as _schemas
from modules.assessment import submit as _submit
from modules.assessment.router import router

logger = logging.getLogger("learniverse.assessment")



def _attempt_response(db, session, background_tasks, proctor_token=None, *, bind_legacy=False):
    attempt_id = str(session["session_id"])
    if session["status"] in _rules.FINAL_ASSESSMENT_STATUSES:
        return {"has_active_session": False, "attempt_id": attempt_id, "result": _attempts._saved_result(db, session)}
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment is not available to resume.")
    now = datetime.now(timezone.utc)
    deadline = _attempts._attempt_deadline(session)
    if now >= deadline:
        result = _submit._finalize_assessment(db, session, _attempts._draft_submission(session), background_tasks, "auto_submitted")
        return {"has_active_session": False, "attempt_id": attempt_id, "result": _attempts._candidate_result(session, result)}

    _attempts._check_proctor_token(session, proctor_token)
    questions = _questions._sanitize_questions_for_candidate(session.get("questions") or [])
    if not questions:
        raise HTTPException(status_code=409, detail="No questions were saved with this attempt. Contact the placement team.")
    if bind_legacy and not session.get("proctor_token_hash"):
        db.execute("UPDATE test_sessions SET proctor_token_hash = %s WHERE session_id = %s",
                   (_attempts._proctor_token_hash(proctor_token), attempt_id))
        db.commit()
    return {
        "has_active_session": True,
        "attempt_id": attempt_id,
        "test_id": session["test_id"],
        "session_id": attempt_id,
        "duration": max(1, int((deadline - now).total_seconds())),
        "deadline_at": deadline.isoformat(),
        "server_time": now.isoformat(),
        "questions": questions,
        "roll_number": session["student_roll_number"],
        "student_name": session.get("student_name"),
        "branch": session.get("branch"),
        "role": "Campus Placement Assessment",
        "saved_answers": session.get("answers") or {},
        "saved_coding_submissions": session.get("coding_submissions") or {},
        "graded_coding": _grading._candidate_coding_receipts(session.get("coding_grading") or {}),
        "draft_revision": session.get("draft_revision") or 0,
        "violation_count": len(_rules.counted_events(session.get("suspicious_events"))),
        "sections": _attempts._sections_for_client(session, now),
    }


@router.get("/published-tests")
def published_tests_route(test_id: str | None = None, current_user: User = Depends(get_current_user)):
    # Use the cursor inside one worker thread so a connection is never held while
    # the request waits for another thread.
    with contextmanager(_db.get_db_cursor)() as db:
        return list_published_trainer_tests(current_user, db, include_test_id=test_id)


def list_published_trainer_tests(current_user: User, db, include_test_id: str | None = None):
    """The student's test cards. Practice tests have their own history and are listed
    here only when asked for by id (the runner page of that practice test)."""
    from modules.assessment.open_registration import GUEST_KEY
    from modules.assessment.question_bank_admin import ensure_question_bank_schema
    from modules.assessment.scheduled_tests import as_utc, exam_rules, schedule_status, student_rolls

    if current_user.role == "admin":
        raise HTTPException(status_code=403, detail="Student test cards are available to student accounts.")
    from modules.assessment import weekly_tests

    ensure_question_bank_schema(db)
    now = datetime.now(timezone.utc)
    roll = current_user.record_key.strip().upper()
    try:
        # This week's cumulative test appears even if the release job has not run yet.
        with _db._statement_savepoint(db, "weekly_release"):
            weekly_tests.release_for_student(db, roll, now)
    except Exception:
        logger.exception("Could not release the weekly test for a student")
    db.execute("""
        SELECT t.test_id, t.title, t.role_name, t.total_time, t.total_score, s.starts_at, s.ends_at, s.description,
               s.questions AS saved_questions, t.test_data,
               COALESCE(s.question_count, (SELECT COUNT(DISTINCT q.question_id) FROM trainer_test_questions q
                                         WHERE q.test_id=t.test_id)) AS question_count,
               (EXISTS(SELECT 1 FROM test_sessions ts WHERE ts.test_id=t.test_id
                       AND UPPER(TRIM(ts.student_roll_number))=%s
                       AND ts.status IN ('completed', 'auto_submitted', 'disqualified'))
                AND NOT EXISTS(SELECT 1 FROM assessment_retake_grants g WHERE g.test_id=t.test_id
                               AND g.roll_number=%s AND g.used_at IS NULL)
                AND NOT EXISTS(SELECT 1 FROM test_sessions ts WHERE ts.test_id=t.test_id
                               AND ts.student_roll_number=%s AND ts.status='started')) AS submitted
        FROM trainer_tests t LEFT JOIN trainer_test_schedules s ON s.test_id=t.test_id
        WHERE t.status IN ('Published', 'In Progress') AND (SUBSTR(t.test_id, 1, 19) <> 'scheduled-practice-' OR t.test_id=%s)
          AND (s.test_id IS NULL OR EXISTS(SELECT 1 FROM trainer_test_assignments a WHERE a.test_id=t.test_id
                                           AND a.roll_number IN (%s, %s)))
        ORDER BY t.updated_at DESC
    """, (roll, roll, roll, include_test_id or "", *(student_rolls(roll, current_user.email) + [roll])[:2]))
    items = [dict(row) for row in db.fetchall()]
    if GUEST_KEY.fullmatch(roll):
        items = [item for item in items if item["starts_at"] is not None]
    for item in items:
        item["submitted"] = bool(item["submitted"])
        item.update(exam_rules(item.pop("saved_questions")))
        data = item.pop("test_data", None)
        data = json.loads(data) if isinstance(data, str) else (data or {})
        if isinstance(data, dict) and data.get("weekly"):
            item["weekly"] = data["weekly"]
        if isinstance(data, dict) and data.get("resultsPublished") and item["submitted"]:
            from modules.assessment.scheduled_tests import student_result

            item["result"] = student_result(db, item["test_id"], roll)
        if item["starts_at"] is not None:
            item["status"] = schedule_status(item["starts_at"], item["ends_at"], now)
            item["starts_at"] = as_utc(item["starts_at"]).isoformat()
            item["ends_at"] = as_utc(item["ends_at"]).isoformat()
    return {"items": items, "server_time": now.isoformat()}


@router.post("/start")
def start_attempt(req: _schemas.StartAttemptRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return _start_attempt(req, background_tasks, current_user, db)


def _start_attempt(req: _schemas.StartAttemptRequest, background_tasks: BackgroundTasks, current_user: User, db):
    from modules.assessment import open_registration, scheduled_tests
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    clean_roll = (req.roll_number or req.user_id or "").strip().upper()
    if not re.fullmatch(r"(?:[A-Z0-9]{8,12}|(?:LU|GU)[0-9A-F]{32})", clean_roll):
        raise HTTPException(status_code=400, detail="Enter a valid roll number.")
    _candidates._assert_candidate_identity(current_user, clean_roll)
    if current_user.role == "student":
        clean_roll = current_user.record_key.strip().upper()
    if not req.proctor_token:
        raise HTTPException(422, "Open the assessment in the browser to start a protected attempt.")
    assessment_test_id = (req.trainer_test_id or _rules.PLACEMENT_TEST_ID).strip()
    ensure_question_bank_schema(db)
    _db._lock_sqlite_writes(db)
    trainer_test = None
    schedule = None
    assignment = None
    if req.trainer_test_id:
        lock = " FOR SHARE" if isinstance(db, _db.PostgresCursorAdapter) else ""
        db.execute(
            "SELECT test_id, title, role_name, status, total_time FROM trainer_tests WHERE test_id=%s" + lock,
            (assessment_test_id,),
        )
        trainer_test = db.fetchone()
        if not trainer_test:
            raise HTTPException(status_code=404, detail="This published test is unavailable. Ask your instructor to publish it again.")
        schedule = scheduled_tests.schedule_for(db, assessment_test_id)
        if schedule:
            if current_user.role != "student":
                raise HTTPException(403, "Open this assessment with an assigned student account.")
            assignment = scheduled_tests.claim_assignment(db, assessment_test_id, current_user.record_key,
                                                          current_user.email)
            if not assignment or assignment["roll_number"] != clean_roll:
                raise HTTPException(404, "This assessment is unavailable for your account.")
    if schedule is None and open_registration.GUEST_KEY.fullmatch(current_user.record_key):
        # A link registration opens its own test, not the placement paper or practice tests.
        raise HTTPException(404, "This assessment is unavailable for your account.")
    person = open_registration.registration_for(db, assessment_test_id, clean_roll) if schedule else None
    if person:
        email = person["email"].strip().lower()
        open_registration.lock_registration_email(db, assessment_test_id, email)
    _retake._lock_attempt_identity(db, assessment_test_id, clean_roll)

    restarted_attempt = False
    if req.attempt_id:
        session = _attempts._find_assessment_session(db, attempt_id=str(req.attempt_id))
        if session and str(session["test_id"]).startswith("restarted-") \
                and str(session["test_id"]).endswith(f"-{assessment_test_id}"):
            # The placement team restarted this student's attempt; the browser still remembers it.
            _candidates._assert_session_owner(current_user, session)
            session, restarted_attempt = None, True
        if session:
            _candidates._assert_session_owner(current_user, session)
            if session["student_roll_number"].strip().upper() != clean_roll or session["test_id"] != assessment_test_id:
                raise HTTPException(status_code=409, detail="The selected attempt belongs to another assessment.")
            return _attempt_response(db, session, background_tasks, req.proctor_token, bind_legacy=True)

    active_session = _attempts._find_assessment_session(db, roll=clean_roll, test_id=assessment_test_id)
    if active_session:
        return _attempt_response(db, active_session, background_tasks, req.proctor_token, bind_legacy=True)

    retake_grant_id = None
    if finished := _retake._latest_finished_attempt(db, clean_roll, assessment_test_id):
        retake_grant_id = _retake._open_retake_grant(db, assessment_test_id, clean_roll)
        if retake_grant_id is None:
            return _attempt_response(db, finished, background_tasks, req.proctor_token)
    elif person:
        # Older registrations could reuse one email with several roll numbers.
        db.execute("""
            SELECT 1 FROM test_registrations r
            JOIN test_sessions ts ON ts.test_id=r.test_id AND ts.student_roll_number=r.record_key
            WHERE r.test_id=%s AND LOWER(TRIM(r.email))=%s AND r.record_key<>%s
                AND ts.status IN ('started', 'completed', 'auto_submitted', 'disqualified')
            LIMIT 1
        """, (assessment_test_id, email, clean_roll))
        if db.fetchone():
            raise HTTPException(409, "This email already has an attempt for this test. "
                                     "Use the original registration or contact the placement team.")
    if trainer_test and trainer_test["status"] not in {"Published", "In Progress"}:
        raise HTTPException(status_code=404, detail="This published test is unavailable. Ask your instructor to publish it again.")

    registered = next((s for s in _candidates._get_roster() if str(s.get("roll_number") or "").strip().upper() == clean_roll), None) or {}
    student_name = registered.get("name") or req.student_name or "Candidate"
    branch = registered.get("branch") or req.branch or "CSE"
    year = req.year or "3rd/4th Year"
    if schedule:
        status = scheduled_tests.schedule_status(schedule["starts_at"], schedule["ends_at"], datetime.now(timezone.utc))
        if status != "Live":
            detail = "This assessment has not started yet." if status == "Upcoming" else "This assessment has closed."
            raise HTTPException(409, detail)
        questions = scheduled_tests.candidate_questions(schedule)
        assessment_duration = int(trainer_test["total_time"]) * 60
        student_name = person["full_name"] if person else registered.get("name") or clean_roll
        branch = assignment["department"]
        year = assignment["academic_year"]
    elif trainer_test:
        db.execute(
            "SELECT q.id, q.category, q.question_type, q.topic, q.difficulty, q.question, q.options, q.correct_option, q.answer, q.explanation, ttq.marks, s.name AS section_name FROM trainer_test_questions ttq JOIN trainer_test_sections s ON s.section_id=ttq.section_id JOIN questions q ON q.id=ttq.question_id WHERE ttq.test_id=%s ORDER BY s.position, ttq.position",
            (assessment_test_id,),
        )
        questions = []
        for row in db.fetchall():
            question_type = str(row.get("question_type") or "mcq").casefold()
            if question_type not in {"mcq", "multiple_choice", "multiple-choice"}:
                raise HTTPException(status_code=422, detail="This test includes a question type that the assessment runner cannot grade yet. Please publish an MCQ-only test.")
            options = row.get("options") or []
            if isinstance(options, str):
                try:
                    options = json.loads(options)
                except (TypeError, ValueError):
                    options = []
            if not isinstance(options, list) or len(options) < 2 or not row.get("correct_option"):
                raise HTTPException(status_code=422, detail="A selected question is missing options or its verified answer key.")
            raw_category = str(row.get("category") or row.get("section_name") or "").casefold()
            category = "Verbal" if "verbal" in raw_category else "Computer_Fundamentals" if any(word in raw_category for word in ("computer", "technical", "fundamental", "core cs")) else "Aptitude"
            questions.append({
                "id": str(row["id"]), "category": category, "topic": row.get("topic") or "General",
                "difficulty": row.get("difficulty") or "Medium", "question": row.get("question") or "",
                "options": [str(option) for option in options], "correct_option": str(row["correct_option"]).strip().upper(),
                "answer": row.get("answer"), "explanation": row.get("explanation") or "",
                "marks": float(row.get("marks") or 1), "question_type": "mcq",
            })
        if not questions:
            raise HTTPException(status_code=422, detail="This published test has no questions. Add questions before starting it.")
        assessment_duration = max(1, int(trainer_test.get("total_time") or 45)) * 60
        student_name = req.student_name or "Candidate"
        branch = req.branch or "CSE"
    else:
        pool = _questions._get_all_questions_cached(db)
        prepared = (
            _questions._prepare_candidate_question(dict(question))
            for category in ("Aptitude", "Verbal", "Computer_Fundamentals")
            for question in _questions._sample_questions_by_difficulty(pool, category, 20)
        )
        questions = [question for question in prepared if question is not None]
        if not questions:
            raise HTTPException(status_code=503, detail="Assessment questions are unavailable.")
        questions.extend(coding_grader.sample_assessment_coding_questions())
        assessment_duration = settings.ASSESSMENT_MAX_DURATION_SECONDS
    if not questions:
        raise HTTPException(status_code=503, detail="Assessment questions are unavailable.")

    session_id = str(uuid.uuid4() if restarted_attempt else req.attempt_id or uuid.uuid4())
    token_hash = _attempts._proctor_token_hash(req.proctor_token)
    now = datetime.now(timezone.utc)
    deadline = now + timedelta(seconds=assessment_duration)
    if schedule:
        deadline = min(deadline, scheduled_tests.as_utc(schedule["ends_at"]))
        if now >= deadline:
            raise HTTPException(409, "This assessment has closed.")
    db.execute(
        """
        INSERT INTO test_sessions (
            session_id, test_id, student_roll_number, student_name, branch, year,
            status, total_questions, unanswered, browser, questions, start_time, deadline_at, proctor_token_hash
        )
        VALUES (%s, %s, %s, %s, %s, %s, 'started', %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (session_id) DO NOTHING;
        """,
        (session_id, assessment_test_id, clean_roll, student_name[:100], branch[:50],
         year[:20], len(questions), len(questions),
         str(req.browser_info.get("user_agent", "Web Browser"))[:500], questions, now, deadline, token_hash),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Could not reserve this attempt. Please retry.")
    if retake_grant_id:
        db.execute(
            "UPDATE assessment_retake_grants SET used_by_session_id=%s, used_at=%s WHERE grant_id=%s AND used_at IS NULL",
            (session_id, now, retake_grant_id),
        )
        if db.rowcount != 1:
            raise HTTPException(status_code=409, detail="Could not reserve this attempt. Please retry.")
    db.commit()
    return _attempt_response(db, {
        "session_id": session_id, "test_id": assessment_test_id, "status": "started", "student_roll_number": clean_roll,
        "student_name": student_name, "branch": branch, "questions": questions, "deadline_at": deadline,
        "proctor_token_hash": token_hash, "start_time": now,
    }, background_tasks, req.proctor_token)


@router.post("/resume")
def resume_attempt(req: _schemas.ResumeAttemptRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    _candidates._assert_candidate_identity(current_user, req.user_id)
    clean_roll = req.user_id.strip().upper()
    with contextmanager(_db.get_db_cursor)() as db:
        session = _attempts._find_assessment_session(db, attempt_id=req.attempt_id, roll=clean_roll, prefer_saved_result=True)
        if not session:
            return {"has_active_session": False}
        _candidates._assert_session_owner(current_user, session)
        return _attempt_response(db, session, background_tasks, req.proctor_token)
