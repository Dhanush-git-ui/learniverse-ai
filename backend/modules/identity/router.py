import os
import re
import logging
from datetime import datetime, timezone
from typing import Optional, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from modules.identity.auth import User, create_access_token, get_current_user, _decode_access_token
from config import settings
from modules.identity.store import resolve_student_principal
from rate_limiter import get_auth_rate_limit_key, limiter
from modules.identity.sessions import (
    ACCESS_TOKEN_TTL_MINUTES,
    REFRESH_TOKEN_TTL_HOURS,
    create_session,
    parse_refresh_cookie,
    revoke_session,
    revoke_user_sessions,
    rotate_refresh_session,
)
from google.oauth2 import id_token
from google.auth.transport import requests as google_requests

from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))
load_dotenv()

logger = logging.getLogger("learniverse.auth")

auth_router = APIRouter(prefix="/api/auth", tags=["Authentication"])

def _resolve_google_client_ids() -> list[str]:
    c_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    ids = [c_id] if c_id else []
    return [client_id for client_id in ids if client_id]


@auth_router.get("/google-config")
def get_google_client_config():
    """Expose the public Google Identity Services client ID to the login UI."""
    ids = _resolve_google_client_ids()
    return {"client_id": ids[0] if ids else ""}


GOOGLE_CLIENT_IDS = _resolve_google_client_ids()
GOOGLE_ISSUER = "https://accounts.google.com"


def _configured_admins(env_name: str) -> set[str]:
    """Return exact, normalized administrator identifiers from configuration."""
    return {
        value.strip().lower()
        for value in os.environ.get(env_name, "").split(",")
        if value.strip()
    }

def get_valid_admin_usernames() -> set[str]:
    """Return administrator identifiers that can use password sign-in."""
    configured = _configured_admins("ADMIN_EMAILS") | _configured_admins("ADMIN_USERNAMES")
    return configured - _configured_admins("ADMIN_GOOGLE_ONLY_EMAILS")


BRANCH_MAP: Dict[str, str] = {
    "02": "Electrical & Electronics Engineering (EEE)",
    "03": "Mechanical Engineering (MECH)",
    "04": "Electronics & Communication Engineering (ECE)",
    "05": "Computer Science & Engineering (CSE)",
    "66": "CSE - AI & Machine Learning (CSM)",
    "67": "CSE - Data Science (CSD)",
}

def parse_student_credentials(input_val: str) -> Dict[str, Any]:
    """Parses a roll number or @hitam.org email and returns student demographics."""
    if not input_val:
        return {}
    clean = input_val.strip().upper()
    if "@" in clean:
        user, domain = clean.split("@", 1)
        clean = user

    regex = r'^(2\d)(E5)([15])([AM])(02|03|04|05|66|67)([0-9A-Z]{2})$'
    match = re.match(regex, clean)
    if not match:
        return {"isValid": False}

    yr, _, adm, prog, br, seat = match.groups()
    joining_year = 2000 + int(yr)
    is_lateral = (adm == "5")
    graduation_year = joining_year + (3 if is_lateral else 4)
    current_year = datetime.now().year
    diff = current_year - joining_year + (1 if is_lateral else 0)
    year_names = ["1st Year", "2nd Year", "3rd Year", "4th Year"]
    current_study_year = year_names[min(3, max(0, diff))] if diff >= 0 else "1st Year"

    branch_name = (
        "International Twinning Programme (ITP - CSE)"
        if (prog == "M" and br == "05")
        else BRANCH_MAP.get(br, f"Branch {br}")
    )

    roll_number = f"{yr}E5{adm}{prog}{br}{seat}"
    return {
        "isValid": True,
        "rollNumber": roll_number,
        "roll_number": roll_number,
        "email": input_val.lower() if "@" in input_val else f"{roll_number.lower()}@hitam.org",
        "collegeName": "HITAM Hyderabad",
        "joiningYear": joining_year,
        "graduationYear": graduation_year,
        "currentStudyYear": current_study_year,
        "admissionType": "Lateral Entry" if is_lateral else "Regular",
        "programmeType": "B.Tech",
        "branchCode": br,
        "branchName": branch_name,
        "branch": branch_name,
        "seatNumber": seat
    }


def _verified_student_for_email(email: str) -> Optional[Dict[str, Any]]:
    """Resolve a verified Google identity to an exact, provisioned roster record."""
    normalized = (email or "").strip().casefold()
    if not normalized or "@" not in normalized:
        return None
    roster_path = os.environ.get("STUDENT_ROSTER_PATH", "").strip() or os.path.join(
        os.path.dirname(__file__), "..", "..", "data", "students_roster.json"
    )
    try:
        import json
        with open(roster_path, "r", encoding="utf-8") as roster_file:
            records = json.load(roster_file)
    except (OSError, ValueError, TypeError):
        logger.error("Student roster unavailable; refusing student authentication")
        raise HTTPException(
            status_code=503,
            detail="Student roster is temporarily unavailable. Please try again later.",
        )
    if not isinstance(records, list):
        logger.error("Student roster format invalid; refusing student authentication")
        raise HTTPException(
            status_code=503,
            detail="Student roster is temporarily unavailable. Please try again later.",
        )
    roster = [record for record in records if isinstance(record, dict)]
    matches = [record for record in roster if str(record.get("email") or "").strip().casefold() == normalized]
    if not matches:
        return None
    record = matches[0]
    roll = str(record.get("roll_number") or "").strip().upper()
    subject = str(record.get("google_subject") or "").strip()
    if (
        len(matches) != 1
        or not roll
        or sum(str(other.get("roll_number") or "").strip().upper() == roll for other in roster) != 1
        or (subject and sum(str(other.get("google_subject") or "").strip() == subject for other in roster) != 1)
    ):
        logger.warning("An ambiguous student roster binding requires review")
        raise HTTPException(409, "Student record ownership requires review by the college administrator.")
    return record

def verify_google_id_token(token_str: str) -> Dict[str, Any]:
    """Verify a Google ID token against an explicitly configured client ID."""
    active_ids = GOOGLE_CLIENT_IDS if GOOGLE_CLIENT_IDS else _resolve_google_client_ids()
    clean_token = (token_str or "").strip()
    for client_id in active_ids:
        try:
            idinfo = id_token.verify_oauth2_token(
                clean_token,
                google_requests.Request(),
                client_id,
                clock_skew_in_seconds=10
            )
            return idinfo
        except Exception:
            pass
    logger.warning("Google token verification failed for configured client IDs")
    raise HTTPException(status_code=401, detail="Invalid Google OAuth credential.")

def is_admin_email(email: str) -> bool:
    e = (email or "").strip().lower()
    return e in (_configured_admins("ADMIN_EMAILS") | _configured_admins("ADMIN_GOOGLE_ONLY_EMAILS"))


class GoogleLoginRequest(BaseModel):
    token: Optional[str] = None
    credential: Optional[str] = None
    email: Optional[str] = None

class ManualLoginRequest(BaseModel):
    identifier: str
    password: Optional[str] = None

class AdminLoginRequest(BaseModel):
    username: str
    password: str


import bcrypt
def verify_admin_password(password: str) -> bool:
    """Verify administrator password against explicitly configured bcrypt hashes."""
    return _verify_configured_password("ADMIN_PASSWORD_HASH", password)


def _verify_configured_password(env_name: str, password: str) -> bool:
    """Check a password against the comma-separated bcrypt hashes in one env var."""
    env_hash = os.environ.get(env_name)
    if env_hash == "":
        return False
    hashes_to_check = []
    if env_hash:
        hashes_to_check.extend([h.strip().strip('"').strip("'") for h in env_hash.split(",") if h.strip()])

    try:
        for clean_hash in hashes_to_check:
            try:
                if bcrypt.checkpw(password.encode("utf-8"), clean_hash.encode("utf-8")):
                    return True
            except Exception:
                continue
        return False
    except Exception as exc:
        logger.warning("[ADMIN AUTH] Configured password hash could not be verified: %s", exc)
        return False


REFRESH_COOKIE_NAME = "learniverse_refresh"
CSRF_COOKIE_NAME = "learniverse_csrf"


def _cookie_security_flags() -> tuple[bool, str]:
    env = (os.environ.get("ENV") or ("development" if settings.IS_DEV else "production")).strip().lower()
    is_secure = env != "development"
    samesite = os.environ.get("AUTH_COOKIE_SAMESITE", "none" if is_secure else "lax").strip().lower()
    if samesite not in {"lax", "strict", "none"}:
        samesite = "lax"
    if samesite == "none" and not is_secure:
        samesite = "lax"
    return is_secure, samesite


def _set_session_cookies(response: Response, *, refresh_token: str, csrf_token: str) -> None:
    is_secure, samesite = _cookie_security_flags()
    max_age = REFRESH_TOKEN_TTL_HOURS * 3600
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=max_age,
        httponly=True,
        secure=is_secure,
        samesite=samesite,
        path="/api/auth",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=max_age,
        httponly=False,
        secure=is_secure,
        samesite=samesite,
        path="/",
    )


def _clear_session_cookies(response: Response) -> None:
    is_secure, samesite = _cookie_security_flags()
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/auth", secure=is_secure, samesite=samesite)
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/", secure=is_secure, samesite=samesite)


def _assert_allowed_origin(request: Request) -> None:
    origin = request.headers.get("Origin")
    if origin and origin not in settings.ALLOWED_ORIGINS:
        raise HTTPException(status_code=403, detail="Origin not permitted for session renewal.")


@auth_router.post("/admin-login")
@limiter.limit("5/minute", key_func=get_auth_rate_limit_key)
def admin_login_endpoint(request: Request, response: Response, payload: AdminLoginRequest):
    """
    Dedicated Admin Login endpoint with bcrypt password verification.
    """
    username = payload.username.strip().lower()
    password = payload.password
    valid_usernames = get_valid_admin_usernames()

    if username not in valid_usernames or not verify_admin_password(password):
        raise HTTPException(
            status_code=401, 
            detail="Invalid admin credentials. Access denied."
        )

    bundle = create_session(
        user_id=username.lower(),
        role="admin",
        email=username.lower(),
        name="Super Administrator",
        branch="Placement cell administrator",
    )
    jwt_token = create_access_token(
        user_id=username.lower(),
        email=username.lower(),
        role="admin",
        expires_minutes=ACCESS_TOKEN_TTL_MINUTES,
        session_id=bundle.session_id,
    )
    _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)

    admin_profile = {
        "roll_number": "ADMIN",
        "rollNumber": "ADMIN",
        "name": "Super Administrator",
        "email": username.lower(),
        "branch": "Placement cell administrator",
        "currentStudyYear": "Super Administrator",
        "collegeName": "HITAM Placement Cell",
        "is_admin": True,
        "role": "admin"
    }

    return {
        "status": "success",
        "token": jwt_token,
        "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60,
        "session_id": bundle.session_id,
        "csrf_token": bundle.csrf_token,
        "student": admin_profile,
        "user": {
            "id": username.lower(),
            "email": username.lower(),
            "name": "Super Administrator",
            "role": "admin",
            "is_admin": True
        },
        "redirect_url": "/assessment?admin=true"
    }


@auth_router.post("/google-hitam-login")
@auth_router.post("/google-login")
@limiter.limit(settings.GOOGLE_LOGIN_RATE_LIMIT, key_func=get_auth_rate_limit_key)
def google_login_endpoint(request: Request, response: Response, payload: GoogleLoginRequest):
    """Universal Google OAuth login endpoint for both HITAM students and Admins."""
    raw_token = payload.token or payload.credential
    if not raw_token:
        raise HTTPException(status_code=400, detail="Missing Google credential/token.")

    idinfo = verify_google_id_token(raw_token)
    email = (idinfo.get("email") or "").strip().lower()
    if not email or idinfo.get("email_verified") is not True:
        raise HTTPException(status_code=401, detail="Google account email is not verified.")
    name = idinfo.get("name") or idinfo.get("given_name") or email.split("@")[0]

    # Admins must be on a configured Google allowlist. Students must either match the
    # provisioned roster or hold a verified @hitam.org Google account.
    is_admin = is_admin_email(email)
    role = "admin" if is_admin else "student"
    student_record = None
    demographics = parse_student_credentials(email)
    if is_admin:
        user_id = str(idinfo.get("sub") or "").strip()
        if not user_id:
            raise HTTPException(status_code=401, detail="Google identity has no subject.")
        roll_number = "ADMIN"
    else:
        subject = idinfo.get("sub")
        email_domain = email.partition("@")[2]
        hosted_domain = idinfo.get("hd")
        if (idinfo.get("iss") not in {GOOGLE_ISSUER, "accounts.google.com"}
                or not isinstance(subject, str) or not subject.strip() or len(subject) > 255
                or (hosted_domain is not None and str(hosted_domain).strip().lower() != email_domain)):
            raise HTTPException(401, "Invalid Google account identity.")
        subject = subject.strip()
        is_institutional = email_domain == "hitam.org"
        try:
            student_record = _verified_student_for_email(email)
        except HTTPException as roster_error:
            # Every verified @hitam.org account may sign in without a roster entry, so a missing
            # or unreadable roster file must not lock them out. Other domains still need the roster.
            if roster_error.status_code != 503 or not is_institutional:
                raise
            logger.error("Student roster unavailable; continuing for a verified @hitam.org account")
            student_record = None
        roster_roll = None
        if student_record:
            roster_roll = str(student_record.get("roll_number") or "").strip().upper()
            bound_subject = str(student_record.get("google_subject") or "").strip()
            if not re.fullmatch(r"[A-Z0-9]{8,12}", roster_roll):
                logger.warning("A student roster roll number is malformed")
                raise HTTPException(409, "Student record ownership requires review by the college administrator.")
            if bound_subject:
                if bound_subject != subject:
                    logger.warning("A student roster binding has changed")
                    raise HTTPException(409, "Student record ownership requires review by the college administrator.")
            elif not is_institutional:
                logger.warning("Non-institutional roster record requires administrator subject reconciliation")
                raise HTTPException(409, "Student record ownership requires review by the college administrator.")
        elif not is_institutional:
            raise HTTPException(status_code=403, detail="This verified Google account is not enrolled.")
        principal = resolve_student_principal(GOOGLE_ISSUER, subject, roster_roll=roster_roll, email=email)
        user_id = principal.id
        roll_number = principal.record_key

    display_name = (student_record.get("name") if student_record else None) or name
    branch = (student_record.get("branch") if student_record else None) or demographics.get("branch", "Computer Science & Engineering (CSE)")
    student_data = {
        "roll_number": roll_number,
        "rollNumber": roll_number,
        "name": display_name,
        "email": email,
        "branch": branch,
        "currentStudyYear": demographics.get("currentStudyYear", "Undergraduate"),
        "collegeName": demographics.get("collegeName", "HITAM Hyderabad"),
        "is_admin": is_admin
    }
    if role == "student":
        student_data["principal_id"] = user_id

    bundle = create_session(
        user_id=user_id,
        role=role,
        student_record_key=roll_number if role == "student" else None,
        email=email,
        name=display_name,
        branch=branch,
    )
    jwt_token = create_access_token(
        user_id=user_id,
        email=email,
        role=role,
        expires_minutes=ACCESS_TOKEN_TTL_MINUTES,
        session_id=bundle.session_id,
        student_record_key=roll_number if role == "student" else None,
        roll_number=roll_number,
        name=display_name,
        branch=branch
    )
    _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)

    try:
        from modules.analytics import upsert_user
        upsert_user(
            user_id=roll_number if role == "student" else user_id,
            roll_number=roll_number,
            name=display_name,
            email=email,
            role=role,
            branch=branch,
            college=student_data.get("collegeName", "HITAM Hyderabad")
        )
    except Exception as error:
        logger.debug("Account activity profile could not be updated (%s)", type(error).__name__)

    return {
        "token": jwt_token,
        "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60,
        "session_id": bundle.session_id,
        "csrf_token": bundle.csrf_token,
        "student": student_data,
        "user": {
            "id": user_id,
            "roll_number": roll_number,
            "email": email,
            "name": display_name,
            "role": role,
            "branch": branch
        }
    }


DEMO_STUDENT_ISSUER = "learniverse-demo-student"


def _demo_student_login(response: Response, username: str) -> Dict[str, Any]:
    """Sign in a configured demo student (DEMO_STUDENT_USERNAMES + DEMO_STUDENT_PASSWORD_HASH)."""
    principal = resolve_student_principal(DEMO_STUDENT_ISSUER, username, roster_roll=None, email=username)
    user_id, roll_number = principal.id, principal.record_key
    name = "Demo Student"
    branch = "Computer Science & Engineering (CSE)"
    bundle = create_session(
        user_id=user_id,
        role="student",
        student_record_key=roll_number,
        email=username,
        name=name,
        branch=branch,
    )
    jwt_token = create_access_token(
        user_id=user_id,
        email=username,
        role="student",
        expires_minutes=ACCESS_TOKEN_TTL_MINUTES,
        session_id=bundle.session_id,
        student_record_key=roll_number,
        roll_number=roll_number,
        name=name,
        branch=branch,
    )
    _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)
    try:
        from modules.analytics import upsert_user
        upsert_user(user_id=roll_number, roll_number=roll_number, name=name, email=username,
                    role="student", branch=branch, college="HITAM Hyderabad")
    except Exception as error:
        logger.debug("Account activity profile could not be updated (%s)", type(error).__name__)
    student_data = {
        "roll_number": roll_number,
        "rollNumber": roll_number,
        "name": name,
        "email": username,
        "branch": branch,
        "currentStudyYear": "3rd Year",
        "collegeName": "HITAM Hyderabad",
        "is_admin": False,
        "principal_id": user_id,
    }
    return {
        "token": jwt_token,
        "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60,
        "session_id": bundle.session_id,
        "csrf_token": bundle.csrf_token,
        "student": student_data,
        "user": {
            "id": user_id,
            "roll_number": roll_number,
            "email": username,
            "name": name,
            "role": "student",
            "branch": branch,
        },
    }


@auth_router.post("/hitam-login")
@limiter.limit("5/minute", key_func=get_auth_rate_limit_key)
def manual_hitam_login_endpoint(request: Request, response: Response, payload: ManualLoginRequest):
    """Manual Roll Number or Email login for HITAM students and admins."""
    identifier = payload.identifier.strip()
    if not identifier:
        raise HTTPException(status_code=400, detail="Identifier is required.")

    # Check if this is an admin attempting login via the general identifier field
    valid_admins = get_valid_admin_usernames()
    if identifier.lower() in valid_admins:
        if not payload.password or not verify_admin_password(payload.password):
            raise HTTPException(status_code=401, detail="Invalid admin credentials. Access denied.")

        bundle = create_session(
            user_id=identifier.lower(),
            role="admin",
            email=identifier.lower(),
            name="Super Administrator",
            branch="Placement cell administrator",
        )
        jwt_token = create_access_token(
            user_id=identifier.lower(),
            email=identifier.lower(),
            role="admin",
            expires_minutes=ACCESS_TOKEN_TTL_MINUTES,
            session_id=bundle.session_id,
        )
        _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)
        admin_profile = {
            "roll_number": "ADMIN",
            "rollNumber": "ADMIN",
            "name": "Super Administrator",
            "email": identifier.lower(),
            "branch": "Placement cell administrator",
            "currentStudyYear": "Super Administrator",
            "collegeName": "HITAM Placement Cell",
            "is_admin": True,
            "role": "admin"
        }
        return {
            "token": jwt_token,
            "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60,
            "session_id": bundle.session_id,
            "csrf_token": bundle.csrf_token,
            "student": admin_profile,
            "user": {
                "id": identifier.lower(),
                "email": identifier.lower(),
                "name": "Super Administrator",
                "role": "admin",
                "is_admin": True
            },
            "redirect_url": "/assessment?admin=true"
        }

    if identifier.lower() in _configured_admins("DEMO_STUDENT_USERNAMES"):
        if not payload.password or not _verify_configured_password("DEMO_STUDENT_PASSWORD_HASH", payload.password):
            raise HTTPException(status_code=401, detail="Invalid login credentials. Please verify your details.")
        return _demo_student_login(response, identifier.lower())

    # A supplied roll number/email is not proof of account ownership.
    raise HTTPException(status_code=401, detail="Student sign-in requires verified Google authentication.")


@auth_router.post("/refresh")
@limiter.limit("30/minute", key_func=get_auth_rate_limit_key)
def refresh_session_endpoint(request: Request, response: Response):
    """Rotate refresh cookie and issue a fresh short-lived access JWT."""
    _assert_allowed_origin(request)
    parsed = parse_refresh_cookie(request.cookies.get(REFRESH_COOKIE_NAME))
    if not parsed:
        expired = JSONResponse({"detail": "Refresh session cookie is missing."}, status_code=401)
        _clear_session_cookies(expired)
        return expired

    session_id, refresh_secret = parsed
    csrf_header = request.headers.get("X-CSRF-Token")
    try:
        bundle = rotate_refresh_session(
            session_id=session_id,
            refresh_secret=refresh_secret,
            csrf_token=csrf_header,
            require_csrf=True,
        )
    except HTTPException as exc:
        if exc.status_code != 401:
            raise
        expired = JSONResponse({"detail": exc.detail}, status_code=401, headers=exc.headers)
        _clear_session_cookies(expired)
        return expired

    token_kwargs: Dict[str, Any] = {
        "session_id": bundle.session_id,
        "expires_minutes": ACCESS_TOKEN_TTL_MINUTES,
        "student_record_key": bundle.student_record_key if bundle.role == "student" else None,
    }
    if bundle.role == "student":
        token_kwargs.update(
            roll_number=bundle.student_record_key or "",
            name=bundle.name,
            branch=bundle.branch,
        )
    jwt_token = create_access_token(
        user_id=bundle.user_id,
        email=bundle.email,
        role=bundle.role,
        **token_kwargs,
    )
    _set_session_cookies(response, refresh_token=bundle.refresh_token, csrf_token=bundle.csrf_token)
    return {
        "token": jwt_token,
        "expires_in": ACCESS_TOKEN_TTL_MINUTES * 60,
        "session_id": bundle.session_id,
        "csrf_token": bundle.csrf_token,
    }


@auth_router.post("/logout")
@limiter.limit("30/minute", key_func=get_auth_rate_limit_key)
def logout_endpoint(request: Request, response: Response):
    """Revoke active server session and clear refresh/CSRF cookies."""
    from jose import jwt as jose_jwt
    from modules.identity.auth import TOKEN_AUDIENCE, TOKEN_ISSUER
    from modules.identity.sessions import verify_refresh_csrf

    _assert_allowed_origin(request)
    session_id = None
    jti = None
    exp_dt = None
    authenticated = False

    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        raw_jwt = auth_header.split(" ", 1)[1].strip()
        active_key = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
        if active_key:
            try:
                payload = jose_jwt.decode(
                    raw_jwt,
                    active_key,
                    algorithms=["HS256"],
                    issuer=TOKEN_ISSUER,
                    audience=TOKEN_AUDIENCE,
                    options={"verify_exp": False},
                )
                session_id = payload.get("sid")
                jti = payload.get("jti")
                if isinstance(payload.get("exp"), (int, float)):
                    exp_dt = datetime.fromtimestamp(payload["exp"], tz=timezone.utc)
                authenticated = True
            except Exception:
                pass

    parsed_cookie = parse_refresh_cookie(request.cookies.get(REFRESH_COOKIE_NAME))
    csrf_header = request.headers.get("X-CSRF-Token")
    if parsed_cookie:
        cookie_sid, cookie_secret = parsed_cookie
        if authenticated:
            session_id = session_id or cookie_sid
        elif verify_refresh_csrf(cookie_sid, cookie_secret, csrf_header):
            session_id = cookie_sid
            authenticated = True
        else:
            raise HTTPException(403, "The session could not be verified for logout.")

    if authenticated and (session_id or jti):
        revoke_session(session_id=session_id, jti=jti, expires_at=exp_dt, reason="logout")

    _clear_session_cookies(response)
    return {"status": "logged_out"}


@auth_router.post("/revoke-all")
@limiter.limit("10/minute", key_func=get_auth_rate_limit_key)
def revoke_all_sessions_endpoint(request: Request, response: Response, current_user: User = Depends(get_current_user)):
    """Revoke all server-side sessions belonging to the authenticated account."""
    revoke_user_sessions(current_user.id, reason="revoke_all")
    _clear_session_cookies(response)
    return {"status": "revoked"}

