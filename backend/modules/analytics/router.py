"""
backend/analytics_api.py
FastAPI router for all analytics endpoints.
- POST routes: JWT required, user_id derived from token (never from body)
- Admin GET routes: role=admin required in token
- Rate limit: 60 req/min per user on POST, 30/min on admin GETs
"""
import logging
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Depends, Request
from pydantic import BaseModel, Field
from starlette.status import HTTP_401_UNAUTHORIZED, HTTP_403_FORBIDDEN

logger = logging.getLogger("learniverse.analytics")

analytics_router = APIRouter(prefix="/api/analytics", tags=["Analytics"])


# ──────────────────────────────────────────────────────────────────────────────
# JWT Auth Helpers
# ──────────────────────────────────────────────────────────────────────────────
def _get_token_payload(request: Request) -> dict:
    """Extracts and verifies server-issued JWT identity; client identity headers are ignored."""
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        token = auth.split(" ", 1)[1].strip()
        try:
            from modules.identity import decode_access_token as _decode_access_token
            payload = _decode_access_token(token)
            return payload
        except Exception:
            pass
    raise HTTPException(status_code=HTTP_401_UNAUTHORIZED, detail="Missing or invalid authentication token.")


def _require_student(request: Request) -> dict:
    payload = _get_token_payload(request)
    return payload


def _analytics_record_key(payload: dict) -> str:
    return payload.get("student_record_key") or payload.get("sub", "")


def _require_admin(request: Request) -> dict:
    payload = _get_token_payload(request)
    if payload.get("role") != "admin":
        raise HTTPException(status_code=HTTP_403_FORBIDDEN, detail="Admin access required.")
    return payload


# ──────────────────────────────────────────────────────────────────────────────
# Pydantic Models
# ──────────────────────────────────────────────────────────────────────────────
class TopicViewEvent(BaseModel):
    topic_slug:      str = Field(..., max_length=200)
    topic_name:      str = Field("", max_length=200)
    tab:             str = Field("overview", max_length=50)
    duration_seconds: int = Field(0, ge=0, le=86400)

class ChatMessageEvent(BaseModel):
    topic_slug: str  = Field(..., max_length=200)
    mode:       str  = Field("socratic", max_length=20)
    role:       str  = Field(..., max_length=20)
    content:    str  = Field(..., max_length=8000)

class McqAttemptEvent(BaseModel):
    topic_slug:   str  = Field(..., max_length=200)
    question_id:  str  = Field(..., max_length=200)
    selected_idx: int  = Field(-1)
    correct_idx:  int  = Field(-1)
    is_correct:   bool = False
    time_taken_s: int  = Field(0, ge=0)
    hint_used:    bool = False
    selected_answer: str = Field("", max_length=2000)
    correct_answer:  str = Field("", max_length=2000)
    question_text:   str = Field("", max_length=4000)
    explanation:     str = Field("", max_length=4000)
    idempotency_key: Optional[str] = Field(None, max_length=120)

class CodeSubmitEvent(BaseModel):
    problem_id:    str  = Field(..., max_length=200)
    problem_title: str  = Field("", max_length=300)
    topic_slug:    str  = Field("", max_length=200)
    language:      str  = Field("python", max_length=30)
    code:          str  = Field("", max_length=50000)
    action:        str  = Field("submit", max_length=20)
    verdict:       str  = Field("pending", max_length=50)
    passed:        int  = Field(0, ge=0)
    total:         int  = Field(0, ge=0)
    runtime_ms:    int  = Field(0, ge=0)
    memory_kb:     int  = Field(0, ge=0)
    execution_attempt_id: Optional[str] = Field(None, max_length=100)
    self_reported: bool = False
    idempotency_key: Optional[str] = Field(None, max_length=120)

class Top100Event(BaseModel):
    problem_id:    str = Field(..., max_length=200)
    problem_title: str = Field("", max_length=300)
    difficulty:    str = Field("Easy", max_length=20)
    status:        str = Field("attempted", max_length=30)
    best_verdict:  str = Field("", max_length=50)
    language:      str = Field("python", max_length=30)
    code:          Optional[str] = Field(None, max_length=20000)
    passed:        int = Field(0, ge=0)
    total:         int = Field(0, ge=0)
    execution_attempt_id: Optional[str] = Field(None, max_length=100)
    self_reported: bool = False
    idempotency_key: Optional[str] = Field(None, max_length=120)


# ──────────────────────────────────────────────────────────────────────────────
# POST ENDPOINTS — write events
# ──────────────────────────────────────────────────────────────────────────────

CLIENT_ACTIVITY_TYPES = {
    "page_view",          # a route the student opened
    "study_goal_set",     # target company, test date and starting-check scores
    "study_goal_cleared",
    "study_plan_saved",
    "problem_opened",
    "mock_started",
}


class ActivityEvent(BaseModel):
    event_type: str = Field(..., max_length=60)
    topic_slug: str = Field("", max_length=200)
    details: dict = Field(default_factory=dict)


@analytics_router.post("/event", status_code=201)
def post_activity_event(request: Request, body: ActivityEvent):
    """Activities only the browser sees (page views, study goals). Identity comes from the token."""
    payload = _require_student(request)
    user_id = _analytics_record_key(payload)
    if not user_id:
        raise HTTPException(status_code=HTTP_401_UNAUTHORIZED, detail="Could not identify user from token.")
    if body.event_type not in CLIENT_ACTIVITY_TYPES:
        raise HTTPException(status_code=422, detail="Unknown activity type.")
    if len(str(body.details)) > 8000:
        raise HTTPException(status_code=413, detail="Activity details are too large.")
    from modules.analytics.activity import record_activity
    saved = record_activity(user_id, body.event_type, body.details, topic_slug=body.topic_slug,
                            role=str(payload.get("role") or "student"))
    return {"status": "ok", "saved": saved}


@analytics_router.post("/topic-view", status_code=201)
def post_topic_view(request: Request, body: TopicViewEvent):
    payload = _require_student(request)
    user_id = _analytics_record_key(payload)
    if not user_id:
        raise HTTPException(status_code=HTTP_401_UNAUTHORIZED, detail="Could not identify user from token.")
    # Ensure user row exists
    _ensure_user(payload)
    try:
        from modules.analytics.service import log_topic_view
        log_topic_view(user_id, body.topic_slug, body.topic_name, body.tab, body.duration_seconds)
    except Exception as e:
        logger.warning("[analytics/topic-view] %s", e)
    return {"status": "ok"}


@analytics_router.post("/chat-message", status_code=201)
def post_chat_message(request: Request, body: ChatMessageEvent):
    payload = _require_student(request)
    user_id = _analytics_record_key(payload)
    _ensure_user(payload)
    try:
        from modules.analytics.service import log_chat_message
        log_chat_message(user_id, body.topic_slug, body.mode, body.role, body.content)
    except Exception as e:
        logger.warning("[analytics/chat-message] %s", e)
    return {"status": "ok"}


@analytics_router.post("/mcq-attempt", status_code=201)
def post_mcq_attempt(request: Request, body: McqAttemptEvent):
    from modules.analytics.service import durable_analytics_write, insert_mcq_attempt
    from modules.practice import claim_idempotency_key

    payload, user_id, principal_id = _require_analytics_student(request)
    with durable_analytics_write() as cursor:
        if not claim_idempotency_key(
            cursor, key=body.idempotency_key, principal_id=principal_id, endpoint="mcq-attempt"
        ):
            return {"status": "ok", "deduplicated": True}

        _ensure_user(payload, cursor=cursor)
        insert_mcq_attempt(
            cursor, user_id, body.topic_slug, body.question_id,
            body.selected_idx, body.correct_idx, body.is_correct,
            body.time_taken_s, body.hint_used, body.selected_answer, body.correct_answer,
            body.question_text, body.explanation,
        )
    return {"status": "ok"}


@analytics_router.post("/code-submit", status_code=201)
def post_code_submit(request: Request, body: CodeSubmitEvent):
    from modules.analytics.service import durable_analytics_write, insert_coding_submission
    from modules.practice import claim_idempotency_key, consume_execution_attempt

    payload, user_id, principal_id = _require_analytics_student(request)
    if not body.execution_attempt_id and not (
        body.self_reported and body.passed == 0 and body.verdict in ("self_reported", "attempted")
    ):
        raise HTTPException(400, "Unverified coding verdicts are rejected. Run your code on the server.")

    with durable_analytics_write() as cursor:
        if body.execution_attempt_id:
            receipt = consume_execution_attempt(
                cursor, attempt_id=body.execution_attempt_id, principal_id=principal_id,
                problem_id=body.problem_id, code=body.code, consumed_for="code_submit",
            )
        else:
            if not claim_idempotency_key(
                cursor, key=body.idempotency_key, principal_id=principal_id, endpoint="code-submit"
            ):
                return {"status": "ok", "deduplicated": True}
            receipt = _self_reported_attempt(body.language)

        _ensure_user(payload, cursor=cursor)
        insert_coding_submission(
            cursor, user_id, body.problem_id, body.problem_title, body.topic_slug,
            receipt["language"], body.code, "submit" if body.execution_attempt_id else "run",
            receipt["verdict"], receipt["passed"], receipt["total"], receipt["runtime_ms"],
            receipt["memory_kb"], execution_attempt_id=body.execution_attempt_id,
        )
    return {
        "status": "ok",
        "verdict": receipt["verdict"],
        "passed": receipt["passed"],
        "total": receipt["total"],
        "verification_scope": "practice_examples" if body.execution_attempt_id else "self_reported",
        "executed_at": receipt["executed_at"],
    }


@analytics_router.post("/top100-progress", status_code=201)
def post_top100_progress(request: Request, body: Top100Event):
    from modules.analytics.service import durable_analytics_write, insert_coding_submission, upsert_top100_progress
    from modules.practice import claim_idempotency_key, consume_execution_attempt
    from modules.practice import load_top100_catalog as _load_top100_catalog

    payload, user_id, principal_id = _require_analytics_student(request)
    if not body.execution_attempt_id and not (
        body.self_reported and body.status == "attempted"
        and body.best_verdict in ("", "self_reported", "attempted") and body.passed == 0
    ):
        raise HTTPException(400, "Unverified completion is rejected. Run the examples on the server.")

    problem = _load_top100_catalog().get(body.problem_id)
    if problem is None:
        raise HTTPException(404, "Top 100 question not found.")

    with durable_analytics_write() as cursor:
        if body.execution_attempt_id:
            receipt = consume_execution_attempt(
                cursor, attempt_id=body.execution_attempt_id, principal_id=principal_id,
                problem_id=body.problem_id, code=body.code, consumed_for="top100_progress",
            )
        else:
            if not claim_idempotency_key(
                cursor, key=body.idempotency_key, principal_id=principal_id, endpoint="top100-progress"
            ):
                return {"status": "ok", "deduplicated": True}
            receipt = _self_reported_attempt(body.language)

        status = "solved" if receipt["verdict"] == "examples_passed" else "attempted"
        _ensure_user(payload, cursor=cursor)
        upsert_top100_progress(
            cursor, user_id, body.problem_id, problem["title"], problem["difficulty"], status, receipt["verdict"],
        )
        if body.code is not None:
            insert_coding_submission(
                cursor, user_id, body.problem_id, problem["title"], "top-100-codes",
                receipt["language"], body.code, "run", receipt["verdict"], receipt["passed"],
                receipt["total"], receipt["runtime_ms"], receipt["memory_kb"],
                execution_attempt_id=body.execution_attempt_id,
            )
    return {"status": "ok", "best_verdict": receipt["verdict"], "progress_status": status}


def _require_analytics_student(request: Request) -> tuple[dict, str, str]:
    payload = _require_student(request)
    principal_id = payload.get("sub", "")
    user_id = _analytics_record_key(payload)
    if not user_id or not principal_id:
        raise HTTPException(HTTP_401_UNAUTHORIZED, "Could not identify user from token.")
    return payload, user_id, principal_id


def _self_reported_attempt(language: str) -> dict:
    return {
        "language": language,
        "verdict": "self_reported",
        "passed": 0,
        "total": 0,
        "runtime_ms": 0,
        "memory_kb": 0,
        "executed_at": None,
    }


@analytics_router.get("/top100-progress")
def get_top100_progress(request: Request):
    from modules.analytics.service import AnalyticsUnavailableError, get_top100_progress_for_user

    payload = _require_student(request)
    user_id = _analytics_record_key(payload)
    if not user_id:
        raise HTTPException(status_code=HTTP_401_UNAUTHORIZED, detail="Could not identify user.")
    try:
        roll_number = str(payload.get("student_record_key") or "").strip().upper()
        progress = get_top100_progress_for_user(user_id, roll_number)
        return {"status": "ok", "progress": progress}
    except AnalyticsUnavailableError as e:
        logger.warning("[analytics/top100-progress GET] %s", e)
        raise HTTPException(
            status_code=503,
            detail="Practice progress could not be loaded. Please retry.",
            headers={"Retry-After": "2"},
        ) from e
    except Exception as e:
        logger.error("[analytics/top100-progress GET] %s", type(e).__name__)
        raise HTTPException(
            status_code=503,
            detail="Practice progress could not be loaded. Please retry.",
            headers={"Retry-After": "2"},
        ) from e


# ──────────────────────────────────────────────────────────────────────────────
# GET /api/analytics/dashboard — student's own stats
# ──────────────────────────────────────────────────────────────────────────────
@analytics_router.get("/dashboard")
def get_dashboard(request: Request):
    from modules.analytics.service import AnalyticsUnavailableError, get_dashboard_summary

    payload = _require_student(request)
    user_id = _analytics_record_key(payload)
    if not user_id:
        raise HTTPException(status_code=HTTP_401_UNAUTHORIZED, detail="Could not identify user.")
    _ensure_user(payload)
    try:
        data = get_dashboard_summary(user_id, include_submission_code=True,
                                     restrict_to_student_record=payload.get("role") == "student")
        return {"status": "ok", "data": data}
    except AnalyticsUnavailableError as e:
        logger.error("[analytics/dashboard] %s", e)
        raise HTTPException(
            status_code=503,
            detail="Learning analytics could not be loaded. Please retry.",
            headers={"Retry-After": "2"},
        ) from e
    except Exception as e:
        logger.error("[analytics/dashboard] %s", type(e).__name__)
        raise HTTPException(
            status_code=503,
            detail="Learning analytics could not be loaded. Please retry.",
            headers={"Retry-After": "2"},
        ) from e


# ──────────────────────────────────────────────────────────────────────────────
# GET /api/analytics/admin/students — admin only
# ──────────────────────────────────────────────────────────────────────────────
@analytics_router.get("/admin/students")
def admin_list_students(
    request: Request,
    search: str = "",
    branch: str = "",
    limit: int = 50,
    offset: int = 0,
):
    _require_admin(request)
    try:
        from db_pool import get_db_conn, release_db_conn
        from psycopg2.extras import RealDictCursor
        conn = get_db_conn()
        if not conn:
            raise RuntimeError("Student analytics database is unavailable")
        try:
            cur = conn.cursor(cursor_factory=RealDictCursor)
            filters = []
            params = []
            if search:
                filters.append("(UPPER(u.roll_number) LIKE %s OR LOWER(u.name) LIKE %s OR LOWER(u.email) LIKE %s)")
                s = f"%{search.upper()}%"
                params.extend([s, f"%{search.lower()}%", f"%{search.lower()}%"])
            if branch:
                filters.append("LOWER(u.branch) LIKE %s")
                params.append(f"%{branch.lower()}%")
            where = ("WHERE " + " AND ".join(filters)) if filters else ""
            count_q = f"SELECT COUNT(*) FROM users u {where}"
            cur.execute(count_q, params)
            total = cur.fetchone()["count"]

            main_q = f"""
                SELECT d.*
                FROM v_student_dashboard d
                JOIN users u ON u.id = d.user_id
                {where}
                ORDER BY d.last_active_at DESC NULLS LAST
                LIMIT %s OFFSET %s
            """
            cur.execute(main_q, params + [limit, offset])
            students = [dict(r) for r in cur.fetchall()]
            cur.close()
            return {"status": "ok", "students": students, "total": total}
        finally:
            release_db_conn(conn)
    except Exception:
        logger.exception("[analytics/admin/students] Student analytics query failed")
        raise HTTPException(status_code=503, detail="Student analytics could not be loaded. Please retry.")


# ──────────────────────────────────────────────────────────────────────────────
# GET /api/analytics/admin/student/{roll} — full per-student view
# ──────────────────────────────────────────────────────────────────────────────
@analytics_router.get("/admin/student/{roll}")
def admin_student_detail(request: Request, roll: str):
    _require_admin(request)
    roll = roll.strip().upper()
    try:
        from db_pool import get_db_conn, release_db_conn
        from psycopg2.extras import RealDictCursor
        conn = get_db_conn()
        if not conn:
            raise RuntimeError("Student analytics database is unavailable")
        try:
            cur = conn.cursor(cursor_factory=RealDictCursor)

            # Resolve user_id from roll_number
            cur.execute("SELECT id FROM users WHERE UPPER(roll_number) = %s LIMIT 1;", (roll,))
            user_row = cur.fetchone()
            if not user_row:
                return {"status": "ok", "data": None, "message": f"No user found for roll {roll}"}
            uid = user_row["id"]

            result: dict = {}

            # MCQ history (last 50)
            cur.execute("""
                SELECT topic_slug, question_id, selected_idx, correct_idx,
                       is_correct, time_taken_s, hint_used, ts
                FROM mcq_attempts WHERE user_id = %s ORDER BY ts DESC LIMIT 50;
            """, (uid,))
            result["mcq_history"] = [dict(r) for r in cur.fetchall()]

            # Chat logs (last 50)
            cur.execute("""
                SELECT topic_slug, mode, role, content, ts
                FROM chat_messages WHERE user_id = %s ORDER BY ts DESC LIMIT 50;
            """, (uid,))
            result["chat_logs"] = [dict(r) for r in cur.fetchall()]

            # Coding submissions (last 30)
            cur.execute("""
                SELECT problem_id, problem_title, language, action, verdict,
                       passed, total, runtime_ms, code, ts
                FROM coding_submissions WHERE user_id = %s ORDER BY ts DESC LIMIT 30;
            """, (uid,))
            coding_rows = [dict(r) for r in cur.fetchall()]

            # Also pull coding evaluations from placement test assessments
            try:
                import json
                cur.execute("""
                    SELECT session_id, role, branch, total_marks, max_marks, percentage,
                           question_answers, violations_count, submitted_at
                    FROM fixly_test_submissions WHERE UPPER(roll_number) = %s
                    ORDER BY submitted_at DESC LIMIT 5;
                """, (roll,))
                for t_row in cur.fetchall():
                    qa_raw = t_row.get("question_answers")
                    if qa_raw:
                        qa_list = json.loads(qa_raw) if isinstance(qa_raw, str) else qa_raw
                        for item in (qa_list if isinstance(qa_list, list) else []):
                            cm = item.get("coding_meta")
                            if cm and isinstance(cm, dict):
                                coding_rows.append({
                                    "problem_id": item.get("question_id", "assessment_code"),
                                    "problem_title": item.get("topic", "Assessment Challenge"),
                                    "language": cm.get("language") or "",
                                    "verdict": "Pending review",
                                    "passed": cm.get("passed_cases", 0),
                                    "total": cm.get("total_cases", 0),
                                    "runtime_ms": 0,
                                    "code": cm.get("user_code", ""),
                                    "plagiarism_score": cm.get("plagiarism_score", 0),
                                    "plagiarism_flag": cm.get("plagiarism_flag", False),
                                    "plagiarism_warning": cm.get("plagiarism_warning", ""),
                                    "ts": t_row.get("submitted_at")
                                })
            except Exception as ex:
                logger.debug("Failed to parse test submissions for student: %s", type(ex).__name__)

            # Batch peer coding similarity lookup instead of per-submission N+1 queries.
            from difflib import SequenceMatcher
            candidate_pids = sorted({
                item.get("problem_id")
                for item in coding_rows
                if "plagiarism_score" not in item
                and len((item.get("code") or "").strip()) > 25
                and item.get("problem_id")
            })
            peer_codes_by_problem: dict[str, list[str]] = {}
            if candidate_pids:
                try:
                    cur.execute(
                        """
                        SELECT problem_id, code FROM coding_submissions
                        WHERE problem_id = ANY(%s) AND user_id != %s AND code IS NOT NULL
                        ORDER BY ts DESC LIMIT 200;
                        """,
                        (candidate_pids, uid),
                    )
                    for row in cur.fetchall():
                        pid_val = row.get("problem_id")
                        code_val = row.get("code")
                        if pid_val and code_val:
                            bucket = peer_codes_by_problem.setdefault(pid_val, [])
                            if len(bucket) < 15:
                                bucket.append(code_val)
                except Exception:
                    peer_codes_by_problem = {}

            for item in coding_rows:
                if "plagiarism_score" not in item:
                    item_code = (item.get("code") or "").strip()
                    pid = item.get("problem_id")
                    peer_codes = peer_codes_by_problem.get(pid or "", [])
                    if len(item_code) > 25 and pid and peer_codes:
                        max_sim = 0.0
                        for pc in peer_codes:
                            sim = round(SequenceMatcher(None, item_code, pc).ratio() * 100, 1)
                            if sim > max_sim:
                                max_sim = sim
                        item["plagiarism_score"] = max_sim
                        item["plagiarism_flag"] = (max_sim >= 70.0)
                        if max_sim >= 70.0:
                            item["plagiarism_warning"] = f"Code similarity: {max_sim}% (possible plagiarism detected)"
                    else:
                        item["plagiarism_score"] = 0
                        item["plagiarism_flag"] = False

            result["coding_history"] = coding_rows

            # Placement violations
            cur.execute("""
                SELECT v.type AS event_type, v.details AS description, v.created_at AS ts
                FROM test_sessions s
                JOIN violations v ON v.attempt_id = s.session_id::text
                WHERE s.student_roll_number = %s
                ORDER BY v.created_at DESC LIMIT 30;
            """, (roll,))
            result["violations"] = [dict(r) for r in cur.fetchall()]

            cur.close()
        finally:
            release_db_conn(conn)
        from modules.analytics.service import get_dashboard_summary
        result["summary"] = get_dashboard_summary(uid)
        return {"status": "ok", "data": result}
    except Exception as e:
        logger.error("[analytics/admin/student] %s", e)
        raise HTTPException(status_code=500, detail="Failed to load student detail.")


# ──────────────────────────────────────────────────────────────────────────────
# Internal helper: ensure user row exists from JWT payload
# ──────────────────────────────────────────────────────────────────────────────
def _ensure_user(payload: dict, *, cursor=None):
    try:
        from modules.analytics.service import upsert_user, upsert_user_record
        from modules.identity import parse_student_credentials
        user_id = _analytics_record_key(payload)
        email = payload.get("email", "")
        name = payload.get("name", "")
        role = payload.get("role", "student")
        roll = user_id if role == "student" else payload.get("roll_number") or user_id
        parsed_demo = parse_student_credentials(roll or email)
        branch = payload.get("branch") or parsed_demo.get("branchName", "Engineering")
        if not name:
            name = (email.split("@")[0] if email else roll)
        college = parsed_demo.get("collegeName", "HITAM Hyderabad")
        if cursor is None:
            upsert_user(user_id, roll, name, email, role, branch, college)
        else:
            upsert_user_record(cursor, user_id, roll, name, email, role, branch, college)
    except Exception as e:
        if cursor is not None:
            raise
        logger.debug("[_ensure_user] %s", e)
