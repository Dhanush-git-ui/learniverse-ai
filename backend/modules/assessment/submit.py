"""During and after an attempt: violations, autosave, code runs, submission, feedback."""
import asyncio
import logging
import os
import json
import uuid
import time as _time
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from fastapi import Depends, HTTPException, BackgroundTasks
from starlette.concurrency import run_in_threadpool
from config import settings
from modules.assessment import coding_grader
from modules.identity import User, get_current_user

from modules.assessment import attempts as _attempts
from modules.assessment import candidates as _candidates
from modules.assessment import db as _db
from modules.assessment import grading as _grading
from modules.assessment import results as _results
from modules.assessment import rules as _rules
from modules.assessment import schemas as _schemas
from modules.assessment.router import router

logger = logging.getLogger("learniverse.assessment")



def expire_scheduled_attempts(batch_size: int = 20) -> int:
    """Finalize saved drafts even when the candidate's browser is offline."""
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    count = 0
    for _ in range(batch_size):
        with contextmanager(_db.get_db_cursor)() as db:
            ensure_question_bank_schema(db)
            _db._lock_sqlite_writes(db)
            lock = " FOR UPDATE OF ts SKIP LOCKED" if isinstance(db, _db.PostgresCursorAdapter) else ""
            db.execute("""
                SELECT ts.* FROM test_sessions ts JOIN trainer_test_schedules s ON s.test_id=ts.test_id
                WHERE ts.status='started' AND ts.deadline_at <= %s
                ORDER BY ts.deadline_at LIMIT 1
            """ + lock, (datetime.now(timezone.utc),))
            session = db.fetchone()
            if not session:
                break
            _finalize_assessment(db, session, _attempts._draft_submission(session), BackgroundTasks(), "auto_submitted")
            count += 1
    return count


@router.post("/log-violation")
def log_violation_route(req: _schemas.LogViolationRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return log_violation(req, background_tasks, current_user, db)


def log_violation(req: _schemas.LogViolationRequest, background_tasks: BackgroundTasks, current_user: User, db):
    _db._lock_sqlite_writes(db)
    session = _attempts._find_assessment_session(db, attempt_id=req.attempt_id)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _candidates._assert_session_owner(current_user, session)
    _attempts._check_proctor_token(session, req.proctor_token)
    if session["status"] in _rules.FINAL_ASSESSMENT_STATUSES:
        result = _attempts._saved_result(db, session)
        return {"status": "finalized", "violation_count": result["violation_count"], "result": result}
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is not active.")

    now = datetime.now(timezone.utc)
    if now >= _attempts._attempt_deadline(session):
        result = _attempts._candidate_result(session, _finalize_assessment(db, session, _attempts._draft_submission(session), background_tasks, "auto_submitted"))
        return {"status": "finalized", "violation_count": result["violation_count"], "result": result}

    attempt_id = str(session["session_id"])
    db.execute("SELECT COUNT(*) AS count FROM violations WHERE attempt_id = %s", (attempt_id,))
    count = db.fetchone()["count"]
    events = session.get("suspicious_events") or []
    event_id = str(req.event_id) if req.event_id else None
    saved = next((event for event in events if event_id and event.get("event_id") == event_id), None)
    if saved:
        return {"status": "logged", "violation_count": count, "disqualified": False, "counted": saved.get("counted", True)}
    if req.violation_type in _rules.IGNORED_EVENTS:
        return {"status": "logged", "violation_count": count, "disqualified": False}
    if req.violation_type == _rules.NO_CAMERA_EVENT:
        if not any(event.get("type") == _rules.NO_CAMERA_EVENT for event in events):
            events.append({"type": _rules.NO_CAMERA_EVENT, "details": "Took the test without a camera.",
                           "timestamp": now.isoformat()})
            db.execute("UPDATE test_sessions SET suspicious_events = %s WHERE session_id = %s", (events, attempt_id))
        return {"status": "logged", "violation_count": count, "disqualified": False}
    kind = req.violation_type
    if kind == _rules.PASTE_EVENT and _rules.is_paste_after_leaving(events, req.nothing_typed_since_leaving, now):
        kind = _rules.PASTE_AFTER_LEAVING
    counted = _rules.is_new_violation(events, kind, now, session.get("start_time"))
    # A page exit is always stored: the next one counts only if this one is on record.
    if (not counted and kind != _rules.PAGE_EXIT
            and sum(not event.get("counted", True) for event in events) >= _rules.MAX_UNCOUNTED_EVENTS):
        return {"status": "logged", "violation_count": count, "disqualified": False}
    event = {"type": kind, "details": req.details, "timestamp": now.isoformat()}
    if counted:
        # The violations table holds only what counts; every event is kept in suspicious_events.
        db.execute(
            "INSERT INTO violations (attempt_id, type, details) VALUES (%s, %s, %s)",
            (attempt_id, kind, req.details),
        )
        count += 1
    else:
        event["counted"] = False
    if event_id:
        event["event_id"] = event_id
    events.append(event)
    violation = kind.lower()
    db.execute(
        """
        UPDATE test_sessions
        SET tab_switch_count = COALESCE(tab_switch_count, 0) + %s,
            fullscreen_exit_count = COALESCE(fullscreen_exit_count, 0) + %s,
            copy_attempts = COALESCE(copy_attempts, 0) + %s,
            suspicion_score = %s, suspicious_events = %s
        WHERE session_id = %s
        """,
        (int(counted and "tab" in violation), int(counted and "fullscreen" in violation), 
         int("copy" in violation or "paste" in violation),
         _grading._calculate_suspicion_score(events, count), events, attempt_id),
    )
    if counted and count >= _rules.MAX_ALLOWED_VIOLATIONS:
        result = _attempts._candidate_result(session, _finalize_assessment(db, session, _attempts._draft_submission(session), background_tasks, "disqualified"))
        return {"status": "finalized", "violation_count": count, "disqualified": True, "result": result}
    db.commit()
    return {"status": "logged", "violation_count": count, "disqualified": False, "counted": counted,
            "flagged": _rules.review_state(events) == "flagged"}


@router.post("/autosave", name="auto_save")
def autosave_assessment(req: _schemas.AutoSaveRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return auto_save(req, current_user, db)


def auto_save(req: _schemas.AutoSaveRequest, current_user: User, db):
    _db._lock_sqlite_writes(db)
    session = _attempts._find_assessment_session(db, attempt_id=req.attempt_id, draft_only=True)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _candidates._assert_session_owner(current_user, session)
    _attempts._check_proctor_token(session, req.proctor_token)
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is closed.")
    if datetime.now(timezone.utc) >= _attempts._attempt_deadline(session):
        raise HTTPException(status_code=409, detail="The assessment deadline has passed.")

    revision = session.get("draft_revision") or 0
    if req.draft_revision is not None and req.draft_revision != revision:
        raise HTTPException(status_code=409, detail="A newer draft was saved. Reopen the attempt before saving again.")
    db.execute(
        """
        UPDATE test_sessions
        SET answers = %s, coding_submissions = %s, draft_revision = draft_revision + 1
        WHERE session_id = %s AND status = 'started' AND draft_revision = %s;
        """,
        (*_attempts._keep_closed_sections(session, req.answers, req.coding_submissions), str(session["session_id"]), revision),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Assessment draft changed. Reopen the attempt before saving again.")
    db.commit()
    return {"status": "saved", "draft_revision": revision + 1}


@router.post("/finish-section", name="finish_section")
def finish_section_route(req: _schemas.FinishSectionRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return finish_section(req, current_user, db)


def finish_section(req: _schemas.FinishSectionRequest, current_user: User, db):
    """Save the draft, close the open section and open the next one with its full time.

    Allowed only for the section that is open now, only when every question in it is
    answered, and never for the last section (that one ends with Submit).
    """
    _db._lock_sqlite_writes(db)
    session = _attempts._find_assessment_session(db, attempt_id=req.attempt_id)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _candidates._assert_session_owner(current_user, session)
    _attempts._check_proctor_token(session, req.proctor_token)
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is closed.")
    now = datetime.now(timezone.utc)
    deadline = _attempts._attempt_deadline(session)
    if now >= deadline:
        raise HTTPException(status_code=409, detail="The assessment deadline has passed.")
    revision = session.get("draft_revision") or 0
    if req.draft_revision is not None and req.draft_revision != revision:
        raise HTTPException(status_code=409, detail="A newer draft was saved. Reopen the attempt before saving again.")

    windows = _attempts._section_windows(session)
    current = next((window for window in windows if window[1] <= now < window[2]), None)
    if current is None or current[0] != req.section:
        raise HTTPException(status_code=409, detail="That section is not the one open now.")
    if current == windows[-1]:
        raise HTTPException(status_code=409, detail="This is the last section. Submit the test to finish.")

    answers, coding = _attempts._keep_closed_sections(session, req.answers, req.coding_submissions)
    in_section = [question for question in session.get("questions") or [] if question.get("category") == req.section]
    left = sum(not _attempts._question_answered(question, answers, coding) for question in in_section)
    if left:
        raise HTTPException(
            status_code=409,
            detail=f"Answer all questions in {req.section} before moving on. {left} left.",
        )

    finished = {name: value.isoformat() for name, value in _attempts._finished_sections(session).items()}
    finished[req.section] = now.isoformat()
    updated = {**session, "section_finished": finished}
    # The whole test now ends when the last section's (shifted) time runs out.
    new_deadline = min(deadline, _attempts._section_windows(updated)[-1][2])
    db.execute(
        """
        UPDATE test_sessions
        SET answers = %s, coding_submissions = %s, section_finished = %s, deadline_at = %s,
            draft_revision = draft_revision + 1
        WHERE session_id = %s AND status = 'started' AND draft_revision = %s;
        """,
        (answers, coding, finished, new_deadline, str(session["session_id"]), revision),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Assessment draft changed. Reopen the attempt before saving again.")
    db.commit()
    return {
        "status": "section_finished",
        "draft_revision": revision + 1,
        "deadline_at": new_deadline.isoformat(),
        "server_time": now.isoformat(),
        "sections": _attempts._sections_for_client(updated, now),
    }


def _coding_question(db, req, current_user):
    if not req.code.strip():
        raise HTTPException(422, "Enter code before submitting.")
    session = _attempts._find_assessment_session(db, attempt_id=req.attempt_id)
    if not session:
        raise HTTPException(404, "Assessment session not found.")
    _candidates._assert_session_owner(current_user, session)
    _attempts._check_proctor_token(session, req.proctor_token)
    if session["status"] != "started" or datetime.now(timezone.utc) >= _attempts._attempt_deadline(session):
        raise HTTPException(409, "The assessment is closed to new code submissions.")
    question = next((question for question in session.get("questions") or []
                     if str(question.get("id")) == req.question_id and question.get("category") == "Coding"), None)
    if question is None:
        raise HTTPException(404, "Coding question not found in this assessment.")
    windows = _attempts._section_windows(session)
    now = datetime.now(timezone.utc)
    if windows and not any(name == "Coding" and opens <= now for name, opens, _ in windows):
        raise HTTPException(409, "The coding section has not opened yet.")
    return session, question


@router.post("/run-code")
def run_assessment_samples(req: _schemas.GradeCodeRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        _, question = _coding_question(db, req, current_user)
        examples = question.get("examples") or []
    if not coding_grader.coding_cases(question):
        raise HTTPException(422, "Sample execution is unavailable for this coding question.")
    if not coding_grader.grading_slots.acquire(blocking=False):
        raise HTTPException(429, "The code runner is busy. Retry shortly.")
    try:
        comparator = question.get("comparator", "exact_tokens")
        runs = coding_grader.run_cases_batch(req.code, req.language, [example["input"] for example in examples])
        results = []
        for example, run in zip(examples, runs):
            output = run["stdout"] if run["code"] == 0 else run["stderr"]
            results.append({
                "input": example["input"],
                "expected": example["output"],
                "actual": output,
                "passed": run["code"] == 0 and coding_grader.compare_output(example["output"], output, comparator=comparator),
            })
        from modules.analytics import record_activity
        record_activity(current_user.record_key, "assessment_sample_run", {
            "attempt_id": req.attempt_id, "question_id": req.question_id, "language": req.language,
            "code": req.code, "passed": sum(1 for r in results if r["passed"]), "total": len(results),
        }, role=current_user.role or "student")
        return {"results": results}
    except coding_grader.GraderUnavailable:
        raise HTTPException(503, "The code runner is temporarily unavailable.") from None
    finally:
        coding_grader.grading_slots.release()


@router.post("/grade-code")
async def grade_assessment_code(req: _schemas.GradeCodeRequest, current_user: User = Depends(get_current_user)):
    # Wait briefly without occupying a worker thread or checking out a database
    # connection. A slot covers recording the verdict as well.
    deadline = _time.monotonic() + coding_grader.GRADING_SLOT_WAIT_SECONDS
    while not coding_grader.grading_slots.acquire(blocking=False):
        remaining = deadline - _time.monotonic()
        if remaining <= 0:
            raise HTTPException(
                status_code=429,
                detail="The code grader is busy. Retry shortly.",
                headers={"Retry-After": "1"},
            )
        await asyncio.sleep(min(0.05, remaining))
    try:
        return await run_in_threadpool(_grade_assessment_code, req, current_user)
    finally:
        coding_grader.grading_slots.release()


def _grade_assessment_code(req: _schemas.GradeCodeRequest, current_user: User):
    attempt_id = req.attempt_id
    receipt = {"code": req.code, "language": req.language}
    with contextmanager(_db.get_db_cursor)() as db:
        _db._lock_sqlite_writes(db)
        session, question = _coding_question(db, req, current_user)
        cases = coding_grader.coding_cases(question)
        if not cases:
            raise HTTPException(422, "This coding question is reviewed by the placement team.")
        grading = session.get("coding_grading") or {}
        if _grading._active_coding_grade(grading):
            raise HTTPException(409, "A code submission is already being graded. Wait and retry.")
        previous = grading.get("grades", {}).get(req.question_id, {})
        if all(previous.get(key) == value for key, value in receipt.items()):
            return {"status": "graded"}
        if previous.get("submissions", 0) >= coding_grader.MAX_SUBMISSIONS_PER_QUESTION:
            raise HTTPException(429, "The coding submission limit for this question has been reached.")
        request_id = str(uuid.uuid4())
        grading["pending"] = {
            "request_id": request_id,
            "question_id": req.question_id,
            "expires_at": (datetime.now(timezone.utc) + timedelta(seconds=coding_grader.GRADING_LEASE_SECONDS)).isoformat(),
        }
        db.execute("UPDATE test_sessions SET coding_grading = %s WHERE session_id = %s", (grading, attempt_id))
        db.commit()

    try:
        comparator = question.get("comparator", "exact_tokens")
        if coding_grader.grade_code is coding_grader._DEFAULT_GRADE_CODE:
            detail = coding_grader.grade_code_detailed(req.code, req.language, cases, comparator=comparator)
            grade = {
                **receipt,
                "passed_cases": detail["passed_cases"],
                "total_cases": detail["total_cases"],
                "verdict": detail["verdict"],
                "runtime_ms": detail["runtime_ms"],
                "memory_kb": detail["memory_kb"],
                "submissions": previous.get("submissions", 0) + 1,
            }
        else:
            passed, total = coding_grader.grade_code(req.code, req.language, cases)
            grade = {**receipt, "passed_cases": passed, "total_cases": total, "submissions": previous.get("submissions", 0) + 1}
    except coding_grader.GraderUnavailable:
        grade = None

    with contextmanager(_db.get_db_cursor)() as db:
        _db._lock_sqlite_writes(db)
        session = _attempts._find_assessment_session(db, attempt_id=attempt_id)
        grading = (session or {}).get("coding_grading") or {}
        pending = grading.get("pending", {})
        if not session or session["status"] != "started" or pending.get("request_id") != request_id:
            raise HTTPException(409, "The code submission is no longer active.")
        del grading["pending"]
        if grade is not None:
            grading.setdefault("grades", {})[req.question_id] = grade
        db.execute("UPDATE test_sessions SET coding_grading = %s WHERE session_id = %s", (grading, attempt_id))
        db.commit()
    if grade is None:
        raise HTTPException(503, "The code grader is temporarily unavailable. Your previous graded version is still saved.")
    return {"status": "graded"}


@router.post("/submit", name="submit_test")
def submit_assessment(req: _schemas.SubmitTestRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    # Acquire and use the cursor in the same worker, then release it before any
    # post-submit tasks run. Those tasks may need their own connection.
    with contextmanager(_db.get_db_cursor)() as db:
        return submit_test(req, background_tasks, current_user, db)


def submit_test(req: _schemas.SubmitTestRequest, background_tasks: BackgroundTasks, current_user: User, db):
    session = _attempts._find_assessment_session(db, attempt_id=req.attempt_id, prefer_saved_result=True)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _candidates._assert_session_owner(current_user, session)
    _attempts._check_proctor_token(session, req.proctor_token)
    if session["status"] in _rules.FINAL_ASSESSMENT_STATUSES:
        return _attempts._saved_result(db, session)
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is not active.")
    if datetime.now(timezone.utc) >= _attempts._attempt_deadline(session):
        return _attempts._candidate_result(session, _finalize_assessment(db, session, _attempts._draft_submission(session), background_tasks, "auto_submitted"))
    if req.draft_revision is not None and req.draft_revision != (session.get("draft_revision") or 0):
        raise HTTPException(status_code=409, detail="A newer draft was saved. Reopen the attempt before submitting again.")
    req.answers, req.coding_submissions = _attempts._keep_closed_sections(session, req.answers, req.coding_submissions)
    return _attempts._candidate_result(session, _finalize_assessment(db, session, req, background_tasks, "completed"))


def _finalize_assessment(db, session, req, background_tasks, final_status):
    grading = session.get("coding_grading") or {}
    if final_status != "disqualified" and _grading._active_coding_grade(grading):
        raise HTTPException(409, "Code grading is still in progress. Please wait before submitting.")
    db.execute(
        "UPDATE test_sessions SET status = 'submitting' WHERE session_id = %s AND status = 'started'",
        (str(session["session_id"]),),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Assessment session is not active.")

    saved_questions = session.get("questions") or []
    report_questions = {str(q["id"]): q for q in saved_questions if isinstance(q, dict) and "id" in q}

    section_breakdown = {}

    detailed_report = []
    response_rows = []
    coding_grades = grading.get("grades", {})
    peer_coding_submissions = None

    for q_id, q_meta in report_questions.items():
        sec = q_meta.get("category", "Aptitude")
        if sec not in section_breakdown:
            section_breakdown[sec] = {"questions": 0, "attempted": 0, "correct": 0, "wrong": 0, "marks": 0.0, "max_marks": 0.0}
        section_breakdown[sec]["questions"] += 1
        section_breakdown[sec]["max_marks"] += float(q_meta.get("marks", 1))

        is_coding = (sec == "Coding" or q_meta.get("question_type") == "coding")
        is_scenario = (sec == "Real-World Scenarios" or q_meta.get("question_type") == "scenario" or "scenario" in q_id.lower())
        is_fill_blank = q_meta.get("question_type") == "fill_blank"
        user_ans = req.answers.get(q_id, "")
        sub_coding = req.coding_submissions.get(q_id, {})

        is_attempted = False
        is_correct = False
        marks_awarded = 0.0
        coding_meta = {}

        if is_coding:
            sub_coding = sub_coding if isinstance(sub_coding, dict) else {}
            if isinstance(user_ans, str) and q_id in req.answers:
                sub_coding = {**sub_coding, "code": user_ans}
            draft_code = sub_coding.get("code")
            draft_code = draft_code if isinstance(draft_code, str) else ""
            grade = coding_grades.get(q_id)
            user_code = grade["code"] if grade else draft_code
            is_attempted, passed, total, is_correct, marks_awarded = _grading._score_coding_submission(
                sub_coding, grade, q_meta.get("marks", 1), bool(q_meta.get("all_or_nothing")),
                bool(q_meta.get("even_split")),
            )
            
            try:
                sols = json.loads(q_meta["answer"]) if isinstance(q_meta.get("answer"), str) else (q_meta.get("answer") or {})
            except Exception:
                sols = {}

            # Plagiarism check against other candidate submissions (fetched once per submit, not per coding question)
            other_codes = []
            if is_attempted:
                if peer_coding_submissions is None:
                    db.execute("""
                        SELECT coding_submissions FROM test_sessions
                        WHERE session_id <> %s AND coding_submissions IS NOT NULL
                        LIMIT 50;
                    """, (str(session.get("session_id")),))
                    peer_coding_submissions = list(db.fetchall() or [])
                for prev_sess in peer_coding_submissions:
                    cs = prev_sess.get("coding_submissions")
                    if isinstance(cs, str):
                        try: cs = json.loads(cs)
                        except Exception: cs = {}
                    if isinstance(cs, dict) and q_id in cs:
                        c_item = cs[q_id]
                        c_str = c_item.get("code") if isinstance(c_item, dict) else str(c_item)
                        if c_str:
                            other_codes.append(str(c_str))

            plag_info = _grading.check_code_plagiarism(user_code, other_codes)

            coding_meta = {
                "user_code": user_code,
                "language": grade["language"] if grade else sub_coding.get("language"),
                "grading_status": "graded" if grade else "unsubmitted" if coding_grader.coding_cases(q_meta) else "manual_review",
                **({"unsubmitted_draft": draft_code} if grade and draft_code != user_code and draft_code.strip() else {}),
                "optimal_code": sols.get("optimal_code", ""),
                "brute_code": sols.get("brute_code", ""),
                "time_complexity": sols.get("time_complexity", "O(N)"),
                "passed_cases": passed,
                "total_cases": total,
                "plagiarism_score": plag_info["score"],
                "plagiarism_flag": plag_info["flagged"],
                "plagiarism_warning": plag_info["warning"]
            }
        elif is_scenario:
            is_attempted, marks_awarded, is_correct, needs_manual_review = _grading._score_scenario_submission(user_ans, q_meta)
        elif is_fill_blank:
            is_attempted, is_correct = _grading._score_fill_blank(user_ans, q_meta.get("accepted_answers"))
            marks_awarded = float(q_meta.get("marks", 1)) if is_correct else 0.0
        else:
            is_attempted = (user_ans is not None and str(user_ans).strip() != "")
            correct_opt = q_meta.get("correct_option", "A")
            is_correct = (user_ans == correct_opt)
            if is_attempted:
                if is_correct:
                    marks_awarded = float(q_meta.get("marks", 1))
                else:
                    marks_awarded = -float(q_meta.get("penalty", 0))

        if is_attempted:
            section_breakdown[sec]["attempted"] += 1

        if is_correct:
            section_breakdown[sec]["correct"] += 1
        elif is_attempted:
            section_breakdown[sec]["wrong"] += 1

        section_breakdown[sec]["marks"] += marks_awarded

        opts = q_meta.get("options") or []
        detailed_report.append({
            "id": q_id,
            "category": sec,
            "topic": q_meta.get("topic"),
            "difficulty": q_meta.get("difficulty"),
            "question": q_meta.get("question"),
            "options": opts,
            "correct_option": ("Manual review required" if needs_manual_review else "Evaluated by Engineering Rubrics") if is_scenario
            else " | ".join(q_meta.get("accepted_answers") or []) if is_fill_blank
            else (q_meta.get("correct_option") if not is_coding else None),
            "explanation": q_meta.get("explanation", ""),
            "user_answer": user_ans,
            "is_correct": is_correct,
            "marks_awarded": round(marks_awarded, 2),
            **({"needs_manual_review": needs_manual_review} if is_scenario else {}),
            "coding_details": coding_meta if is_coding else None,
            "question_type": "scenario" if is_scenario else ("coding" if is_coding else "fill_blank" if is_fill_blank else "mcq")
        })

        response_rows.append((
            str(uuid.uuid4()),
            str(session["session_id"]),
            sec,
            q_id,
            q_meta.get("question"),
            opts[0] if len(opts) > 0 else None,
            opts[1] if len(opts) > 1 else None,
            opts[2] if len(opts) > 2 else None,
            opts[3] if len(opts) > 3 else None,
            str(user_ans) if user_ans is not None else None,
            "Evaluated by Rubrics" if is_scenario else " | ".join(q_meta.get("accepted_answers") or [])[:500] if is_fill_blank else q_meta.get("correct_option"),
            is_correct,
            round(marks_awarded, 2),
            q_meta.get("difficulty", "Medium"),
            q_meta.get("topic", "General"),
            q_meta.get("explanation", "")
        ))

    score_total = sum(sec_data["marks"] for sec_data in section_breakdown.values())
    total_q_count = len(report_questions)
    total_attempted = sum(sec_data["attempted"] for sec_data in section_breakdown.values())
    total_correct = sum(sec_data["correct"] for sec_data in section_breakdown.values())
    total_wrong = sum(sec_data["wrong"] for sec_data in section_breakdown.values())
    unanswered_count = total_q_count - total_attempted
    max_marks = sum(float(q.get("marks", 1)) for q in report_questions.values())
    if max_marks <= 0:
        max_marks = float(total_q_count)
    percentage = round((score_total / max_marks * 100.0), 2) if max_marks > 0 else 0.0
    percentage = min(100.0, percentage)

    # Save to test_sessions table
    try:
        db.execute(
            """
            UPDATE test_sessions
            SET status = %s,
                end_time = CURRENT_TIMESTAMP,
                answers = %s,
                coding_submissions = %s,
                attempted = %s,
                correct = %s,
                wrong = %s,
                unanswered = %s,
                total_marks = %s,
                percentage = %s
            WHERE session_id = %s AND status = 'submitting';
            """,
            (
                final_status,
                req.answers or {},
                req.coding_submissions or {},
                total_attempted,
                total_correct,
                total_wrong,
                unanswered_count,
                round(score_total, 2),
                percentage,
                str(session["session_id"])
            )
        )
        if db.rowcount != 1:
            raise HTTPException(status_code=409, detail="Assessment submission was already processed.")
    except Exception as e:
        if isinstance(e, HTTPException):
            raise
        raise HTTPException(status_code=503, detail="Assessment submission could not be persisted.") from e

    # Save section_results
    try:
        for sec_name, sec_info in section_breakdown.items():
            if sec_info["questions"] > 0:
                sec_pct = round(sec_info["marks"] / (sec_info["max_marks"] or sec_info["questions"]) * 100.0, 2)
                db.execute(
                    """
                    INSERT INTO section_results (session_id, section_name, questions, attempted, correct, wrong, unanswered, marks, percentage)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s);
                    """,
                    (
                        str(session["session_id"]),
                        sec_name,
                        sec_info["questions"],
                        sec_info["attempted"],
                        sec_info["correct"],
                        sec_info["wrong"],
                        sec_info["questions"] - sec_info["attempted"],
                        round(sec_info["marks"], 2),
                        sec_pct
                    )
                )
    except Exception as e:
        raise HTTPException(status_code=503, detail="Assessment results could not be persisted.") from e

    # Save question_responses
    try:
        if response_rows:
            _db._safe_execute_values(
                db,
                """
                INSERT INTO question_responses (
                    response_id, session_id, section, question_id, question_text,
                    option_a, option_b, option_c, option_d,
                    selected_option, correct_option, is_correct, marks_awarded,
                    difficulty, topic, explanation
                )
                VALUES %s;
                """,
                response_rows
            )
    except Exception as e:
        raise HTTPException(status_code=503, detail="Assessment responses could not be persisted.") from e

    # ── Record in dedicated fixly_test_submissions table & file backup ──
    try:
        # 1. Fetch violations logged for this session
        v_rows = []
        db.execute(
            "SELECT type, details, created_at FROM violations WHERE attempt_id = %s ORDER BY created_at ASC;",
            (str(session["session_id"]),)
        )
        v_rows = db.fetchall() or []

        v_list = [
            {"type": v.get("type"), "details": v.get("details"), "time": str(v.get("created_at"))}
            for v in v_rows
        ] if v_rows else []
        v_count = len(v_list)

        result = {
            "status": "success",
            "assessment_status": final_status,
            "violation_count": v_count,
            "score": {
                "aptitude": round(section_breakdown.get("Aptitude", {}).get("marks", 0.0), 2),
                "verbal": round(section_breakdown.get("Verbal", {}).get("marks", 0.0), 2),
                "comp_fundamentals": round(section_breakdown.get("Computer_Fundamentals", {}).get("marks", 0.0), 2),
                "coding": round(section_breakdown.get("Coding", {}).get("marks", 0.0), 2),
                "total": round(score_total, 2),
                "percentage": percentage
            },
            "report": detailed_report
        }
        if str(session.get("test_id") or "").startswith("scheduled-"):
            from modules.assessment import weekly_tests

            if weekly_tests.is_weekly_test(session.get("test_id")):
                result["weekly"] = weekly_tests.result_summary(detailed_report, section_breakdown)
            result["report"] = []
            result["scheduled_assessment"] = True
            result["score"]["max_marks"] = round(max_marks, 2)
            result["score"]["attempted"] = total_attempted
            result["score"]["question_count"] = total_q_count
            db.execute(
                "INSERT INTO trainer_test_results (session_id, result_data) VALUES (%s,%s)",
                (str(session["session_id"]), json.dumps(result)),
            )
            db.commit()
            return result

        # 2. Extract clean question answers breakdown
        each_question_answer = [
            {
                "question_id": r.get("id"),
                "category": r.get("category"),
                "topic": r.get("topic"),
                "difficulty": r.get("difficulty"),
                "question_type": r.get("question_type"),
                "question": r.get("question"),
                "options": r.get("options"),
                "student_answer": r.get("user_answer") or "(unattempted)",
                "correct_option": r.get("correct_option"),
                "is_correct": bool(r.get("is_correct")),
                "marks_awarded": float(r.get("marks_awarded", 0.0)),
                "explanation": r.get("explanation", ""),
                **({"coding_meta": r["coding_details"]} if (r.get("coding_details") or {}).get("user_code") else {})
            }
            for r in detailed_report
        ]

        # 3. Determine candidate track / role
        student_roll = session.get("student_roll_number") or ""
        roster_match = next((s for s in _candidates._get_roster() if s.get("roll_number", "").upper() == student_roll.upper()), None)
        candidate_role = roster_match.get("role") if roster_match else (session.get("role") or "Mobile App Developer Intern")

        sub_record = {
            "session_id": str(session["session_id"]),
            "student_name": session.get("student_name") or "Candidate",
            "roll_number": student_roll,
            "role": candidate_role,
            "branch": session.get("branch") or "CSE",
            "total_marks": round(score_total, 2),
            "max_marks": max_marks,
            "percentage": percentage,
            "total_questions": total_q_count,
            "attempted": total_attempted,
            "correct_count": total_correct,
            "wrong_count": total_wrong,
            "unanswered_count": unanswered_count,
            "question_answers": _db._make_json_serializable(each_question_answer),
            "violations_count": v_count,
            "violations_log": _db._make_json_serializable(v_list),
            "status": final_status,
            "submitted_at": datetime.now(timezone.utc).isoformat()
        }

        db.execute(
            """
            INSERT INTO fixly_test_submissions (
                session_id, student_name, roll_number, role, branch,
                total_marks, max_marks, percentage, total_questions, attempted,
                correct_count, wrong_count, unanswered_count,
                question_answers, violations_count, violations_log, status, response_payload
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
            """,
            (
                sub_record["session_id"],
                sub_record["student_name"],
                sub_record["roll_number"],
                sub_record["role"],
                sub_record["branch"],
                sub_record["total_marks"],
                sub_record["max_marks"],
                sub_record["percentage"],
                sub_record["total_questions"],
                sub_record["attempted"],
                sub_record["correct_count"],
                sub_record["wrong_count"],
                sub_record["unanswered_count"],
                sub_record["question_answers"],
                sub_record["violations_count"],
                sub_record["violations_log"],
                sub_record["status"],
                result,
            )
        )

        # Persist the session status, per-question rows, section totals, outbox
        # records, and submission record in a single ACID commit before reconciling.
        from modules.college_sync import enqueue_post_submit_events, reconcile_pending_outbox

        coding_analytics_items = []
        if coding_grades and final_status != "disqualified":
            for question_id, grade in coding_grades.items():
                question = report_questions[question_id]
                passed, total = grade["passed_cases"], grade["total_cases"]
                title = (question.get("question") or question_id).partition("\n")[0].removeprefix("### ")
                coding_analytics_items.append({
                    "user_id": session["student_roll_number"],
                    "problem_id": question_id,
                    "title": title[:300],
                    "language": grade["language"],
                    "code": grade["code"],
                    "verdict": "accepted" if passed == total else "wrong answer",
                    "passed": passed,
                    "total": total,
                    "assessment_graded": True,
                })
        # Durability contract: assessment rows and their outbox events commit
        # atomically. Never swallow an outbox failure here - let it propagate so
        # the transaction owner rolls the whole submission back and the caller
        # receives a retryable 503 instead of a false success.
        enqueue_post_submit_events(
            session_id=str(session["session_id"]),
            sub_record=sub_record,
            coding_analytics_items=coding_analytics_items or None,
            db=db,
        )
        db.commit()
    except HTTPException:
        # Preserve deliberate, pre-commit HTTP errors (for example duplicate
        # submission 409s) instead of mislabelling them as persistence failures.
        raise
    except Exception as e:
        raise HTTPException(status_code=503, detail="Assessment result record could not be persisted.") from e

    # The transaction is committed above. Scheduling post-commit work is
    # best-effort and must never turn a persisted submission into a 503 (which
    # would invite a retry and misrepresent what actually happened).
    try:
        background_tasks.add_task(reconcile_pending_outbox, session_id=str(session["session_id"]), limit=10)
        if getattr(settings, "ENABLE_REQUEST_FILE_BACKUPS", False):
            background_tasks.add_task(_results._save_submission_file_backup, sub_record)
    except Exception as schedule_err:
        logger.warning("Post-submit scheduling warning (%s)", type(schedule_err).__name__)
    return result


@router.post("/feedback")
def feedback_route(req: _schemas.CandidateFeedbackRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return submit_candidate_feedback(req, current_user, db)


def submit_candidate_feedback(req: _schemas.CandidateFeedbackRequest, current_user: User, db):
    candidate_roll = (req.roll_number or "").strip()
    if req.attempt_id:
        db.execute(
            "SELECT session_id, student_roll_number FROM test_sessions WHERE session_id::text = %s",
            (req.attempt_id,),
        )
        feedback_session = db.fetchone()
        if not feedback_session:
            raise HTTPException(status_code=404, detail="Assessment session not found")
        _candidates._assert_session_owner(current_user, feedback_session)
        candidate_roll = str(feedback_session.get("student_roll_number") or "")
    if not candidate_roll:
        raise HTTPException(status_code=400, detail="An owned assessment session is required")
    _candidates._assert_candidate_identity(current_user, candidate_roll)
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    tags = [str(tag)[:50] for tag in (req.tags or [])][:20]
    db.execute(
        "INSERT INTO candidate_feedback (feedback_id, attempt_id, roll_number, rating, tags, comments) VALUES (%s, %s, %s, %s, %s, %s)",
        (str(uuid.uuid4()), req.attempt_id, candidate_roll.strip().upper(), req.rating, json.dumps(tags), req.comments),
    )
    db.commit()
    return {"status": "success", "message": "Feedback submitted successfully."}
