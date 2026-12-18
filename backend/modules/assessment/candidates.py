"""Candidate identity: roster lookups, ownership checks and the heartbeat endpoint."""
import logging
import os
import json
import re
from contextlib import contextmanager
from datetime import datetime, timezone
from fastapi import Depends, HTTPException, Query
from modules.identity import User, get_current_user
from modules.assessment import multi_tenant_service

from modules.assessment import attempts as _attempts
from modules.assessment import db as _db
from modules.assessment import rules as _rules
from modules.assessment import schemas as _schemas
from modules.assessment.router import router

logger = logging.getLogger("learniverse.assessment")



def _normalized_candidate_identity(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").strip().upper())


def _assert_candidate_identity(user: User, candidate_identity: str) -> None:
    """Bind candidate operations to the record key authorized for the signed principal."""
    if user.role == "admin":
        return
    if candidate_identity.strip().upper() != user.record_key.strip().upper():
        raise HTTPException(status_code=403, detail="Cannot access another candidate's assessment")


def _assert_session_owner(user: User, session: dict) -> None:
    _assert_candidate_identity(user, str(session.get("student_roll_number") or ""))


def _authorized_lookup_identifier(user: User, identifier: str) -> str:
    identifier = identifier.strip()
    if user.role == "admin":
        return identifier
    if not user.email or identifier.casefold() != user.email.strip().casefold():
        _assert_candidate_identity(user, identifier)
    return user.record_key

ROSTER_PATH = os.environ.get("STUDENT_ROSTER_PATH", "").strip() or os.path.join(
    os.path.dirname(__file__), "../../data/students_roster.json"
)

def _get_roster():
    roster_path = os.environ.get("STUDENT_ROSTER_PATH", "").strip() or ROSTER_PATH
    if os.path.exists(roster_path):
        with open(roster_path, "r", encoding="utf-8") as f:
            return json.load(f)
    return []

@router.get("/student-lookup")
def lookup_student(roll_number: str, current_user: User = Depends(get_current_user)):
    allowed = _authorized_lookup_identifier(current_user, roll_number)
    clean = allowed.strip().upper() if current_user.role == "student" else _normalized_candidate_identity(allowed)
    if not clean:
        return {"found": False}
        
    roster = _get_roster()
    if current_user.role == "student":
        student = next((s for s in roster if str(s.get("roll_number") or "").strip().upper() == clean), None)
    else:
        student = next((s for s in roster if _normalized_candidate_identity(s.get("roll_number", "")) == clean), None)
    if student:
        return {"found": True, "student": {key: student.get(key) for key in ("roll_number", "name", "branch", "role")}}

    if current_user.role != "admin":
        return {"found": False}

    # 2. Match with missing 'E' (e.g. 2451A6766 -> 24E51A6766)
    m_missing_e = re.match(r'^(\d{2})([0-9])([0-9A-Z]{5,8})$', clean)
    if m_missing_e:
        cand_with_e = f"{m_missing_e.group(1)}E{m_missing_e.group(2)}{m_missing_e.group(3)}"
        student = next((s for s in roster if re.sub(r'[^A-Z0-9]', '', s.get("roll_number", "").upper()) == cand_with_e), None)
        if student:
            return {"found": True, "student": {key: student.get(key) for key in ("roll_number", "name", "branch", "role")}}

    # 3. Match with extra 'E' (e.g. 24E51A... -> 2451A...)
    m_with_e = re.match(r'^(\d{2})E([0-9A-Z]{6,9})$', clean)
    if m_with_e:
        cand_without_e = f"{m_with_e.group(1)}{m_with_e.group(2)}"
        student = next((s for s in roster if re.sub(r'[^A-Z0-9]', '', s.get("roll_number", "").upper()) == cand_without_e), None)
        if student:
            return {"found": True, "student": {key: student.get(key) for key in ("roll_number", "name", "branch", "role")}}

    # 4. Typo in 2E55A0515 -> 25E55A0515
    if clean.startswith("2E55"):
        cand_fixed = "25" + clean[1:]
        student = next((s for s in roster if re.sub(r'[^A-Z0-9]', '', s.get("roll_number", "").upper()) == cand_fixed), None)
        if student:
            return {"found": True, "student": {key: student.get(key) for key in ("roll_number", "name", "branch", "role")}}

    # 5. Prefix or substring matching if at least 6 characters
    if len(clean) >= 6:
        student = next((s for s in roster if re.sub(r'[^A-Z0-9]', '', s.get("roll_number", "").upper()).startswith(clean) or clean in re.sub(r'[^A-Z0-9]', '', s.get("roll_number", "").upper())), None)
        if student:
            return {"found": True, "student": {key: student.get(key) for key in ("roll_number", "name", "branch", "role")}}

    return {"found": False}

@router.get("/lookup-candidate")
def lookup_candidate_route(identifier: str = Query(...), current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return lookup_candidate(identifier, current_user, db)


def lookup_candidate(identifier: str, current_user: User, db):
    """Validates candidate eligibility by Roll Number or Email, checking timing and test status."""
    return multi_tenant_service.lookup_candidate_assessment(
        db,
        _authorized_lookup_identifier(current_user, identifier),
        exact_roll=current_user.role != "admin",
    )

@router.post("/heartbeat")
def candidate_heartbeat_route(req: _schemas.HeartbeatRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(_db.get_db_cursor)() as db:
        return candidate_heartbeat(req, current_user, db)


def candidate_heartbeat(req: _schemas.HeartbeatRequest, current_user: User, db):
    """Live heartbeat from candidate browser during assessment."""
    _assert_candidate_identity(current_user, req.roll_number)
    test_id = req.test_id or "default"
    _db._lock_sqlite_writes(db)
    session_id = req.session_id or ""
    if not session_id:
        raise HTTPException(404, "Assessment attempt not found.")
    session = _attempts._find_assessment_session(db, attempt_id=session_id, fields=_attempts.HEARTBEAT_FIELDS)
    if not session or session["student_roll_number"] != req.roll_number.strip().upper():
        raise HTTPException(404, "Assessment attempt not found.")
    _assert_session_owner(current_user, session)
    _attempts._check_proctor_token(session, req.proctor_token)
    if session["status"] != "started" or datetime.now(timezone.utc) >= _attempts._attempt_deadline(session):
        return {"status": "closed"}
    # The default runner also serves older drive rosters whose monitor uses a separate ID.
    if session["test_id"] != _rules.PLACEMENT_TEST_ID:
        test_id = session["test_id"]
    elif test_id.startswith("scheduled-"):
        raise HTTPException(404, "Assessment attempt not found.")
    return multi_tenant_service.heartbeat_candidate_session(
        db, test_id, req.roll_number, session["student_name"], session_id, req.current_question,
        len(_rules.counted_events(session.get("suspicious_events"))),
    )
