import os
from jose import jwt
from slowapi import Limiter
from starlette.requests import Request


def _extract_client_ip(request: Request) -> str:
    if os.environ.get("TRUST_PROXY_HEADERS", "false").strip().lower() == "true":
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            first_hop = forwarded_for.split(",", 1)[0].strip()
            if first_hop:
                return first_hop
    return request.client.host if request.client else "127.0.0.1"


def get_rate_limit_key(request: Request) -> str:
    """Bucket authenticated users by validated JWT `sub` without duplicating session DB lookups."""
    auth_header = request.headers.get("authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1].strip()
        try:
            from config import settings
            from modules.identity.auth import TOKEN_ISSUER, TOKEN_AUDIENCE

            active_key = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
            if active_key:
                payload = jwt.decode(
                    token,
                    active_key,
                    algorithms=["HS256"],
                    issuer=TOKEN_ISSUER,
                    audience=TOKEN_AUDIENCE,
                )
                sub = str(payload.get("sub") or "").strip()
                if sub:
                    return f"user:{sub}"
        except Exception:
            pass

    return _extract_client_ip(request)


def get_auth_rate_limit_key(request: Request) -> str:
    """Fair key for shared institutional NATs on authentication endpoints."""
    ip = _extract_client_ip(request)
    # Sign-in requests have no session yet, so any cookie they carry is chosen by
    # the caller and must not open a fresh rate-limit bucket.
    if request.url.path.rstrip("/").endswith("-login"):
        return f"auth-ip:{ip}"
    session_cookie = request.cookies.get("learniverse_refresh")
    if session_cookie and "." in session_cookie:
        sid = session_cookie.split(".", 1)[0].strip()
        if sid:
            return f"session:{sid}:{ip}"
    return f"auth-ip:{ip}"


def _storage_uri() -> str:
    """Share counters across worker processes when Redis is configured (LV2-052).

    Without REDIS_URL each process counts separately, which multiplies every limit by
    the number of workers.
    """
    redis_url = os.environ.get("RATE_LIMIT_STORAGE_URL", "").strip() or os.environ.get("REDIS_URL", "").strip()
    return redis_url if redis_url.startswith(("redis://", "rediss://")) else "memory://"


limiter = Limiter(
    key_func=get_rate_limit_key,
    storage_uri=_storage_uri(),
    # A Redis outage must not take sign-in and exams down with it.
    in_memory_fallback_enabled=True,
    swallow_errors=True,
)
