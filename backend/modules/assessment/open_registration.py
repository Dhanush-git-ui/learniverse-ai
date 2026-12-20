"""Link/QR registration for candidates who have no college account here.

A registered candidate gets a random record key and a session that can only take
the assessment, so a typed roll number never opens anyone else's records.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
import re
import uuid

from fastapi import APIRouter, HTTPException, Request, Response
from jose import JWTError, jwt
from pydantic import BaseModel, Field, field_validator

from config import settings
from rate_limiter import _extract_client_ip, limiter

GUEST_KEY = re.compile(r"GU[0-9A-F]{32}")
MAX_REGISTRATIONS_PER_TEST = 1500
_ASSESSMENT_ACTIONS = ("published-tests", "start", "resume", "log-violation", "autosave", "run-code", "finish-section",
                       "grade-code", "submit", "heartbeat", "feedback")
GUEST_PATHS = frozenset(
    [f"/api/assessment/{action}" for action in _ASSESSMENT_ACTIONS] + ["/api/auth/refresh", "/api/auth/logout"]
)

router = APIRouter(prefix="/api/join", tags=["open registration"])


def guest_request_blocked(path: str, authorization: str | None) -> bool:
    """True when a link-registered candidate calls anything outside the assessment."""
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or path.rstrip("/") in GUEST_PATHS or path.startswith("/api/join/"):
        return False
    secret = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
    try:
        # Only the signature matters here; each route still checks expiry and revocation.
        claims = jwt.decode(token.strip(), secret, algorithms=["HS256"],
                            options={"verify_aud": False, "verify_exp": False})
    except JWTError:
        return False
    return bool(GUEST_KEY.fullmatch(str(claims.get("student_record_key") or "")))


class Registration(BaseModel):
    name: str = Field(max_length=80)
    email: str = Field(max_length=120)
    roll_number: str = Field(max_length=40)
    branch: str = Field(max_length=50)
    section: str = Field(max_length=20)
    year: str = Field(max_length=20)

    @field_validator("name", "branch", "section", "year")
    @classmethod
    def _text(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value or not value.isprintable():
            raise ValueError("Fill in every field.")
        if value.startswith(("=", "+", "-", "@")):
            # Spreadsheet programs would read this as a formula in the result files.
            raise ValueError("Start each field with a letter or number.")
        return value

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9][^@\s,;<>\"]*@[^@\s,;<>\"]+\.[a-z]{2,}", value):
            raise ValueError("Enter a valid email address.")
        return value

    @field_validator("roll_number")
    @classmethod
    def _roll(cls, value: str) -> str:
        value = "".join(value.split()).upper()
        if not re.fullmatch(r"[A-Z0-9][A-Z0-9./_-]{1,29}", value):
            raise ValueError("Enter a valid roll number.")
        return value


def registration_for(db, test_id: str, record_key: str) -> dict | None:
    db.execute("SELECT * FROM test_registrations WHERE test_id=%s AND record_key=%s", (test_id, record_key))
    return db.fetchone()


def _open_test(db, test_id: str) -> tuple[dict, str]:
    from modules.assessment import scheduled_tests

    db.execute("""
        SELECT t.title, t.status, t.total_time, t.test_data, s.starts_at, s.ends_at, s.question_count, s.questions
        FROM trainer_tests t JOIN trainer_test_schedules s ON s.test_id=t.test_id WHERE t.test_id=%s
    """, (test_id,))
    test = db.fetchone()
    data = test["test_data"] if test else None
    data = json.loads(data) if isinstance(data, str) else (data or {})
    if not test or not data.get("openRegistration") or test["status"] not in {"Published", "In Progress"}:
        raise HTTPException(404, "This registration link is not valid. Ask the invigilator for the correct link.")
    return test, scheduled_tests.schedule_status(test["starts_at"], test["ends_at"], datetime.now(timezone.utc))


@contextmanager
def _database():
    from modules.assessment import db as assessment_db
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    with contextmanager(assessment_db.get_db_cursor)() as db:
        ensure_question_bank_schema(db)
        yield db


@router.get("/{test_id}")
@limiter.limit("2000/minute", key_func=_extract_client_ip)
def join_details(request: Request, test_id: str):
    from modules.assessment import scheduled_tests

    with _database() as db:
        test, status = _open_test(db, test_id)
    return {"title": test["title"], "status": status, "duration_minutes": test["total_time"],
            "question_count": test["question_count"],
            **scheduled_tests.exam_rules(test["questions"]),
            "starts_at": scheduled_tests.as_utc(test["starts_at"]).isoformat(),
            "ends_at": scheduled_tests.as_utc(test["ends_at"]).isoformat(),
            "server_time": datetime.now(timezone.utc).isoformat()}


def lock_registration_email(db, test_id: str, email: str) -> None:
    from modules.assessment import db as assessment_db

    assessment_db._lock_sqlite_writes(db)
    if isinstance(db, assessment_db.PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"join-email:{test_id}:{email}",))


def _save_registration(db, test_id: str, form: Registration) -> tuple[str, str]:
    """Create or reuse the candidate bound to this roll number and email."""
    from modules.assessment import db as assessment_db, retake

    lock_registration_email(db, test_id, form.email)
    if isinstance(db, assessment_db.PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"join:{test_id}:{form.roll_number}",))
    db.execute("SELECT * FROM test_registrations WHERE test_id=%s AND roll_number=%s", (test_id, form.roll_number))
    person = db.fetchone()
    if person:
        if person["email"].strip().lower() != form.email:
            raise HTTPException(409, "This roll number is registered with a different email. "
                                     "Use the same email or ask the invigilator.")
        retake._lock_attempt_identity(db, test_id, person["record_key"])
        finished = retake._latest_finished_attempt(db, person["record_key"], test_id)
        if finished and not retake._open_retake_grant(db, test_id, person["record_key"]):
            db.execute("SELECT 1 FROM test_sessions WHERE test_id=%s AND student_roll_number=%s AND status='started'",
                       (test_id, person["record_key"]))
            if not db.fetchone():
                raise HTTPException(409, "This roll number has already submitted the test.")
    else:
        db.execute("SELECT 1 FROM test_registrations WHERE test_id=%s AND LOWER(TRIM(email))=%s LIMIT 1",
                   (test_id, form.email))
        if db.fetchone():
            raise HTTPException(409, "This email is already registered for this test. Use the original roll number.")
        db.execute("SELECT COUNT(*) AS count FROM test_registrations WHERE test_id=%s", (test_id,))
        if db.fetchone()["count"] >= MAX_REGISTRATIONS_PER_TEST:
            raise HTTPException(409, "Registration for this test is full. Ask the invigilator.")

    principal = person["principal_id"] if person else str(uuid.uuid4())
    key = person["record_key"] if person else f"GU{uuid.uuid4().hex.upper()}"
    db.execute("""
        INSERT INTO test_registrations
            (test_id, roll_number, record_key, principal_id, full_name, email, department, section, academic_year)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (test_id, roll_number) DO UPDATE SET full_name=EXCLUDED.full_name,
            department=EXCLUDED.department, section=EXCLUDED.section, academic_year=EXCLUDED.academic_year
    """, (test_id, form.roll_number, key, principal, form.name, form.email, form.branch, form.section, form.year))
    db.execute("""
        INSERT INTO trainer_test_assignments (test_id, roll_number, academic_year, department, section)
        VALUES (%s,%s,%s,%s,%s)
        ON CONFLICT (test_id, roll_number) DO UPDATE SET academic_year=EXCLUDED.academic_year,
            department=EXCLUDED.department, section=EXCLUDED.section
    """, (test_id, key, form.year, form.branch, form.section))
    db.commit()
    return principal, key


@router.post("/{test_id}")
@limiter.limit("900/minute", key_func=_extract_client_ip)  # A whole hall shares one address.
def register(request: Request, response: Response, test_id: str, form: Registration):
    from modules.identity import create_access_token
    from modules.identity import set_session_cookies as _set_session_cookies
    from modules.identity import ACCESS_TOKEN_TTL_MINUTES, create_session
    from modules.assessment import college_tests

    with _database() as db:
        test, status = _open_test(db, test_id)
        if status != "Live":
            raise HTTPException(409, "The test has not started yet." if status == "Upcoming"
                                else "This test has closed.")
        if not college_tests.allowed_to_join(test["test_data"], form.roll_number):
            raise HTTPException(403, f"Roll number {form.roll_number} is not on the attendance list for this test. "
                                     "Check it, or ask the invigilator to add you.")
        principal, key = _save_registration(db, test_id, form)

    bundle = create_session(user_id=principal, role="student", student_record_key=key,
                            email=form.email, name=form.name, branch=form.branch)
    token = create_access_token(user_id=principal, email=form.email, role="student",
                                expires_minutes=ACCESS_TOKEN_TTL_MINUTES, session_id=bundle.session_id,
                                student_record_key=key, roll_number=key, name=form.name, branch=form.branch)
    _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)
    student = {"roll_number": key, "rollNumber": key, "display_roll": form.roll_number, "name": form.name,
               "email": form.email, "branch": form.branch, "section": form.section,
               "currentStudyYear": form.year, "is_admin": False, "guest_test_id": test_id}
    return {"token": token, "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60, "session_id": bundle.session_id,
            "csrf_token": bundle.csrf_token, "student": student,
            "user": {"id": principal, "roll_number": key, "email": form.email, "name": form.name,
                     "role": "student", "branch": form.branch}}
