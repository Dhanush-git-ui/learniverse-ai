"""Attempt limit and administrator-granted retakes."""
import logging
import os
import uuid
from fastapi import Depends, HTTPException
from modules.identity import User, require_admin
from modules.assessment import multi_tenant_service

from modules.assessment import db as _db
from modules.assessment import rules as _rules
from modules.assessment import schemas as _schemas
from modules.assessment.router import router

logger = logging.getLogger("learniverse.assessment")



def _lock_attempt_identity(db, test_id: str, roll: str):
    _db._lock_sqlite_writes(db)
    if isinstance(db, _db.PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"{test_id}:{roll}",))


def _latest_finished_attempt(db, roll: str, test_id: str):
    placeholders = ", ".join(["%s"] * len(_rules.FINAL_ASSESSMENT_STATUSES))
    db.execute(
        f"SELECT * FROM test_sessions WHERE test_id=%s AND UPPER(TRIM(student_roll_number))=%s "
        f"AND status IN ({placeholders}) ORDER BY start_time DESC, session_id DESC LIMIT 1",
        (test_id, roll, *_rules.FINAL_ASSESSMENT_STATUSES),
    )
    return db.fetchone()


def _open_retake_grant(db, test_id: str, roll: str):
    lock = " FOR UPDATE" if isinstance(db, _db.PostgresCursorAdapter) else ""
    db.execute(
        "SELECT grant_id FROM assessment_retake_grants WHERE test_id=%s AND roll_number=%s AND used_at IS NULL "
        "ORDER BY granted_at LIMIT 1" + lock,
        (test_id, roll),
    )
    row = db.fetchone()
    return row["grant_id"] if row else None


@router.post("/admin/tests/{test_id}/retake-grants")
def grant_retake(test_id: str, req: _schemas.RetakeGrantRequest, admin: User = Depends(require_admin), db=Depends(_db.get_db_cursor)):
    """Allow one more attempt for a student who has finished a test (audited)."""
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    roll = req.roll_number.strip().upper()
    if test_id.startswith("scheduled-"):
        # The results sheet shows the registered roll, while attempts use its signed record key.
        db.execute("SELECT record_key FROM test_registrations WHERE test_id=%s AND roll_number=%s", (test_id, roll))
        if person := db.fetchone():
            roll = person["record_key"]
    _lock_attempt_identity(db, test_id, roll)
    if _latest_finished_attempt(db, roll, test_id) is None:
        raise HTTPException(409, "This student has no finished attempt on this test.")
    if _open_retake_grant(db, test_id, roll):
        raise HTTPException(409, "This student already has an unused retake.")
    grant_id = str(uuid.uuid4())
    db.execute(
        "INSERT INTO assessment_retake_grants (grant_id, test_id, roll_number, granted_by, reason) VALUES (%s, %s, %s, %s, %s)",
        (grant_id, test_id, roll, admin.id, req.reason.strip()),
    )
    db.commit()
    logger.info("Retake granted on %s by admin %s (grant %s)", test_id, admin.id, grant_id)
    return {"status": "success", "grant_id": grant_id}

@router.post("/admin/tests/{test_id}/candidate-reset")
def reset_candidate_attempt(test_id: str, req: _schemas.ResetCandidateRequest, _admin=Depends(require_admin), db=Depends(_db.get_db_cursor)):
    """Clear the selected active monitoring record after a disconnection."""
    return multi_tenant_service.reset_candidate_session(db, test_id, req.roll_number, req.session_id)
