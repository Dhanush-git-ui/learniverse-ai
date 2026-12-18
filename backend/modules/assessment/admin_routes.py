"""Administrator endpoints: submissions, analytics, exports, monitoring, tests and governance."""
import logging
import os
import csv
import io
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from fastapi import Depends, HTTPException, Response, BackgroundTasks
from fastapi.responses import FileResponse
from typing import Optional
from modules.identity import User, get_current_user, require_admin
from modules.assessment import multi_tenant_service

from modules.assessment import candidates as _candidates
from modules.assessment import db as _db
from modules.assessment import results as _results
from modules.assessment import schemas as _schemas
from modules.assessment.router import router

logger = logging.getLogger("learniverse.assessment")



@router.post("/reset")
def reset_attempts(_admin: User = Depends(require_admin)):
    raise HTTPException(status_code=410, detail="Select the active candidate session in the assessment monitor.")


@router.get("/fixly/submissions")
def get_fixly_submissions(role: Optional[str] = None, roll_number: Optional[str] = None, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    query = """
        SELECT id, session_id, student_name, roll_number, role, branch,
               total_marks, max_marks, percentage, total_questions, attempted,
               correct_count, wrong_count, unanswered_count,
               question_answers, violations_count, violations_log, status, submitted_at
        FROM fixly_test_submissions
        WHERE 1=1
    """
    params = []
    if role:
        query += " AND role ILIKE %s"
        params.append(f"%{role}%")
    if roll_number:
        query += " AND roll_number ILIKE %s"
        params.append(f"%{roll_number}%")
    query += " ORDER BY submitted_at DESC;"
    
    db.execute(query, tuple(params) if params else None)
    rows = db.fetchall() or []
    return {"status": "success", "count": len(rows), "submissions": rows}


@router.get("/fixly/submissions/{submission_id}")
def get_fixly_submission_detail(submission_id: str, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    db.execute(
        """
        SELECT * FROM fixly_test_submissions 
        WHERE id::text = %s OR session_id::text = %s 
        LIMIT 1;
        """,
        (submission_id, submission_id)
    )
    row = db.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Submission not found")
    return {"status": "success", "submission": row}


@router.post("/fixly/submit-direct")
def submit_fixly_direct(req: _schemas.DirectFixlySubmissionRequest, background_tasks: BackgroundTasks, admin: User = Depends(require_admin), db=Depends(_db.get_db_cursor)):
    # Writes an admin-supplied score with no graded attempt behind it (LV2-047), so it
    # is off unless an operator turns it on for a one-off import, and every use is logged.
    if os.environ.get("ENABLE_DIRECT_SCORE_IMPORT", "false").strip().lower() != "true":
        raise HTTPException(status_code=404, detail="Not Found")
    sess_id = req.session_id or str(uuid.uuid4())
    logger.warning("Direct score import by admin %s for session %s", admin.id, sess_id)
    total_q = req.total_questions or len(req.question_answers or []) or 20
    
    sub_record = {
        "session_id": sess_id,
        "student_name": req.student_name,
        "roll_number": req.roll_number.strip().upper(),
        "role": req.role or "Mobile App Developer Intern",
        "branch": req.branch or "CSE",
        "total_marks": round(req.total_marks, 2),
        "max_marks": round(req.max_marks or 20.0, 2),
        "percentage": round(req.percentage, 2),
        "total_questions": total_q,
        "attempted": req.attempted or 0,
        "correct_count": req.correct_count or 0,
        "wrong_count": req.wrong_count or 0,
        "unanswered_count": req.unanswered_count or 0,
        "question_answers": _db._make_json_serializable(req.question_answers or []),
        "violations_count": req.violations_count or 0,
        "violations_log": _db._make_json_serializable(req.violations_log or []),
        "status": req.status or "completed",
        "submitted_at": datetime.now(timezone.utc).isoformat()
    }
    
    # 1. Save to Database (PostgreSQL / SQLite)
    try:
        db.execute(
            """
            INSERT INTO fixly_test_submissions (
                session_id, student_name, roll_number, role, branch,
                total_marks, max_marks, percentage, total_questions, attempted,
                correct_count, wrong_count, unanswered_count,
                question_answers, violations_count, violations_log, status
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
            """,
            (
                sess_id,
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
                sub_record["status"]
            )
        )
        db.commit()
    except Exception as e:
        raise HTTPException(status_code=503, detail="Submission could not be persisted.") from e

    # 2. Save fail-proof disk backup
    _results._save_submission_file_backup(sub_record)

    # 3. Save to dedicated bulk_test_submissions table with date
    try:
        from modules.college_sync import save_to_bulk_test_table
        save_to_bulk_test_table(sub_record)
    except Exception as _bte:
        print(f"[BULK TEST TABLE WARNING] {_bte}")

    # 4. Non-blocking real-time sync to CDC HITAM
    try:
        from modules.college_sync import dispatch_to_cdc_hitam_sync
        background_tasks.add_task(dispatch_to_cdc_hitam_sync, sub_record)
    except Exception as _cdce:
        print(f"[CDC DISPATCH WARNING] {_cdce}")

    return {
        "status": "success", 
        "message": "Saved to fixly_test_submissions and persistent disk backup",
        "student_name": sub_record["student_name"],
        "roll_number": sub_record["roll_number"]
    }


@router.get("/fixly/export-excel")
def export_fixly_excel_endpoint(_admin=Depends(require_admin)):
    """Download the complete candidate test submissions directly as an Excel file (.xlsx)"""
    import sys
    backend_path = os.path.join(os.path.dirname(__file__), "..", "..")
    if backend_path not in sys.path:
        sys.path.insert(0, backend_path)
    from modules.assessment.export_results import export_to_excel
    out_path = export_to_excel()
    if not out_path or not os.path.exists(out_path):
        raise HTTPException(status_code=404, detail="No test submissions recorded yet.")
    
    return FileResponse(
        out_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=os.path.basename(out_path)
    )


# ------------------------------------------------------------
# ANALYTICS & ADMIN DASHBOARD ENDPOINTS
# ------------------------------------------------------------

@router.get("/analytics/{session_id}")
def session_analytics_route(session_id: str, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return get_session_analytics(session_id, current_user, db)


def get_session_analytics(session_id: str, current_user: User, db):
    """Fetch comprehensive post-assessment analytics."""
    db.execute(
        """
        SELECT session_id, test_id, student_roll_number, student_name, branch, year,
               start_time, end_time, status, total_questions, attempted, correct, wrong, unanswered,
               total_marks, percentage, suspicion_score, suspicious_events
        FROM test_sessions
        WHERE session_id::text = %s;
        """,
        (session_id,)
    )
    session = db.fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Session analytics not found")
    _candidates._assert_session_owner(current_user, session)
    if current_user.role != "admin" and str(session.get("test_id") or "").startswith("scheduled-"):
        raise HTTPException(status_code=403, detail="Results of this test are available to the placement team only.")

    db.execute(
        """
        SELECT section_name, questions, attempted, correct, wrong, unanswered, marks, percentage
        FROM section_results
        WHERE session_id::text = %s;
        """,
        (session_id,)
    )
    sections = db.fetchall()

    db.execute(
        """
        SELECT topic, is_correct, count(*) as count
        FROM question_responses
        WHERE session_id::text = %s
        GROUP BY topic, is_correct;
        """,
        (session_id,)
    )
    topic_stats = db.fetchall()

    strong_topics = list({t["topic"] for t in topic_stats if t.get("is_correct")})
    weak_topics = list({t["topic"] for t in topic_stats if not t.get("is_correct") and t.get("topic") not in strong_topics})

    return {
        "session": session,
        "sections": sections,
        "strong_topics": strong_topics[:5],
        "weak_topics": weak_topics[:5],
        "accuracy": round((session["correct"] / float(session["attempted"]) * 100.0) if session["attempted"] > 0 else 0.0, 2),
        "recommendation": "Focus review on: " + (", ".join(weak_topics[:3]) if weak_topics else "Advanced Problem Solving")
    }


@router.get("/admin/sessions")
def get_admin_sessions(
    search: Optional[str] = None,
    status: Optional[str] = None,
    branch: Optional[str] = None,
    _admin=Depends(require_admin),
    db=Depends(_db.get_db_cursor),
):
    """Admin search & filter interface across test sessions."""
    query = """
        SELECT session_id, student_roll_number, student_name, branch, year,
               start_time, end_time, status, total_marks, percentage, suspicion_score
        FROM test_sessions
        WHERE 1=1
    """
    params = []

    if search:
        query += " AND (student_roll_number ILIKE %s OR student_name ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%"])
    if status:
        query += " AND status = %s"
        params.append(status)
    if branch:
        query += " AND branch = %s"
        params.append(branch)

    query += " ORDER BY start_time DESC LIMIT 100;"
    db.execute(query, tuple(params))
    rows = db.fetchall()
    return {"sessions": rows}


@router.get("/admin/session/{session_id}")
def get_admin_session_detail(session_id: str, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    """Timeline audit replay & detailed response breakdown for proctors."""
    db.execute("SELECT * FROM test_sessions WHERE session_id::text = %s;", (session_id,))
    session = db.fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    db.execute("SELECT * FROM question_responses WHERE session_id::text = %s ORDER BY created_at ASC;", (session_id,))
    responses = db.fetchall()

    return {
        "session": session,
        "responses": responses,
        "suspicious_events": session.get("suspicious_events") or []
    }


@router.get("/admin/export")
def export_admin_sessions_csv(test_id: Optional[str] = None, _admin=Depends(require_admin),
                              db=Depends(_db.get_db_cursor)):
    """Export student assessment results to CSV, for one test when test_id is given."""
    if test_id and test_id.startswith("scheduled-"):
        from modules.assessment.scheduled_tests import result_sheet

        monitor = get_assessment_drive_monitor(db, test_id)
        names = {str(s.get("roll_number") or "").strip().upper(): s.get("name") for s in _candidates._get_roster()}
        output = io.StringIO()
        csv.writer(output).writerows(result_sheet(monitor, names))
        # The marker at the start lets Excel read names with non-English letters.
        return Response(content="\ufeff" + output.getvalue(), media_type="text/csv",
                        headers={"Content-Disposition": "attachment; filename=test_results.csv"})
    where = "WHERE test_id = %s" if test_id else ""
    db.execute(
        f"""
        WITH ranked AS (
            SELECT student_roll_number, student_name, branch, year, status,
                   total_marks, percentage, attempted, correct, wrong, suspicion_score, start_time,
                   ROW_NUMBER() OVER (
                       PARTITION BY test_id, UPPER(TRIM(student_roll_number))
                       ORDER BY CASE WHEN status IN ('completed', 'auto_submitted') THEN 2
                                     WHEN status = 'disqualified' THEN 1 ELSE 0 END DESC,
                                total_marks DESC NULLS LAST, start_time DESC, session_id DESC
                   ) AS result_rank
            FROM test_sessions
            {where}
        )
        SELECT * FROM ranked WHERE result_rank = 1 ORDER BY start_time DESC;
        """,
        (test_id,) if test_id else (),
    )
    rows = db.fetchall()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Roll Number", "Student Name", "Branch", "Year", "Status",
        "Total Marks", "Percentage", "Attempted", "Correct", "Wrong", "Suspicion Score", "Start Time"
    ])
    for r in rows:
        writer.writerow([
            r["student_roll_number"], r["student_name"], r["branch"], r["year"], r["status"],
            r["total_marks"], r["percentage"], r["attempted"], r["correct"], r["wrong"], r["suspicion_score"], r["start_time"]
        ])

    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=placement_assessment_results.csv"}
    )

@router.get("/catalog")
def get_assessment_catalog(_admin: User = Depends(require_admin)):
    """Fetch startup catalog with categorized ongoing, upcoming, and past test drives (admins only:
    it carries roster and completion counts)."""
    with contextmanager(_db.get_db_cursor)() as db:
        return multi_tenant_service.get_all_tests_catalog(db)

@router.get("/admin/tests/{test_id}/live")
def get_test_live_monitoring(test_id: str, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    """Full real-time command center: in-progress, completed, not started, live timer & violations."""
    return get_assessment_drive_monitor(db, test_id)


def get_assessment_drive_monitor(db, test_id: str):
    if test_id.startswith("scheduled-"):
        from modules.assessment.question_bank_admin import ensure_question_bank_schema
        from modules.assessment.scheduled_tests import get_scheduled_monitor

        ensure_question_bank_schema(db)
        multi_tenant_service.init_multi_tenant_tables(db)
        return get_scheduled_monitor(db, test_id)
    return multi_tenant_service.get_test_live_monitor(db, test_id)

@router.post("/admin/tests")
def create_test_assessment(payload: _schemas.CreateTestRequest, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    """Creates a new assessment test for a startup, with roster candidates and questions."""
    data = payload.model_dump() if hasattr(payload, "model_dump") else payload.dict()
    return multi_tenant_service.create_assessment_test(db, data)

@router.post("/admin/tests/{test_id}/bulk-assign")
def bulk_assign_candidates_endpoint(test_id: str, payload: _schemas.BulkAssignRequest, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    """Bulk enrolls candidates into a test roster by email or roll numbers."""
    return multi_tenant_service.bulk_assign_to_test(
        db, test_id, payload.emails_or_rolls, payload.branch or "CSE", payload.role or "Technology Intern"
    )


@router.get("/admin/governance/outbox")
def get_governance_outbox_status(_admin=Depends(require_admin)):
    """Return durable submission outbox backlog metrics (LEV-005)."""
    from modules.college_sync import get_outbox_summary

    return {"status": "ok", "outbox": get_outbox_summary()}


@router.post("/admin/governance/outbox/reconcile")
def trigger_outbox_reconciliation(_admin=Depends(require_admin)):
    """Manually reconcile due submission outbox events (LEV-005)."""
    from modules.college_sync import get_outbox_summary, reconcile_pending_outbox

    stats = reconcile_pending_outbox(limit=50)
    return {"status": "ok", "reconciled": stats, "outbox": get_outbox_summary()}
