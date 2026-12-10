import os
import hmac
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4
from typing import Optional
from fastapi import Header, HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel
from jose import jwt, JWTError
from config import settings
from modules.identity.sessions import (
    ACCESS_TOKEN_TTL_MINUTES,
    is_jti_revoked,
    is_session_active,
)

security = HTTPBearer(auto_error=False)
TOKEN_ISSUER = "learniverse-ai"
TOKEN_AUDIENCE = "learniverse-api"
VALID_ROLES = {"student", "admin"}
STUDENT_IDENTITY_VERSION = 2


def _sessionless_tokens_allowed() -> bool:
    """Only the automated tests may use tokens that have no server session."""
    flag = os.environ.get("ALLOW_SESSIONLESS_TEST_TOKENS", "").strip().lower() in {"1", "true", "yes"}
    env = (os.environ.get("ENV") or getattr(settings, "ENV", "") or "").strip().lower()
    return flag and env == "development"


def _decode_access_token(token: str) -> dict:
    active_key = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
    if not active_key:
        raise HTTPException(status_code=503, detail="Authentication is not configured")
    payload = jwt.decode(
        token,
        active_key,
        algorithms=["HS256"],
        issuer=TOKEN_ISSUER,
        audience=TOKEN_AUDIENCE,
        options={"require_sub": True, "require_exp": True, "require_iat": True,
                 "require_iss": True, "require_aud": True, "require_jti": True},
    )
    required_claims = {"sub", "exp", "iat", "iss", "aud", "jti", "role"}
    if not required_claims.issubset(payload):
        raise JWTError("Required token claims are missing")
    if payload.get("role") not in VALID_ROLES or not isinstance(payload.get("sub"), str) or not payload["sub"].strip():
        raise JWTError("Invalid token identity or role")
    if payload["role"] == "student":
        key = payload.get("student_record_key")
        if payload.get("student_identity_version") != STUDENT_IDENTITY_VERSION or not isinstance(key, str) or not key.strip() or len(key) > 50:
            raise JWTError("Student session requires sign-in with a verified account")
        try:
            principal = UUID(payload["sub"])
        except ValueError as error:
            raise JWTError("Invalid student principal") from error
        if str(principal) != payload["sub"] or key == payload["sub"]:
            raise JWTError("Invalid student principal")
    if _sessionless_tokens_allowed() and not payload.get("sid"):
        # Automated tests only: tokens minted without a login session.
        if is_jti_revoked(payload.get("jti")):
            raise JWTError("Token has been revoked")
        return payload
    # Every token must belong to a live server session. Without this, anyone who
    # held the signing key could make a token that logout can never cancel.
    sid = payload.get("sid")
    if not isinstance(sid, str) or not sid.strip() or not is_session_active(sid, payload.get("jti")):
        raise JWTError("Session is invalid or revoked")
    return payload

class User(BaseModel):
    id: str
    email: Optional[str] = None
    role: str = "student"
    student_record_key: Optional[str] = None

    @property
    def record_key(self) -> str:
        return self.student_record_key or self.id

async def verify_api_key(
    x_api_key: Optional[str] = Header(default=None),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security)
):
    """Verify API key or Bearer JWT token with strict security check."""
    active_key = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
    if not active_key:
        raise HTTPException(status_code=503, detail="Authentication is not configured")

    if x_api_key and hmac.compare_digest(x_api_key, active_key):
        return "service"

    # Check Bearer JWT token as valid alternative for student/admin requests
    if credentials and credentials.credentials:
        try:
            payload = await run_in_threadpool(_decode_access_token, credentials.credentials)
            user_id = payload.get("sub")
            if user_id:
                return user_id
        except JWTError:
            pass

    # Reject invalid keys immediately. No more free passes.
    raise HTTPException(status_code=401, detail="Invalid or missing API Key")

def create_access_token(
    user_id: str,
    email: str = "",
    role: str = "student",
    expires_hours: Optional[int] = None,
    *,
    expires_minutes: Optional[int] = None,
    session_id: Optional[str] = None,
    student_record_key: str | None = None,
    **kwargs,
) -> str:
    """Create a signed JWT access token for students/admins."""
    active_key = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
    if not active_key:
        raise RuntimeError("API_SECRET_KEY must be explicitly configured before issuing tokens")
    if role == "student" and not student_record_key:
        raise ValueError("A verified student record key is required to issue a student session")
    now = datetime.now(timezone.utc)
    if expires_minutes is not None:
        ttl = timedelta(minutes=expires_minutes)
    elif expires_hours is not None:
        ttl = timedelta(hours=expires_hours)
    else:
        ttl = timedelta(minutes=ACCESS_TOKEN_TTL_MINUTES)
    payload = {
        **kwargs,
        "sub": user_id,
        "email": email,
        "role": role,
        "iat": now,
        "exp": now + ttl,
        "iss": TOKEN_ISSUER,
        "aud": TOKEN_AUDIENCE,
        "jti": str(uuid4()),
    }
    if session_id:
        payload["sid"] = session_id
        payload.setdefault("typ", "access")
    if role == "student":
        payload.update(student_identity_version=STUDENT_IDENTITY_VERSION, student_record_key=student_record_key)
    return jwt.encode(payload, active_key, algorithm="HS256")

async def get_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Depends(security)) -> User:
    """Extract and validate the current authenticated user from Bearer JWT token."""
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Authentication token required")
    try:
        payload = await run_in_threadpool(_decode_access_token, credentials.credentials)
        return User(id=payload["sub"], email=payload.get("email"), role=payload["role"],
                    student_record_key=payload.get("student_record_key") if payload["role"] == "student" else None)
    except (JWTError, ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Invalid or expired token")


async def require_admin(user: User = Depends(get_current_user)) -> User:
    """Require a verified application JWT with the administrator role."""
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Administrator privileges required")
    return user

