"""HTTP middleware shared by every route: security headers, body limits and request logging."""
import logging
import os

from fastapi.responses import JSONResponse
from starlette.requests import Request

from config import settings
from log_redaction import redact_student_path

logger = logging.getLogger("learniverse.backend")

MAX_REQUEST_BODY_BYTES = int(os.environ.get("MAX_REQUEST_BODY_BYTES", str(2 * 1024 * 1024)))
MAX_UPLOAD_BODY_BYTES = int(os.environ.get("MAX_UPLOAD_BODY_BYTES", str(15 * 1024 * 1024)))
# Admin spreadsheet and question-bank imports legitimately send larger files.
UPLOAD_PATH_PREFIXES = ("/api/admin", "/api/assessment/admin")
ENFORCE_SPA_CSP = os.environ.get("ENFORCE_SPA_CSP", "false").strip().lower() == "true"
SPA_CONTENT_SECURITY_POLICY = os.environ.get(
    "SPA_CONTENT_SECURITY_POLICY",
    "default-src 'self'; script-src 'self' https://accounts.google.com https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline' https://accounts.google.com https://fonts.googleapis.com https://cdn.jsdelivr.net; "
    "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net; img-src 'self' data: blob: https:; "
    "connect-src 'self' https:; frame-src https://accounts.google.com; worker-src 'self' blob:; "
    "media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
)


async def add_security_headers(request: Request, call_next):
    """Add standard defense-in-depth HTTP security headers."""
    response = await call_next(request)
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-XSS-Protection"] = "0"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"
    if request.url.path.startswith(("/api", "/health", "/readiness")):
        # JSON responses never need to load anything.
        response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    else:
        # Report-only until every page (exam camera models, Monaco, Google sign-in) has
        # been checked in a browser with it enforced; set ENFORCE_SPA_CSP=true then.
        header = "Content-Security-Policy" if ENFORCE_SPA_CSP else "Content-Security-Policy-Report-Only"
        response.headers.setdefault(header, SPA_CONTENT_SECURITY_POLICY)
    if not settings.IS_DEV:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


async def limit_request_body_size(request: Request, call_next):
    """Refuse oversized request bodies before any handler reads them (LV2-020)."""
    if request.method in ("POST", "PUT", "PATCH"):
        limit = MAX_UPLOAD_BODY_BYTES if request.url.path.startswith(UPLOAD_PATH_PREFIXES) else MAX_REQUEST_BODY_BYTES
        declared = request.headers.get("content-length")
        if declared is not None:
            try:
                too_big = int(declared) > limit
            except ValueError:
                return JSONResponse({"detail": "Invalid Content-Length header."}, status_code=400)
            if too_big:
                return JSONResponse({"detail": "Request is too large."}, status_code=413)
        elif "chunked" in request.headers.get("transfer-encoding", "").lower():
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > limit:
                    return JSONResponse({"detail": "Request is too large."}, status_code=413)
            request._body = bytes(body)
    return await call_next(request)

async def request_timing_middleware(request: Request, call_next):
    """Log every request with timing information."""
    import time as _t
    start = _t.perf_counter()
    response = await call_next(request)
    duration_ms = round((_t.perf_counter() - start) * 1000, 1)
    path = request.url.path
    skip_exts = (".js", ".css", ".png", ".ico", ".svg", ".woff", ".woff2", ".ttf")
    if not path.startswith("/static") and not any(path.endswith(ext) for ext in skip_exts):
        logger.info("%s %s → %d (%sms)", request.method, redact_student_path(path), response.status_code, duration_ms)
    return response


def install(app) -> None:
    """Register the middleware. Starlette runs the last one added first."""
    app.middleware("http")(add_security_headers)
    app.middleware("http")(limit_request_body_size)
    app.middleware("http")(request_timing_middleware)
