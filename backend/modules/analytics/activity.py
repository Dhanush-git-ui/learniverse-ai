"""Best-effort student activity log (table student_activity_events).

Activities that have no table of their own are written here so every student action
reaches the database. A failed write is logged and never breaks the request.
"""
import json
import logging
from typing import Any, Optional

from fastapi import Request

logger = logging.getLogger("learniverse.analytics")

MAX_TEXT = 20000


def activity_identity(request: Request) -> Optional[tuple[str, str]]:
    """(record key, role) of the signed-in user, or None for service calls and guests."""
    scheme, _, raw_token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not raw_token.strip():
        return None
    try:
        from modules.identity import decode_access_token
        payload = decode_access_token(raw_token.strip())
    except Exception:
        return None
    role = str(payload.get("role") or "student")
    user_id = str(payload.get("student_record_key") or payload.get("sub") or "").strip()
    return (user_id, role) if user_id else None


def _clip(value: Any) -> Any:
    if isinstance(value, str):
        return value[:MAX_TEXT]
    if isinstance(value, dict):
        return {str(k)[:100]: _clip(v) for k, v in list(value.items())[:50]}
    if isinstance(value, (list, tuple)):
        return [_clip(v) for v in list(value)[:50]]
    return value


def record_activity(user_id: str, event_type: str, details: Optional[dict] = None, *,
                    topic_slug: str = "", role: str = "student") -> bool:
    """Insert one activity row. Returns False (and logs) when it could not be saved."""
    if not user_id or not event_type:
        return False
    try:
        from db_pool import get_db_conn, release_db_conn
    except Exception:
        return False
    try:
        conn = get_db_conn()
    except Exception:
        conn = None
    if conn is None:
        return False
    try:
        with conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO student_activity_events (user_id, role, event_type, topic_slug, details) "
                "VALUES (%s, %s, %s, %s, %s::jsonb)",
                (user_id[:200], role[:20], event_type[:60], (topic_slug or "")[:200],
                 json.dumps(_clip(details or {}), default=str)),
            )
        return True
    except Exception as error:
        logger.warning("Activity log write failed (%s, %s)", event_type, type(error).__name__)
        return False
    finally:
        try:
            release_db_conn(conn)
        except Exception:
            pass


def record_request_activity(request: Request, event_type: str, details: Optional[dict] = None,
                            *, topic_slug: str = "") -> bool:
    identity = activity_identity(request)
    if identity is None:
        return False
    user_id, role = identity
    return record_activity(user_id, event_type, details, topic_slug=topic_slug, role=role)
