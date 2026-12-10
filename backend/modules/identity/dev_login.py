"""Development-only test sign-in for the end-to-end tests (e2e/).

Signing in normally needs a Google ID token, which an automated browser cannot get.
This route issues a normal student session for a synthetic roll number instead.

It answers 404 unless ALL of these hold at the time of the request:
- ENV is exactly "development" in the process environment (an unset ENV does not count),
- ENABLE_DEV_TEST_LOGIN is "1" or "true",
- DATABASE_URL is empty, so the session lives in the local development store and can
  never touch a real database.
With ENV=production it cannot be turned on. Only roll numbers that start with "E2E"
are accepted, so a test session can never take over a real student's record.
"""
from __future__ import annotations

import logging
import os
import re

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from modules.identity.auth import create_access_token
from modules.identity.router import _set_session_cookies
from modules.identity.sessions import ACCESS_TOKEN_TTL_MINUTES, create_session
from modules.identity.store import resolve_student_principal

logger = logging.getLogger("learniverse.auth")

dev_login_router = APIRouter(prefix="/api/auth", tags=["Authentication (development only)"])

DEV_ISSUER = "learniverse-dev-test-login"
SYNTHETIC_ROLL = re.compile(r"E2E[A-Z0-9]{5,9}")


class DevLoginRequest(BaseModel):
    roll_number: str
    name: str = "E2E Test Student"


def dev_test_login_enabled() -> bool:
    env = os.environ.get("ENV", "").strip().lower()
    flag = os.environ.get("ENABLE_DEV_TEST_LOGIN", "").strip().lower() in {"1", "true"}
    database_url = os.environ.get("DATABASE_URL", "").strip()
    return env == "development" and flag and not database_url


@dev_login_router.post("/dev-login", include_in_schema=False)
def dev_login_endpoint(request: Request, response: Response, payload: DevLoginRequest):
    if not dev_test_login_enabled():
        raise HTTPException(status_code=404, detail="Not Found")
    roll = payload.roll_number.strip().upper()
    if not SYNTHETIC_ROLL.fullmatch(roll):
        raise HTTPException(status_code=422, detail="Test sign-in accepts only synthetic E2E roll numbers.")
    name = payload.name.strip()[:100] or "E2E Test Student"
    email = f"{roll.lower()}@e2e.invalid"
    principal = resolve_student_principal(DEV_ISSUER, roll, roster_roll=roll, email=email)
    branch = "CSE"
    bundle = create_session(
        user_id=principal.id, role="student", student_record_key=principal.record_key,
        email=email, name=name, branch=branch,
    )
    token = create_access_token(
        user_id=principal.id, email=email, role="student", expires_minutes=ACCESS_TOKEN_TTL_MINUTES,
        session_id=bundle.session_id, student_record_key=principal.record_key,
        roll_number=principal.record_key, name=name, branch=branch,
    )
    _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)
    logger.warning("Development test sign-in used")
    student = {
        "roll_number": principal.record_key, "rollNumber": principal.record_key, "name": name, "email": email,
        "branch": branch, "currentStudyYear": "Undergraduate", "collegeName": "E2E", "is_admin": False,
        "principal_id": principal.id,
    }
    return {
        "token": token,
        "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60,
        "session_id": bundle.session_id,
        "csrf_token": bundle.csrf_token,
        "student": student,
        "user": {"id": principal.id, "roll_number": principal.record_key, "email": email, "name": name,
                 "role": "student", "branch": branch},
    }
