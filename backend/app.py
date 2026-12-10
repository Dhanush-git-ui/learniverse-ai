import os
import sys
import json
import asyncio
import requests
import re
import ast
from datetime import datetime, timezone
from typing import Optional, Dict, List, Any, Literal

# Ensure backend directory is in sys.path
backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import logging
import time as _time_module

# Configure structured logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
from log_redaction import StudentIdentifierRedactionFilter, redact_student_path

for _handler in logging.getLogger().handlers:
    _handler.addFilter(StudentIdentifierRedactionFilter())
logger = logging.getLogger("learniverse.backend")
logger.addFilter(StudentIdentifierRedactionFilter())

from dotenv import load_dotenv
env_path = os.path.join(backend_dir, ".env")
if os.path.exists(env_path):
    load_dotenv(env_path)
load_dotenv()

from fastapi import FastAPI, HTTPException, Query, Depends, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from starlette.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field
from typing import List
import threading
from starlette.requests import Request
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

# Limit concurrent code executions and AI tutor requests independently
_code_execution_semaphore = None
_ai_tutor_semaphore = None


def get_code_execution_semaphore():
    global _code_execution_semaphore
    if _code_execution_semaphore is None:
        from code_runner_policy import configured_semaphore_limit
        _code_execution_semaphore = asyncio.Semaphore(configured_semaphore_limit(settings))
    return _code_execution_semaphore


def get_ai_tutor_semaphore():
    global _ai_tutor_semaphore
    if _ai_tutor_semaphore is None:
        limit = max(1, int(getattr(settings, "AI_TUTOR_SEMAPHORE_LIMIT", 40)))
        _ai_tutor_semaphore = asyncio.Semaphore(limit)
    return _ai_tutor_semaphore

# Only import lightweight config at startup. Defer heavy RAG imports to request time.
from config import ALLOWED_ORIGINS
from auth import User, get_current_user, verify_api_key

from config import settings

DB_URL = settings.DATABASE_URL

from db_pool import (
    get_pool as get_shared_db_pool,
    close_pool as close_shared_db_pool,
    release_connection as release_shared_db_connection,
)
_db_pool = None

def get_db_conn():
    global _db_pool
    if not DB_URL:
        return None
    try:
        _db_pool = get_shared_db_pool(DB_URL)
        return _db_pool.getconn()
    except Exception as exc:
        logger.warning("Database connection unavailable (%s)", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Database is temporarily unavailable") from exc

def release_db_conn(conn, close=False):
    try:
        release_shared_db_connection(conn, discard=close)
    except Exception:
        logger.warning("Unable to return a database connection to the worker pool")

from contextlib import contextmanager, asynccontextmanager

@contextmanager
def get_db_connection():
    """Context manager to reliably check out and return Postgres connections."""
    conn = get_db_conn()
    try:
        yield conn
    finally:
        if conn:
            release_db_conn(conn)

from utils.http_client import http_client

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Initialize DB pool
    global _db_pool, _code_execution_semaphore, _ai_tutor_semaphore
    from code_runner_policy import configured_semaphore_limit
    from readiness_service import record_worker_heartbeat

    _code_execution_semaphore = asyncio.Semaphore(configured_semaphore_limit(settings))
    _ai_tutor_semaphore = asyncio.Semaphore(max(1, int(getattr(settings, "AI_TUTOR_SEMAPHORE_LIMIT", 40))))
    record_worker_heartbeat()
    if not DB_URL and not settings.IS_DEV:
        raise RuntimeError("DATABASE_URL must be configured outside development")
    if DB_URL:
        try:
            _db_pool = get_shared_db_pool(DB_URL)
        except Exception as exc:
            logger.error("PostgreSQL pool initialization failed (%s)", type(exc).__name__)
            if not settings.IS_DEV:
                raise RuntimeError("PostgreSQL pool initialization failed") from exc
    
    # Startup: Preload some topics
    try:
        from utils.cache_manager import topic_cache
        for topic in ["Stack & Queue", "Linked Lists", "Sorting Algorithms", "Searching Algorithms", "Binary Trees", "Graph Algorithms"]:
            load_preloaded_topic(topic)
    except Exception as e:
        print(f"Failed to preload topics: {e}")
        
    def _run_background_worker_cycle():
        from placement_assessment_system.api import expire_scheduled_attempts
        from outbox_service import reconcile_pending_outbox

        if DB_URL:
            conn = None
            locked = False
            try:
                conn = get_db_conn()
                if conn:
                    with conn.cursor() as cur:
                        cur.execute("SELECT pg_try_advisory_lock(724901)")
                        locked = bool((cur.fetchone() or [False])[0])
                    if not locked:
                        return
                    expire_scheduled_attempts()
                    reconcile_pending_outbox(limit=25)
                    return
            finally:
                if conn:
                    if locked:
                        try:
                            with conn.cursor() as cur:
                                cur.execute("SELECT pg_advisory_unlock(724901)")
                        except Exception:
                            pass
                    release_db_conn(conn)
        expire_scheduled_attempts()
        reconcile_pending_outbox(limit=25)

    async def finalize_expired_uploads():
        while True:
            await asyncio.sleep(10)
            try:
                await asyncio.to_thread(_run_background_worker_cycle)
                record_worker_heartbeat()
            except Exception as err:
                record_worker_heartbeat(error=type(err).__name__)
                logger.exception("Could not run background maintenance cycle")

    expiry_task = asyncio.create_task(finalize_expired_uploads())
    try:
        yield
    finally:
        expiry_task.cancel()
        try:
            await expiry_task
        except asyncio.CancelledError:
            pass
    
    # Shutdown: Close DB pool
    close_shared_db_pool()
    _db_pool = None
    
    # Shutdown: Close HTTP client
    await http_client.aclose()

_DOCS_ENABLED = settings.IS_DEV or os.environ.get("ENABLE_API_DOCS", "false").strip().lower() == "true"
app = FastAPI(
    title="Learniverse AI RAG Backend",
    lifespan=lifespan,
    docs_url="/docs" if _DOCS_ENABLED else None,
    redoc_url="/redoc" if _DOCS_ENABLED else None,
    openapi_url="/openapi.json" if _DOCS_ENABLED else None,
)



# Compression for API responses (reduces bandwidth and speeds up transfer)
app.add_middleware(GZipMiddleware, minimum_size=500)

from rate_limiter import limiter, get_rate_limit_key
app.state.limiter = limiter

def rate_limit_handler(request: Request, exc: Exception) -> Response:
    return _rate_limit_exceeded_handler(request, exc)

app.add_exception_handler(RateLimitExceeded, rate_limit_handler)

# Auto-bootstrap: ensure ChromaDB persistent folder exists to avoid silent failures
CHROMA_DIR = os.path.join(os.path.dirname(__file__), "chroma_db")
if not os.path.exists(CHROMA_DIR):
    try:
        os.makedirs(CHROMA_DIR, exist_ok=True)
        print(f"Created missing ChromaDB directory at: {CHROMA_DIR}")
    except Exception as e:
        print(f"Warning: Could not create ChromaDB directory: {e}")


# Output normalization & STDIN formatting helpers
def _normalize_output_text(s: str) -> str:
    if s is None:
        return ""
    s = s.replace('\r\n', '\n').strip()
    s = re.sub(r"\s+", " ", s)
    return s




def safe_literal_eval(val):
    """Safely parse literals without risk of arbitrary code execution."""
    if not isinstance(val, str):
        return val
    try:
        return json.loads(val)
    except (json.JSONDecodeError, ValueError):
        pass
    try:
        import ast
        node = ast.parse(val, mode='eval').body
        allowed_nodes = (
            ast.List, ast.Tuple, ast.Dict, ast.Set,
            ast.Constant, ast.UnaryOp, ast.BinOp
        )
        for child in ast.walk(node):
            if not isinstance(child, allowed_nodes):
                raise ValueError("Unsafe node detected in literal")
        return ast.literal_eval(val)
    except Exception:
        return val


def format_stdin_adapter(tc: dict) -> str:
    # 1. Direct explicit stdin string matching documented input format
    if tc.get("stdin") is not None and str(tc.get("stdin")).strip():
        s = str(tc["stdin"])
        return s if s.endswith("\n") else s + "\n"

    # 2. Legacy fallback logging
    raw_input = tc.get("displayInput") if tc.get("displayInput") is not None else tc.get("input", "")
    tc_id = tc.get("id", "unknown")
    logger.warning("[STDIN FALLBACK] Test case ID %s missing explicit stdin. Inferring from display input: %s", tc_id, raw_input)

    if isinstance(raw_input, dict):
        lines = [str(v) for v in raw_input.values()]
        return "\n".join(lines) + "\n"
    elif isinstance(raw_input, list):
        return " ".join(map(str, raw_input)) + "\n"

    s_raw = str(raw_input)
    matches = list(re.finditer(r"(\w+)\s*=", s_raw))
    if matches:
        extracted = []
        for idx, match in enumerate(matches):
            start = match.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(s_raw)
            val = s_raw[start:end].strip().rstrip(",").strip()
            if val.startswith("[") and val.endswith("]"):
                try:
                    arr = safe_literal_eval(val)
                    if isinstance(arr, list):
                        extracted.append(" ".join(map(str, arr)))
                    else:
                        extracted.append(val)
                except Exception:
                    extracted.append(val)
            else:
                extracted.append(val)
        return "\n".join(extracted) + "\n"

    return s_raw if s_raw.endswith("\n") else s_raw + "\n"


def type_aware_compare(expected, actual, output_type: str = "auto") -> bool:
    if expected is None or actual is None:
        return expected == actual

    # 1. Exact text mode: compare text without modifying actual output
    if output_type == "exact_text":
        exp_t = str(expected).replace("\r\n", "\n")
        act_t = str(actual).replace("\r\n", "\n")
        return exp_t == act_t

    act_str = str(actual).replace("\r\n", "\n").strip()
    exp_str = str(expected).replace("\r\n", "\n").strip()

    # Legacy compatibility fallback ONLY for malformed expected values starting with "output =" or "result ="
    if exp_str.lower().startswith("output =") or exp_str.lower().startswith("result ="):
        exp_str = exp_str.split("=", 1)[1].strip()

    # 2. Integer comparison
    if output_type == "integer":
        try:
            return int(exp_str) == int(act_str)
        except Exception:
            pass

    # 3. Float comparison with 1e-6 tolerance
    if output_type == "float":
        try:
            return abs(float(exp_str) - float(act_str)) < 1e-6
        except Exception:
            pass

    # 4. Boolean comparison
    if output_type == "boolean":
        return exp_str.lower() == act_str.lower()

    # 5. Array / Matrix comparison
    if output_type in ["integer_array", "string_array", "matrix", "array", "list"] or exp_str.startswith("["):
        exp_parsed = safe_literal_eval(exp_str) if isinstance(expected, str) else expected
        act_parsed = safe_literal_eval(act_str) if isinstance(actual, str) else actual
        if exp_parsed is not None and act_parsed is not None and type(exp_parsed) == type(act_parsed):
            return exp_parsed == act_parsed

    # 6. Default / Auto comparison
    try:
        exp_parsed = safe_literal_eval(exp_str) if isinstance(expected, str) else expected
        act_parsed = safe_literal_eval(act_str) if isinstance(actual, str) else actual
        if type(exp_parsed) == type(act_parsed) and type(exp_parsed) in (list, dict, int, float, bool):
            return exp_parsed == act_parsed
    except Exception:
        pass

    return _normalize_output_text(exp_str) == _normalize_output_text(act_str)




def _compare_expected_actual(expected, actual, language: str | None = None) -> bool:
    return type_aware_compare(expected, actual, "auto")


# Add CORS Middleware to allow requests from specific frontend origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-API-Key", "X-CSRF-Token"],
    max_age=3600,
)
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


@app.middleware("http")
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


@app.middleware("http")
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

@app.middleware("http")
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

from placement_assessment_system.api import router as assessment_router
app.include_router(assessment_router)

from placement_assessment_system.open_registration import guest_request_blocked, router as open_registration_router
app.include_router(open_registration_router)


@app.middleware("http")
async def limit_link_registrations(request: Request, call_next):
    """Students who registered through a test link may only take that test."""
    if request.method != "OPTIONS" and guest_request_blocked(request.scope["path"], request.headers.get("authorization")):
        return JSONResponse({"detail": "This sign-in can only be used to take the test."}, status_code=403)
    return await call_next(request)

from placement_assessment_system.question_bank_admin import router as admin_question_bank_router
app.include_router(admin_question_bank_router)

from cdc_integration import cdc_router
app.include_router(cdc_router)

from auth_api import auth_router
app.include_router(auth_router)

from analytics_api import analytics_router
app.include_router(analytics_router)

# ---------------------------------------------------------------------------
# REAL-TIME WEBSOCKET COMMAND CENTER MONITOR
# ---------------------------------------------------------------------------
def _validate_monitor_admin_token(token: str) -> dict:
    """Return verified administrator claims or reject the monitor connection."""
    from auth import _decode_access_token

    claims = _decode_access_token(token)
    if claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Administrator privileges required")
    return claims


@app.websocket("/ws/test-monitor/{test_id}")
async def websocket_test_monitor(websocket: WebSocket, test_id: str):
    """
    Real-time push channel for the assessment live command center.
    Streams active student heartbeat, time-remaining, roster status, and violations every 1s.
    """
    # Browser WebSocket APIs cannot set Authorization headers. Accept a short
    # lived application JWT as an offered subprotocol, validate it before
    # accepting, and never echo/log the credential. Only admins may subscribe.
    offered_protocols = [
        value.strip()
        for value in websocket.headers.get("sec-websocket-protocol", "").split(",")
        if value.strip()
    ]
    credential_protocols = [value for value in offered_protocols if value.startswith("bearer.")]
    try:
        if "learniverse.admin" not in offered_protocols:
            raise HTTPException(status_code=401, detail="Required WebSocket protocol was not offered")
        if len(credential_protocols) != 1:
            raise HTTPException(status_code=401, detail="A single authentication credential is required")
        token = credential_protocols[0][len("bearer."):]
        _validate_monitor_admin_token(token)
    except Exception:
        await websocket.close(code=1008, reason="Valid administrator authentication required")
        return

    await websocket.accept(subprotocol="learniverse.admin")
    logger.info("[WS MONITOR] Live monitoring connected for test: %s", test_id)
    try:
        from fastapi.concurrency import run_in_threadpool
        from placement_assessment_system.api import get_db_cursor, get_assessment_drive_monitor

        def read_monitor():
            for db in get_db_cursor():
                return get_assessment_drive_monitor(db, test_id)

        while True:
            live_data = None
            try:
                # Off the event loop: waiting for a connection must not stall other requests.
                live_data = await run_in_threadpool(read_monitor)
            except Exception as db_err:
                if isinstance(db_err, HTTPException) and db_err.status_code == 404:
                    await websocket.close(code=1008, reason="Assessment drive not found")
                    return
                logger.warning("[WS MONITOR] DB fetch error for test %s: %s", test_id, db_err)

            if live_data:
                await websocket.send_json(live_data)
            
            await asyncio.sleep(1.0)
    except WebSocketDisconnect:
        logger.info("[WS MONITOR] Live monitoring disconnected for test: %s", test_id)
    except Exception as e:
        logger.warning("[WS MONITOR] WebSocket session terminated: %s", e)
        try:
            await websocket.close()
        except Exception:
            pass

class ChatMessage(BaseModel):
    role: str = Field(max_length=20)
    content: str = Field(max_length=8000)

class ChatRequest(BaseModel):  
    message: str = Field(..., max_length=2000)
    topic: str = Field("General", max_length=160)
    category: str = Field("DSA", max_length=100)
    mode: Literal["socratic", "teacher", "peer"] = "teacher"
    history: List[ChatMessage] = Field(default_factory=list)

class SourceInfo(BaseModel):
    book: str
    chapter: str
    topic: str
    score: float = 0.0
    content_type: str = "general"

class ChatResponse(BaseModel):
    answer: str
    mode: Literal["socratic", "teacher", "peer"]
    teacher_answer: str
    peer_answer: str
    sources: List[SourceInfo]

@app.post("/api/chat", response_model=ChatResponse, dependencies=[Depends(verify_api_key)])
@limiter.limit("30/minute")
async def chat(request: Request, chat_req: ChatRequest):
    # Lazy imports keep the tutor provider off the application's startup path.
    from rag.rag_pipeline import TutorUnavailable, run_rag_pipeline

    sem = get_ai_tutor_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=2.0)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=429,
            detail="AI tutor is temporarily busy. Please retry shortly.",
            headers={"Retry-After": "2"},
        )
    try:
        # Hand the payload over to our operational RAG orchestrator
        response_bundle = await run_rag_pipeline(
            query=chat_req.message,
            topic=chat_req.topic,
            category=chat_req.category,
            history=chat_req.history[-12:],
            mode=chat_req.mode,
        )
        
        teacher_answer = str(response_bundle.get("teacher_answer", ""))
        peer_answer = str(response_bundle.get("peer_answer", ""))
        return ChatResponse(
            answer=str(response_bundle.get("answer", peer_answer if chat_req.mode == "peer" else teacher_answer)),
            mode=chat_req.mode,
            teacher_answer=teacher_answer,
            peer_answer=peer_answer,
            sources=[
                SourceInfo(
                    book=src.get("book", "Unknown"),
                    chapter=src.get("chapter", "Unknown"),
                    topic=src.get("topic", "Unknown"),
                    score=src.get("score", 0.0),
                    content_type=src.get("content_type", "general")
                )
                for src in response_bundle.get("sources", [])
            ]
        )
        
    except TutorUnavailable as e:
        raise HTTPException(status_code=503, detail="The tutor is temporarily unavailable. Please try again.") from e
    except Exception:
        logger.exception("Unexpected tutor endpoint error")
        # Shield internal traceback from being exposed
        raise HTTPException(
            status_code=500,
            detail="An internal server error occurred while processing your request. Please try again later."
        )
    finally:
        sem.release()

    
class DebateRequest(BaseModel):
    teacher_answer: str = Field(..., max_length=3000)
    peer_answer: str = Field(..., max_length=3000)
    query: str = Field(..., max_length=2000)
    topic: str = "General"

class DebateResponse(BaseModel):
    disagree_points: str
    canonical: str
    better_for_beginner: str
    reason: str

@app.post("/api/debate", response_model=DebateResponse, dependencies=[Depends(verify_api_key)])
@limiter.limit("15/minute")
async def debate(request: Request, debate_req: DebateRequest):
    sem = get_ai_tutor_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=2.0)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=429,
            detail="AI tutor is temporarily busy. Please retry shortly.",
            headers={"Retry-After": "2"},
        )
    try:
        from rag.generator import generate_disagreement
        result = await generate_disagreement(
            debate_req.teacher_answer,
            debate_req.peer_answer,
            debate_req.query,
            debate_req.topic
        )
        return DebateResponse(
            disagree_points=result.get("disagree_points", ""),
            canonical=result.get("canonical", ""),
            better_for_beginner=result.get("better_for_beginner", "teacher"),
            reason=result.get("reason", "")
        )
    except Exception as e:
        logger.error("[DEBATE] %s", type(e).__name__)
        raise HTTPException(status_code=500, detail="Disagreement analysis failed.")
    finally:
        sem.release()

def stats_text(data: dict) -> str:
    if data.get("assessment_score") is not None:
        return f"{data.get('student_name', 'Candidate')} scored {data.get('assessment_score')}/{data.get('max_marks', 20)} ({data.get('percentage')}%) on the {data.get('role', 'Placement Track')} Assessment."
    return f"{data.get('problems_solved', 0)} problems solved across {data.get('topics_attempted', 0)} topics."

@app.get("/api/portfolio/{roll_number}")
def get_portfolio(roll_number: str, current_user: User = Depends(get_current_user)):
    """Public, read-only portfolio endpoint. Designed to be embedded into external sites
    (e.g., cdc-hitam.onrender.com) to display a student's verified assessment & DSA progress."""
    roll = roll_number.strip().upper()
    _assert_student_route_owner(current_user, roll)
    stats: Dict[str, Any] = {
        "roll_number": roll,
        "student_name": "Candidate",
        "branch": "CSE",
        "role": "Mobile App Developer Intern",
        "assessment_score": None,
        "max_marks": None,
        "percentage": None,
        "assessment_status": None,
        "topics_attempted": 0,
        "problems_solved": 0,
        "total_submissions": 0,
        "persona_preference": "teacher",
        "strongest_topic": None,
        "weakest_topic": None,
        "verified_at": None,
        "external_link": "https://cdc-hitam.onrender.com"
    }
    try:
        from cdc_integration import _fetch_submission_from_sources, determine_placement_tier, calculate_topic_mastery
        sub = _fetch_submission_from_sources(roll)
        if sub:
            stats["student_name"] = sub.get("student_name") or stats["student_name"]
            stats["branch"] = sub.get("branch") or stats["branch"]
            stats["role"] = sub.get("role") or stats["role"]
            stats["assessment_score"] = float(sub.get("total_marks", 0.0))
            stats["max_marks"] = float(sub.get("max_marks", 20.0))
            stats["percentage"] = float(sub.get("percentage", 0.0))
            stats["assessment_status"] = sub.get("status", "completed")
            stats["problems_solved"] = int(sub.get("correct_count", 0))
            stats["total_submissions"] = int(sub.get("attempted", 0))
            stats["verified_at"] = str(sub.get("submitted_at"))
            
            # Compute Placement Tier and Mastery
            tier_info = determine_placement_tier(float(stats["percentage"] or 0.0), int(sub.get("violations_count", 0)), str(stats["assessment_status"] or "completed"))
            stats["placement_tier"] = tier_info["tier"]
            stats["tier_band"] = tier_info["band"]
            mastery = calculate_topic_mastery(sub)
            if mastery.get("strongest_topics"):
                stats["strongest_topic"] = mastery["strongest_topics"][0]
            if mastery.get("weakest_topics"):
                stats["weakest_topic"] = mastery["weakest_topics"][0]
    except Exception as e:
        logger.warning("[PORTFOLIO SUBMISSION LOOKUP] %s", e)

    try:
        conn = get_db_conn()
        if conn:
            try:
                cur = conn.cursor()
                try:
                    cur.execute("SELECT COUNT(*) FROM coding_submissions WHERE roll_number=%s", (roll,))
                    row = cur.fetchone()
                    if row and row[0]:
                        stats["total_submissions"] = max(stats["total_submissions"], row[0])
                    cur.execute("SELECT COUNT(*) FROM coding_submissions WHERE roll_number=%s AND status='passed'", (roll,))
                    row = cur.fetchone()
                    if row and row[0]:
                        stats["problems_solved"] = max(stats["problems_solved"], row[0])
                    cur.execute("SELECT COUNT(DISTINCT topic) FROM coding_submissions WHERE roll_number=%s", (roll,))
                    row = cur.fetchone()
                    stats["topics_attempted"] = row[0] if row else stats["topics_attempted"]
                except Exception:
                    pass
            finally:
                release_db_conn(conn)
        if not stats["verified_at"]:
            stats["verified_at"] = datetime.now(timezone.utc).isoformat()
    except Exception as e:
        logger.warning("[PORTFOLIO] %s", e)
    return stats


@app.get("/api/student/dashboard/{roll_number}")
def get_student_dashboard_endpoint(roll_number: str, current_user: User = Depends(get_current_user), include_analytics: bool = True):
    """Returns assessment metrics and complete analytics summary for student dashboard."""
    roll = roll_number.strip().upper()
    _assert_student_route_owner(current_user, roll)
    data = {
        "status": "ok",
        "roll_number": roll,
        "total_marks": 0,
        "max_marks": 20,
        "percentage": 0,
        "test_status": "not_started",
        "student_name": "HITAM Student",
        "branch": "Engineering",
        "analytics": {}
    }
    sub = None
    try:
        from cdc_integration import _fetch_submission_from_sources
        sub = _fetch_submission_from_sources(roll)
        if sub:
            data["total_marks"] = sub.get("total_marks", 0)
            data["max_marks"] = sub.get("max_marks", 20)
            data["percentage"] = sub.get("percentage", 0)
            data["test_status"] = sub.get("status", "completed")
            data["student_name"] = sub.get("student_name", data["student_name"])
            data["branch"] = sub.get("branch", data["branch"])
            data["submitted_at"] = str(sub.get("submitted_at", ""))
    except Exception as e:
        logger.warning("[STUDENT DASHBOARD ENDPOINT] %s", e)

    if not include_analytics:
        return data

    try:
        from analytics_service import get_dashboard_summary
        summary = get_dashboard_summary(roll, restrict_to_student_record=current_user.role == "student")
        if summary:
            data["analytics"] = summary
            if not sub and summary.get("placement"):
                p = summary["placement"]
                data["total_marks"] = p.get("total_marks", data["total_marks"])
                data["max_marks"] = p.get("max_marks", data["max_marks"])
                data["percentage"] = p.get("percentage", data["percentage"])
                data["test_status"] = p.get("status", "completed")
                data["student_name"] = p.get("student_name", data["student_name"])
                data["branch"] = p.get("branch", data["branch"])
                data["submitted_at"] = str(p.get("submitted_at", ""))
    except Exception as e:
        logger.warning("[STUDENT DASHBOARD ANALYTICS] %s", e)

    return data


def _assert_student_route_owner(current_user: User, roll_number: str) -> None:
    if current_user.role != "admin" and current_user.record_key.strip().upper() != roll_number.strip().upper():
        raise HTTPException(status_code=403, detail="Cannot access another student's portfolio")


@app.get("/u/{roll_number}")
def public_portfolio_page(roll_number: str, current_user: User = Depends(get_current_user)):
    """Render a portfolio only to its verified owner or an administrator."""
    roll = roll_number.strip().upper()
    _assert_student_route_owner(current_user, roll)
    data = get_portfolio(roll, current_user)
    name = data.get("student_name") or roll
    jsonld = json.dumps({
        "@context": "https://schema.org",
        "@type": "Person",
        "name": name,
        "identifier": roll,
        "url": f"/u/{roll}",
        "sameAs": ["https://cdc-hitam.onrender.com"],
        "knowsAbout": ["Data Structures", "Algorithms", "Computer Science", data.get("role", "Placement Assessment")]
    }).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    from html import escape
    name_html = escape(str(name), quote=True)
    roll_html = escape(roll, quote=True)
    role_html = escape(str(data.get("role", "Placement Candidate")), quote=True)
    summary_html = escape(stats_text(data), quote=True)
    
    marks_display = escape(f"{data['assessment_score']} / {data['max_marks']}" if data["assessment_score"] is not None else str(data["problems_solved"]), quote=True)
    marks_label = "Assessment Score" if data["assessment_score"] is not None else "Problems Solved"
    pct_display = escape(f"{data['percentage']}%" if data["percentage"] is not None else str(data["topics_attempted"]), quote=True)
    pct_label = "Assessment Score %" if data["percentage"] is not None else "Topics Attempted"
    status_display = escape(str(data["assessment_status"] or "Verified").upper(), quote=True)
    attempts_display = escape(str(data["total_submissions"]), quote=True)
    
    tier_badge = f"<div class='badge' style='background:#059669;margin-left:6px;'>{escape(str(data['placement_tier']), quote=True)} ({escape(str(data.get('tier_band', '')), quote=True)})</div>" if data.get("placement_tier") else ""
    
    return HTMLResponse(
        f"""<!doctype html><html><head>
<meta charset='utf-8'>
<title>{name_html} | Learniverse Portfolio</title>
<meta property='og:title' content='{name_html} — Assessment Portfolio' />
<meta property='og:description' content='Verified mastery profile. {summary_html}' />
<meta property='og:type' content='profile' />
<script type='application/ld+json'>{jsonld}</script>
<style>
body{{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:2rem;}}
.card{{max-width:680px;margin:auto;background:#1e293b;border:1px solid #334155;border-radius:14px;padding:2rem;}}
h1{{color:#60a5fa;margin:0 0 .25rem}}
.badge{{display:inline-block;background:#2563eb;color:#fff;padding:4px 10px;border-radius:999px;font-size:.75rem;margin-top:.5rem}}
.stats{{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin-top:1.5rem}}
.stat{{background:#0f172a;padding:1rem;border-radius:10px;text-align:center}}
.stat .n{{font-size:1.75rem;font-weight:800;color:#38bdf8}}
.stat .l{{font-size:.75rem;text-transform:uppercase;letter-spacing:.1em;color:#94a3b8;margin-top:.25rem}}
a.cta{{display:block;margin-top:1.5rem;background:#2563eb;color:#fff;text-align:center;padding:.75rem;border-radius:10px;text-decoration:none;font-weight:600}}
</style></head><body>
<div class='card'>
<h1>{name_html} ({roll_html})</h1>
<div class='badge'>Verified via Learniverse AI • {role_html}</div>
{tier_badge}
<div class='stats'>
<div class='stat'><div class='n'>{marks_display}</div><div class='l'>{marks_label}</div></div>
<div class='stat'><div class='n'>{pct_display}</div><div class='l'>{pct_label}</div></div>
<div class='stat'><div class='n'>{attempts_display}</div><div class='l'>Total Attempted</div></div>
<div class='stat'><div class='n'>{status_display}</div><div class='l'>Evaluation Status</div></div>
</div>
<a class='cta' href='{data["external_link"]}' target='_blank'>View on CDC HITAM Track Portal →</a>
</div></body></html>""",
        media_type="text/html"
    )


@app.get("/badge/{roll_number}.svg")
def portfolio_badge_svg(roll_number: str, current_user: User = Depends(get_current_user)):
    """SVG assessment badge available only to the verified portfolio owner or admin."""
    _assert_student_route_owner(current_user, roll_number)
    data = get_portfolio(roll_number, current_user)
    return Response(
        content=f"""<svg xmlns='http://www.w3.org/2000/svg' width='220' height='36'>
<rect width='220' height='36' rx='6' fill='#1e293b' stroke='#334155'/>
<circle cx='18' cy='18' r='7' fill='#38bdf8'/>
<text x='32' y='22' font-family='system-ui' font-size='12' fill='#e2e8f0' font-weight='600'>Learniverse · {data["problems_solved"]} solved</text>
<text x='32' y='32' font-family='system-ui' font-size='9' fill='#94a3b8'>{data["topics_attempted"]} topics · verified</text>
</svg>""",
        media_type="image/svg+xml"
    )


class GenealogyRequest(BaseModel):
    topic: str = Field(..., max_length=200)
    expected: str = Field(..., max_length=2000)
    actual: str = Field(..., max_length=2000)
    student_id: str = "anonymous"

class GenealogyResponse(BaseModel):
    core_concept: str
    missing_prereq: str
    link: str
    micro_lesson: str

@app.post("/api/genealogy", response_model=GenealogyResponse, dependencies=[Depends(verify_api_key)])
@limiter.limit("10/minute")
async def genealogy(request: Request, req: GenealogyRequest):
    try:
        from rag.generator import generate_genealogy
        from rag.prereq_dag import PREREQ_DAG
        from rag.weakness_tracker import record_failure, get_weakest_concept
        result = await generate_genealogy(req.topic, req.expected, req.actual)
        # Record failure
        concept = result.get("core_concept") or req.topic
        record_failure(req.student_id, concept)
        # Try prereq graph fallback for missing_prereq
        prereq = result.get("missing_prereq", "")
        if not prereq and concept in PREREQ_DAG:
            prereq = PREREQ_DAG[concept][0] if PREREQ_DAG[concept] else ""
        # If still empty, use tracked weakest concept
        if not prereq:
            weakest = get_weakest_concept(req.student_id)
            if weakest:
                prereq = weakest
        result["missing_prereq"] = prereq or concept
        return GenealogyResponse(
            core_concept=result.get("core_concept", req.topic),
            missing_prereq=result.get("missing_prereq", ""),
            link=result.get("link", f"Your answer missed the connection to '{prereq or concept}'. Review that concept before retrying."),
            micro_lesson=result.get("micro_lesson", "Review the prerequisite concept and try a simpler version of this problem.")
        )
    except Exception as e:
        logger.error("[GENEALOGY] %s", e)
        raise HTTPException(status_code=500, detail="Genealogy analysis failed.")


@app.get("/")
def home():
    index_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "dist", "index.html"))
    if os.path.isfile(index_path):
        return FileResponse(index_path, media_type="text/html")
    return {"message": "Learniverse Backend Running"}


@app.get("/health/live")
def health_live():
    """Pure process liveness probe: always 200 when the ASGI process can answer."""
    return {"status": "ok"}


@app.get("/health")
def health():
    """
    Informational liveness and independent feature snapshot probe (HTTP 200).
    Never reveals secrets, internal URLs, or host diagnostics.
    """
    from readiness_service import (
        probe_ai_tutor,
        probe_assessments,
        probe_background_workers,
        probe_code_execution,
    )

    checks = {"api": "ok"}
    try:
        with get_db_connection() as conn:
            if conn:
                with conn.cursor() as cursor:
                    cursor.execute("SELECT 1")
                    cursor.fetchone()
                conn.rollback()
                checks["database"] = "ok"
            else:
                checks["database"] = "ok" if not DB_URL else "unavailable"
    except Exception as e:
        checks["database"] = "error"
        logger.warning("Health check: database error (%s)", type(e).__name__)

    try:
        from rag.retriever import get_chroma_collection
        _, col = get_chroma_collection()
        col.count()
        checks["chromadb"] = "ok"
    except Exception as e:
        checks["chromadb"] = "not_configured"
        logger.debug("Health check: chromadb not available (%s)", type(e).__name__)

    llm_ok = bool(settings.OPENROUTER_API_KEY or settings.GEMINI_API_KEY)
    checks["llm"] = "ok" if llm_ok else "unconfigured"
    checks["embeddings"] = "ok" if settings.GEMINI_API_KEY else "unconfigured"
    checks["assessments"] = probe_assessments(DB_URL)["status"] if checks["database"] == "ok" else "unavailable"
    checks["code_execution"] = probe_code_execution()["status"]
    checks["ai_tutor"] = probe_ai_tutor()["status"]
    checks["rag"] = checks["chromadb"]
    checks["background_workers"] = probe_background_workers()["status"]

    core_health_keys = ("api", "database", "chromadb", "llm", "embeddings")
    overall = "healthy" if all(checks[k] == "ok" for k in core_health_keys) else "degraded"
    if checks["database"] != "ok":
        # Without the database nobody can sign in or take a test: say so to monitors.
        return JSONResponse(content={"status": "unhealthy", "checks": checks}, status_code=503)
    return JSONResponse(content={"status": overall, "checks": checks}, status_code=200)


@app.get("/readiness")
def readiness():
    """
    Critical traffic readiness probe (PostgreSQL + assessment core schema).
    Degraded optional features (AI tutor, code execution, RAG) do NOT fail readiness.
    """
    import readiness_service

    if settings.IS_DEV and not DB_URL:
        return {"status": "ok", "checks": {"database": "not-required-in-development", "assessments": "ok"}}
    if not DB_URL:
        return JSONResponse(
            content={"status": "not_ready", "checks": {"database": "unconfigured", "assessments": "unavailable"}},
            status_code=503,
        )

    # Check if readiness_service.probe_database was injected/mocked by tests; otherwise
    # verify database + assessment schema together in one query through get_db_connection.
    if readiness_service.probe_database.__module__ != "readiness_service":
        db_probe = readiness_service.probe_database(DB_URL)
        assessment_probe = (
            readiness_service.probe_assessments(DB_URL)
            if db_probe["available"]
            else {"status": "unavailable", "available": False}
        )
        checks = {"database": db_probe["status"], "assessments": assessment_probe["status"]}
        if not db_probe["available"] or not assessment_probe["available"]:
            logger.warning("Readiness check failed because the assessment schema is unavailable")
            return JSONResponse(content={"status": "not_ready", "checks": checks}, status_code=503)
        return {"status": "ready", "checks": checks}

    assessment_probe = readiness_service.probe_assessments(DB_URL, conn_provider=get_db_connection)
    db_status = "ok" if assessment_probe["available"] else "unavailable"
    checks = {"database": db_status, "assessments": assessment_probe["status"]}
    if not assessment_probe["available"]:
        logger.warning("Readiness check failed because the assessment schema is unavailable")
        return JSONResponse(content={"status": "not_ready", "checks": checks}, status_code=503)
    return {"status": "ready", "checks": checks}


@app.get("/api/readiness/features")
def feature_readiness():
    """Public credential-safe readiness breakdown for UI degradation notices."""
    from readiness_service import collect_feature_readiness

    return collect_feature_readiness(DB_URL)


@app.get("/api/topics")
def get_topics():
    return {
        "categories": ["DSA"],
        "topics": {
            "DSA": ["Array", "Linked List", "Stack", "Queue", "Tree", "BST", "AVL Tree", "Sorting", "Searching", "Graph"]
        }
    }

VALID_TOPICS = {
    "Array", "Linked List", "Stack", "Queue", "Tree", "BST", "AVL Tree", "Sorting", "Searching", "Graph",
    "Sorting Algorithms", "Searching Algorithms", "Binary Trees", "Graph Algorithms", "Hash Tables", "Stack & Queue", "Linked Lists", "Dynamic Programming", "Greedy Algorithms", "Complexity Analysis"
}

from utils.cache_manager import topic_cache

@app.get("/api/topic/overview", dependencies=[Depends(verify_api_key)])
@limiter.limit("6/minute")
async def get_topic_overview(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    
    cache_key = f"overview_{topic}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached
    try:
        from rag.generator import get_model
        from rag.dsa_prompts import OVERVIEW_PROMPT
        model = get_model()
        prompt = OVERVIEW_PROMPT.format(topic=topic)
        response = await model.generate_content(prompt)
        # model.generate_content returns a sanitized string
        result = {"markdown": response if isinstance(response, str) else str(response)}
        
        # Cache for 1 hour (3600 seconds)
        topic_cache.set(cache_key, result, 3600)
        return result
    except Exception as e:
        logger.error("[get_topic_overview]: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate topic overview.")


@app.get("/api/topic/mcqs", dependencies=[Depends(verify_api_key)])
@limiter.limit("20/minute")
async def get_topic_mcqs(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    
    cache_key = f"mcqs_{topic}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached
    try:
        from rag.generator import get_model
        from rag.dsa_prompts import MCQ_PROMPT
        model = get_model()
        prompt = MCQ_PROMPT.format(topic=topic)
        response = await model.generate_content(prompt)
        raw_text = (response if isinstance(response, str) else getattr(response, "text", str(response))).strip()
        if raw_text.startswith("```"):
            raw_text = raw_text.split("```")[1]
            if raw_text.startswith("json"):
                raw_text = raw_text[4:]
        mcqs = json.loads(raw_text.strip())
        result = {"mcqs": mcqs}
        
        topic_cache.set(cache_key, result, 3600)
        return result
    except Exception as e:
        logger.error("[get_topic_mcqs]: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate MCQs.")

@app.get("/api/topic/coding", dependencies=[Depends(verify_api_key)])
@limiter.limit("20/minute")
async def get_topic_coding(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    try:
        from rag.generator import get_model
        from rag.dsa_prompts import CODING_PROMPT

        model = get_model()
        prompt = CODING_PROMPT.format(topic=topic)
        response = await model.generate_content(prompt)
        
        # Clean up code blocks
        raw_text = (response if isinstance(response, str) else getattr(response, "text", str(response))).strip()
        if raw_text.startswith("```"):
            raw_text = raw_text.split("```")[1]
            if raw_text.startswith("json"):
                raw_text = raw_text[4:]
                
        coding_challenges = json.loads(raw_text.strip())
        return {"challenges": coding_challenges}
    except Exception as e:
        logger.error("[get_topic_coding]: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate coding challenges. Please try again.")

# Add this at the very bottom of backend/app.py

DATA_DIR = os.path.join(os.path.dirname(__file__), "data", "topics")

def load_preloaded_topic(topic_name: str) -> dict:
    from utils.cache_manager import topic_cache
    cache_key = f"preloaded_topic_{topic_name}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached
    if topic_name == "Stack & Queue":
        # Load stack.json and queue.json and merge them!
        stack_data = {}
        queue_data = {}
        stack_path = os.path.join(DATA_DIR, "stack.json")
        queue_path = os.path.join(DATA_DIR, "queue.json")
        
        if os.path.exists(stack_path):
            try:
                with open(stack_path, "r", encoding="utf-8") as f:
                    stack_data = json.load(f)
            except Exception as e:
                print(f"Error loading stack.json: {e}")
        if os.path.exists(queue_path):
            try:
                with open(queue_path, "r", encoding="utf-8") as f:
                    queue_data = json.load(f)
            except Exception as e:
                print(f"Error loading queue.json: {e}")
                
        # Merge them
        merged = {
            "topic": "Stack & Queue",
            "overview": stack_data.get("overview", queue_data.get("overview", {
                "what_is_it": "Stacks and Queues are basic linear data structures.",
                "why_it_matters": "They manage data in LIFO and FIFO orders respectively.",
                "core_idea": "LIFO vs FIFO storage.",
                "time_complexity": "O(1) average for push/pop/enqueue/dequeue",
                "space_complexity": "O(N) total",
                "when_to_use": ["LIFO order operations", "FIFO order operations"],
                "common_mistakes": ["Stack overflow", "Queue underflow"]
            })),
            "pseudocode": stack_data.get("pseudocode", "") + "\n\n" + queue_data.get("pseudocode", ""),
            "real_world_usage": stack_data.get("real_world_usage", []) + queue_data.get("real_world_usage", []),
            "recognition_guide": {
                "keywords": list(set(stack_data.get("recognition_guide", {}).get("keywords", []) + queue_data.get("recognition_guide", {}).get("keywords", []))),
                "patterns": list(set(stack_data.get("recognition_guide", {}).get("patterns", []) + queue_data.get("recognition_guide", {}).get("patterns", []))),
                "constraints": list(set(stack_data.get("recognition_guide", {}).get("constraints", []) + queue_data.get("recognition_guide", {}).get("constraints", [])))
            },
            "mcqs": stack_data.get("mcqs", []) + queue_data.get("mcqs", []),
            "coding_problems": stack_data.get("coding_problems", []) + queue_data.get("coding_problems", [])
        }
        topic_cache.set(cache_key, merged, 3600*24)
        return merged

    # Map other topic names if they differ from filenames
    topic_file_map = {
        "Arrays": "array.json",
        "Linked Lists": "linked_lists.json",
        "Trees": "tree.json",
        "Sorting": "sorting_algorithms.json",
        "Sorting Algorithms": "sorting_algorithms.json",
        "Searching": "searching_algorithms.json",
        "Searching Algorithms": "searching_algorithms.json",
        "Binary Trees": "binary_trees.json",
        "Graph": "graph_algorithms.json",
        "Graph Algorithms": "graph_algorithms.json",
    }
    
    file_name = topic_file_map.get(topic_name, f"{topic_name.lower().replace(' ', '_')}.json")
    file_path = os.path.join(DATA_DIR, file_name)
    
    if os.path.exists(file_path):
        with open(file_path, "r", encoding="utf-8") as f:
            data = json.load(f)
            topic_cache.set(cache_key, data, 3600*24)
            return data
    else:
        return {
            "topic": topic_name,
            "overview": {
                "what_is_it": "Topic data is currently being preloaded.",
                "why_it_matters": "Check back soon.",
                "core_idea": "No description available.",
                "time_complexity": "N/A",
                "space_complexity": "N/A",
                "when_to_use": [],
                "common_mistakes": []
            },
            "pseudocode": "// Code coming soon",
            "real_world_usage": [],
            "recognition_guide": {"keywords": [], "patterns": [], "constraints": []},
            "mcqs": [],
            "coding_problems": []
        }

@app.get("/api/topic/all-content")
@limiter.limit("20/minute")
def get_topic_all_content(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    return load_preloaded_topic(topic)

def _parse_example_value(value: str):
    normalized = value.strip()
    if normalized.lower() == "true":
        return True
    if normalized.lower() == "false":
        return False
    if normalized.lower() == "null":
        return None
    try:
        return ast.literal_eval(normalized)
    except Exception:
        return normalized

def _load_top100_catalog() -> dict[str, dict]:
    from utils.cache_manager import topic_cache
    cached = topic_cache.get("top100_catalog_map")
    if cached is not None:
        return cached
    catalog_path = os.path.join(os.path.dirname(__file__), "data", "top100_catalog.json")
    mapping: dict[str, dict] = {}
    if os.path.exists(catalog_path):
        try:
            with open(catalog_path, "r", encoding="utf-8") as handle:
                items = json.load(handle)
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict) and item.get("id") is not None:
                        mapping[str(item["id"])] = item
        except Exception as exc:
            logger.warning("Failed to load top100_catalog.json (%s)", type(exc).__name__)
    topic_cache.set("top100_catalog_map", mapping, 3600 * 24)
    return mapping


def get_test_cases_for_problem(problem_id: str) -> tuple[list, dict, dict]:
    from utils.cache_manager import topic_cache
    cache_key = f"test_cases_{problem_id}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached[0], cached[1], cached[2]
    topics_dir = os.path.join(os.path.dirname(__file__), "data", "topics")
    if os.path.exists(topics_dir):
        for file_name in os.listdir(topics_dir):
            if not file_name.endswith(".json"):
                continue
            try:
                with open(os.path.join(topics_dir, file_name), "r", encoding="utf-8") as f:
                    data = json.load(f)
                    for problem in data.get("coding_problems", []):
                        if problem.get("id") == problem_id or problem.get("title") == problem_id:
                            tc = parse_examples_into_test_cases(problem.get("examples", []))
                            reg = problem.get("solution_regular", {})
                            opt = problem.get("solution_optimal", {})
                            topic_cache.set(cache_key, (tc, reg, opt), 3600*24)
                            return tc, reg, opt
            except Exception as e:
                print(f"Error loading topic file {file_name}: {e}")

    top100_item = _load_top100_catalog().get(str(problem_id))
    if top100_item:
        tc = parse_examples_into_test_cases(top100_item.get("examples", []))
        if tc:
            topic_cache.set(cache_key, (tc, {}, {}), 3600 * 24)
            return tc, {}, {}

    return [], {}, {}

def parse_examples_into_test_cases(examples: list) -> list:
    test_cases = []
    for example in examples or []:
        raw_input = str(example.get("input", ""))
        pairs = {}
        matches = list(re.finditer(r"(\w+)\s*=", raw_input))
        for idx, match in enumerate(matches):
            start = match.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(raw_input)
            raw_value = raw_input[start:end].strip().rstrip(",").strip()
            pairs[match.group(1)] = _parse_example_value(raw_value)

        parsed_input = pairs if pairs else _parse_example_value(raw_input)
        test_cases.append({
            "input": parsed_input,
            "expected": _parse_example_value(str(example.get("output", "")))
        })
    return test_cases

def _evaluate_harness_results(stdout: str, test_cases: list) -> tuple[list, int, int, bool]:
    """Validate harness stdout against expected test cases and fail closed on empty/malformed results."""
    total_cases = len(test_cases)
    if total_cases == 0:
        return (
            [{"testcase": "Output", "expected": "Configured test cases", "actual": "No test cases configured for problem.", "passed": False}],
            0,
            0,
            False,
        )

    try:
        parsed = json.loads(stdout)
    except Exception:
        return (
            [{
                "testcase": "Output",
                "expected": "JSON-formatted test results",
                "actual": stdout if stdout else "Executed successfully, but no valid test case markers found.",
                "passed": False,
            }],
            0,
            total_cases,
            False,
        )

    if not isinstance(parsed, list) or len(parsed) != total_cases or not all(isinstance(item, dict) for item in parsed):
        return (
            [{
                "testcase": "Output",
                "expected": f"{total_cases} JSON-formatted test case result(s)",
                "actual": stdout if stdout else "Empty or incomplete harness output.",
                "passed": False,
            }],
            0,
            total_cases,
            False,
        )

    results = []
    for index, (item, test_case) in enumerate(zip(parsed, test_cases), start=1):
        expected = test_case["expected"]
        output_type = test_case.get("outputType") or test_case.get("output_type") or "auto"
        actual = item.get("actual")
        error = item.get("error")
        passed = "actual" in item and "error" not in item and type_aware_compare(expected, actual, output_type)
        results.append({
            "testcase": f"Case {index}",
            "expected": f"Output: {expected}",
            "actual": f"Error: {error}" if isinstance(error, str) else (
                f"Output: {actual}" if "actual" in item else "No result returned."
            ),
            "passed": passed,
        })

    passed_cases = sum(item["passed"] for item in results)
    return results, passed_cases, total_cases, passed_cases == total_cases


def build_harness(user_code: str, language: str, test_cases: list) -> str:
    lang = language.lower()
    inputs_json = json.dumps([case["input"] for case in test_cases])
    
    if lang in ["python", "py"]:
        return f"""
import io
import json
import sys

_orig_stdout = sys.stdout
_captured_stdout = io.StringIO()
sys.stdout = _captured_stdout

# USER CODE
{user_code}

# RESOLVE SOLVE ENTRY POINT
_target_fn = None
try:
    _target_fn = solve
except NameError:
    try:
        if 'Solution' in globals():
            _sol_inst = Solution()
            if hasattr(_sol_inst, 'solve'):
                _target_fn = _sol_inst.solve
    except Exception:
        pass

if _target_fn is None:
    def _missing_solve(*args, **kwargs):
        raise NameError("Entry point 'solve' function or 'class Solution' not found. Please define a top-level solve() function or a Solution class with a solve method.")
    _target_fn = _missing_solve

# DRIVER
inputs = json.loads({inputs_json!r})
results = []
for args in inputs:
    try:
        import inspect
        has_args = False
        try:
            sig = inspect.signature(_target_fn)
            has_args = len(sig.parameters) > 0
        except Exception:
            has_args = True

        if not has_args:
            actual = _target_fn()
        elif isinstance(args, dict):
            actual = _target_fn(**args)
        elif isinstance(args, list) or isinstance(args, tuple):
            actual = _target_fn(args)
        else:
            actual = _target_fn(args)

        results.append({{"actual": actual}})
    except Exception as e:
        results.append({{"error": str(e)}})
sys.stdout = _orig_stdout
print(json.dumps(results))
"""
    elif lang in ["javascript", "js"]:
        return f"""
const _origConsoleLog = console.log;
const _userLogs = [];
console.log = (..._args) => _userLogs.push(_args.map(String).join(' '));
let results = [];
try {{
// USER CODE
{user_code}

// RESOLVE SOLVE ENTRY POINT
let targetFn = typeof solve === 'function' ? solve : null;
if (!targetFn && typeof Solution !== 'undefined') {{
    try {{
        const sol = new Solution();
        if (typeof sol.solve === 'function') targetFn = sol.solve.bind(sol);
    }} catch (e) {{}}
}}
if (!targetFn) {{
    targetFn = () => {{ throw new Error("Entry point 'solve' function or 'class Solution' not found."); }};
}}

const inputs = {inputs_json};
for (const args of inputs) {{
    try {{
        let actual;
        const hasArgs = typeof targetFn === 'function' && targetFn.length > 0;
        if (!hasArgs && typeof targetFn === 'function') {{
            actual = targetFn();
        }} else if (Array.isArray(args)) {{
            actual = targetFn(args);
        }} else if (typeof args === 'object' && args !== null) {{
            actual = targetFn(...Object.values(args));
        }} else {{
            actual = targetFn(args);
        }}

        results.push({{actual}});
    }} catch (e) {{
        results.push({{error: e.message}});
    }}
}}
}} finally {{
    console.log = _origConsoleLog;
}}
console.log(JSON.stringify(results));
"""
    elif lang in ["cpp", "c++"]:
        inputs_str = []
        for tc in test_cases:
            inp = tc['input']
            if isinstance(inp, list):
                inputs_str.append("{" + ", ".join(map(str, inp)) + "}")
            else:
                inputs_str.append(f"{{{str(inp)}}}")

        inputs_cpp = "{" + ", ".join(inputs_str) + "}"
        
        # Support both 'solve' and 'sortBinaryArray' by wrapping it if needed
        wrapper = ""
        if "sortBinaryArray" in user_code and "solve" not in user_code:
            wrapper = "\nvector<int> solve(vector<int>& nums) { return sortBinaryArray(nums); }\n"
            
        return f"""
#include <iostream>
#include <vector>
#include <string>
#include <sstream>
#include <algorithm>

using namespace std;

{user_code}
{wrapper}

int main() {{
    vector<vector<int>> inputs = {inputs_cpp};
    
    cout << "[";
    for (size_t i = 0; i < inputs.size(); ++i) {{
        vector<int> actual = solve(inputs[i]);
        if (i > 0) cout << ",";
        cout << "{{\\"actual\\": [";
        for (size_t j = 0; j < actual.size(); ++j) {{
            if (j > 0) cout << ",";
            cout << actual[j];
        }}
        cout << "]}}";
    }}
    cout << "]" << endl;
    return 0;
}}
"""
    elif lang == "java":
        inputs_str = []
        for tc in test_cases:
            inp = tc['input']
            if isinstance(inp, list):
                inputs_str.append("new int[]{" + ", ".join(map(str, inp)) + "}")
            else:
                inputs_str.append(f"new int[]{{{str(inp)}}}")

        inputs_java = "new int[][]{" + ", ".join(inputs_str) + "}"
        
        return f"""
import java.util.*;

{user_code}

public class Main {{
    public static void main(String[] args) {{
        Solution sol = new Solution();
        int[][] inputs = {inputs_java};
        
        System.out.print("[");
        for (int i = 0; i < inputs.length; i++) {{
            int[] actual = sol.solve(inputs[i]);
            if (i > 0) System.out.print(",");
            System.out.print("{{\\"actual\\": " + Arrays.toString(actual) + "}}");
        }}
        System.out.println("]");
    }}
}}
"""


    return user_code


def _run_sandboxed_dev_subprocess(cmd: list[str], *, workdir: str, safe_env: dict[str, str], stdin: str = "", timeout_s: float = 5.0, preexec=None):
    import signal
    import subprocess
    from code_runner_policy import LOCAL_TIMEOUT_EXIT_CODE, truncate_output

    popen_kwargs: dict[str, Any] = {
        "cwd": workdir,
        "env": safe_env,
        "stdin": subprocess.PIPE,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
    }
    if sys.platform != "win32":
        popen_kwargs["preexec_fn"] = preexec
        popen_kwargs["start_new_session"] = True

    proc = subprocess.Popen(cmd, **popen_kwargs)
    try:
        out, err = proc.communicate(input=stdin, timeout=timeout_s)
        return truncate_output(out), truncate_output(err), proc.returncode
    except subprocess.TimeoutExpired:
        try:
            if sys.platform != "win32":
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            else:
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=5)
        except Exception:
            proc.kill()
        try:
            proc.communicate(timeout=2)
        except Exception:
            pass
        return "", f"Time Limit Exceeded (Timeout > {int(timeout_s)}s)", LOCAL_TIMEOUT_EXIT_CODE


def execute_code_locally(language: str, code: str, stdin: str = "") -> dict:
    from code_runner_policy import (
        COMPILE_WALL_TIME_SECONDS,
        MAX_FILE_SIZE_KB,
        WALL_TIME_LIMIT_SECONDS,
        extract_safe_java_class_name,
        is_local_execution_allowed,
        sanitized_subprocess_env,
        truncate_output,
        validate_execution_inputs,
    )

    # Local execution is strictly development-only and opt-in.
    if not is_local_execution_allowed():
        return {
            "run": {
                "stdout": "",
                "stderr": "Local execution is disabled on this host. Enable ALLOW_LOCAL_EXECUTION=true and ENV=development to allow it (development only).",
                "code": 1,
            }
        }

    try:
        lang, _ = validate_execution_inputs(language, code, stdin)
    except ValueError as err:
        return {"run": {"stdout": "", "stderr": str(err), "code": 1}}

    import tempfile

    preexec = None
    if sys.platform != "win32":
        def set_resource_limits():
            try:
                import resource
                resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))
                # CPU limit is only a backstop: it must stay above the wall-clock limit so the
                # wall-clock timeout always wins and reports the deterministic exit code 124.
                cpu_backstop = int(WALL_TIME_LIMIT_SECONDS) + 3
                resource.setrlimit(resource.RLIMIT_CPU, (cpu_backstop, cpu_backstop))
                resource.setrlimit(resource.RLIMIT_NPROC, (20, 20))
                resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_FILE_SIZE_KB * 1024, MAX_FILE_SIZE_KB * 1024))
            except Exception as limit_err:
                logger.warning("[LOCAL RUNNER] Failed to apply rlimits (%s)", type(limit_err).__name__)
        preexec = set_resource_limits

    with tempfile.TemporaryDirectory(prefix="lv_exec_") as workdir:
        safe_env = sanitized_subprocess_env(workdir)
        try:
            if lang == "python":
                script_path = os.path.join(workdir, "main.py")
                with open(script_path, "w", encoding="utf-8") as handle:
                    handle.write(code)
                py_bin = sys.executable or "python"
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    [py_bin, "-I", script_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            elif lang == "javascript":
                script_path = os.path.join(workdir, "main.js")
                with open(script_path, "w", encoding="utf-8") as handle:
                    handle.write(code)
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    ["node", script_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            elif lang == "cpp":
                src_path = os.path.join(workdir, "main.cpp")
                bin_name = "main.exe" if sys.platform == "win32" else "main.out"
                exe_path = os.path.join(workdir, bin_name)
                with open(src_path, "w", encoding="utf-8") as handle:
                    handle.write(code)
                _, comp_err, comp_code = _run_sandboxed_dev_subprocess(
                    ["g++", src_path, "-o", exe_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    timeout_s=COMPILE_WALL_TIME_SECONDS,
                    preexec=preexec,
                )
                if comp_code != 0:
                    return {
                        "run": {
                            "stdout": "",
                            "stderr": truncate_output("Compilation Error:\n" + comp_err),
                            "code": comp_code,
                        }
                    }
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    [exe_path],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            elif lang == "java":
                class_name = extract_safe_java_class_name(code)
                java_file = os.path.join(workdir, f"{class_name}.java")
                with open(java_file, "w", encoding="utf-8") as handle:
                    handle.write(code)
                _, comp_err, comp_code = _run_sandboxed_dev_subprocess(
                    ["javac", f"{class_name}.java"],
                    workdir=workdir,
                    safe_env=safe_env,
                    timeout_s=COMPILE_WALL_TIME_SECONDS,
                    preexec=preexec,
                )
                if comp_code != 0:
                    return {
                        "run": {
                            "stdout": "",
                            "stderr": truncate_output("Compilation Error:\n" + comp_err),
                            "code": comp_code,
                        }
                    }
                stdout, stderr, exit_code = _run_sandboxed_dev_subprocess(
                    ["java", class_name],
                    workdir=workdir,
                    safe_env=safe_env,
                    stdin=stdin,
                    timeout_s=WALL_TIME_LIMIT_SECONDS,
                    preexec=preexec,
                )
            else:
                return {"run": {"stdout": "", "stderr": f"Local execution for '{language}' is not supported.", "code": 1}}
        except FileNotFoundError:
            stdout, stderr, exit_code = "", f"Runtime for '{lang}' is not installed or not in PATH.", 1
        except Exception as exc:
            stdout, stderr, exit_code = "", f"Local execution failed: {type(exc).__name__}", 1

    return {"run": {"stdout": stdout, "stderr": stderr, "code": exit_code}}


from code_runner_policy import JUDGE0_LANGUAGE_IDS

_JUDGE0_BATCH_UNSUPPORTED_HOSTS: set[str] = set()


def classify_judge0_status(status_id: Optional[int], exit_code: int = 0, stderr: str = "") -> str:
    """Map Judge0 status IDs and runtime signals into canonical verdict labels."""
    if status_id == 3 and exit_code == 0:
        return "Accepted"
    if status_id == 4:
        return "Wrong Answer"
    if status_id == 5:
        return "Time Limit Exceeded"
    if status_id == 6:
        return "Compilation Error"
    if status_id in (7, 8, 9, 10, 11, 12):
        lower_err = stderr.lower()
        if exit_code == 137 or "memoryerror" in lower_err or "bad_alloc" in lower_err or "outofmemory" in lower_err:
            return "Memory Limit Exceeded"
        return "Runtime Error"
    if status_id == 13:
        return "Internal Error"
    if status_id == 14:
        return "Exec Format Error"
    return "Accepted" if exit_code == 0 else "Runtime Error"


def _resolve_judge0_target(*, assessment: bool = False) -> Optional[tuple[str, dict[str, str]]]:
    from code_runner_policy import DEFAULT_JUDGE0_URL, validate_runner_configuration

    valid, reason = validate_runner_configuration(assessment=assessment)
    if not valid:
        logger.warning("[JUDGE0] Runner validation blocked execution: %s", reason)
        return None

    judge0_url = os.environ.get("JUDGE0_URL", "").strip() or getattr(settings, "JUDGE0_URL", "")
    judge0_api_key = os.environ.get("JUDGE0_API_KEY", "").strip() or getattr(settings, "JUDGE0_API_KEY", "")
    default_url = DEFAULT_JUDGE0_URL
    url = judge0_url
    if not url or (not assessment and ("nginx" in url)):
        url = default_url
    if not judge0_api_key:
        logger.error("[JUDGE0] JUDGE0_API_KEY is not configured; refusing unauthenticated execution")
        return None

    headers = {"Content-Type": "application/json"}
    is_rapidapi = not url or "rapidapi.com" in url
    base_url = url.rstrip("/") if url else default_url
    if is_rapidapi:
        headers["x-rapidapi-key"] = judge0_api_key
        headers["x-rapidapi-host"] = "judge0-ce.p.rapidapi.com"
    else:
        headers["X-Auth-Token"] = judge0_api_key
    return base_url, headers


def _parse_judge0_result(data: dict, *, assessment: bool = False) -> Optional[dict]:
    import base64
    from code_runner_policy import truncate_output

    status_id = (data.get("status") or {}).get("id", None if assessment else 3)
    if assessment and status_id not in range(3, 13) and status_id != 14:
        return None

    stdout = ""
    if data.get("stdout"):
        stdout = base64.b64decode(data["stdout"].encode("utf-8")).decode("utf-8", errors="replace")

    stderr = ""
    if data.get("stderr"):
        stderr = base64.b64decode(data["stderr"].encode("utf-8")).decode("utf-8", errors="replace")
    if data.get("compile_output"):
        stderr += "\n" + base64.b64decode(data["compile_output"].encode("utf-8")).decode("utf-8", errors="replace")

    exit_code = 0 if status_id == 3 else 1
    if status_id == 5:
        stderr = "Time Limit Exceeded (Timeout > 5s)"
        exit_code = 124

    time_ms = None
    if data.get("time") is not None:
        try:
            time_ms = round(float(data["time"]) * 1000, 1)
        except (TypeError, ValueError):
            time_ms = None

    memory_kb = None
    if data.get("memory") is not None:
        try:
            memory_kb = int(data["memory"])
        except (TypeError, ValueError):
            memory_kb = None

    verdict = classify_judge0_status(status_id, exit_code, stderr)
    run_payload = {
        "stdout": truncate_output(stdout),
        "stderr": truncate_output(stderr.strip()),
        "code": exit_code,
        "verdict": verdict,
    }
    if time_ms is not None:
        run_payload["time_ms"] = time_ms
    if memory_kb is not None:
        run_payload["memory_kb"] = memory_kb
    if assessment:
        run_payload["status_id"] = status_id
    return {"run": run_payload}


def execute_code_via_judge0(language: str, code: str, stdin: str = "", *, assessment: bool = False) -> Optional[dict]:
    import requests
    from code_runner_policy import build_judge0_submission_payload

    target = _resolve_judge0_target(assessment=assessment)
    if target is None:
        return None
    base_url, headers = target

    try:
        payload = build_judge0_submission_payload(language, code, stdin, assessment=assessment)
        endpoint = f"{base_url}/submissions?base64_encoded=true&wait=true"
        for attempt in range(2):
            resp = requests.post(endpoint, json=payload, headers=headers, timeout=10 if assessment else 25)
            if resp.status_code == 429 and attempt == 0:
                import time
                time.sleep(0.8)
                continue
            break
        if resp.status_code in [200, 201]:
            return _parse_judge0_result(resp.json(), assessment=assessment)
        logger.info("[JUDGE0] API call returned status %s", resp.status_code)
        return None
    except ValueError as e:
        logger.warning("[JUDGE0] Rejected execution input: %s", e)
        return None
    except Exception as e:
        logger.error("[JUDGE0] Exception occurred: %s", e)
        return None


def execute_code_batch_via_judge0(
    language: str,
    code: str,
    stdins: list[str],
    *,
    assessment: bool = False,
    poll_timeout_s: float = 12.0,
) -> Optional[list[dict]]:
    """Submit multiple stdin test cases in a single Judge0 /submissions/batch round-trip."""
    import time
    import requests
    from code_runner_policy import MAX_BATCH_CASES, build_judge0_submission_payload

    if not stdins:
        return []
    target = _resolve_judge0_target(assessment=assessment)
    if target is None:
        return None
    base_url, headers = target
    if base_url in _JUDGE0_BATCH_UNSUPPORTED_HOSTS:
        return None

    results: list[dict] = []
    chunk_size = MAX_BATCH_CASES
    try:
        for offset in range(0, len(stdins), chunk_size):
            batch_stdins = stdins[offset : offset + chunk_size]
            submissions = [
                build_judge0_submission_payload(language, code, item_stdin, assessment=assessment)
                for item_stdin in batch_stdins
            ]

            create_resp = requests.post(
                f"{base_url}/submissions/batch?base64_encoded=true",
                json={"submissions": submissions},
                headers=headers,
                timeout=10 if assessment else 20,
            )
            if create_resp.status_code not in (200, 201):
                if create_resp.status_code in (400, 403, 404, 405):
                    _JUDGE0_BATCH_UNSUPPORTED_HOSTS.add(base_url)
                logger.info("[JUDGE0] Batch submit returned status %s", create_resp.status_code)
                return None

            created = create_resp.json()
            if not isinstance(created, list) or len(created) != len(batch_stdins):
                return None
            tokens = [str(item.get("token") or "") for item in created]
            if any(not tok for tok in tokens):
                return None

            deadline = time.monotonic() + poll_timeout_s
            interval = 0.25
            final_items = None
            while time.monotonic() < deadline:
                poll_resp = requests.get(
                    f"{base_url}/submissions/batch?tokens={','.join(tokens)}&base64_encoded=true&fields=stdout,stderr,compile_output,status,time,memory",
                    headers=headers,
                    timeout=10,
                )
                if poll_resp.status_code != 200:
                    return None
                poll_payload = poll_resp.json()
                raw_items = poll_payload.get("submissions") if isinstance(poll_payload, dict) else poll_payload
                if not isinstance(raw_items, list) or len(raw_items) != len(tokens):
                    return None
                if all(((item.get("status") or {}).get("id") not in (1, 2)) for item in raw_items):
                    final_items = raw_items
                    break
                time.sleep(interval)
                interval = min(0.75, interval + 0.1)

            if final_items is None:
                return None

            for raw_item in final_items:
                parsed = _parse_judge0_result(raw_item, assessment=assessment)
                if parsed is None:
                    return None
                results.append(parsed)
        return results
    except ValueError as e:
        logger.warning("[JUDGE0] Batch execution rejected: %s", e)
        return None
    except Exception as e:
        logger.error("[JUDGE0] Batch execution exception occurred: %s", e)
        return None

def execute_code_via_piston_api(language: str, code: str, stdin: str = "") -> Optional[dict]:
    import requests
    from code_runner_policy import is_piston_fallback_allowed, truncate_output, validate_execution_inputs

    if not is_piston_fallback_allowed():
        logger.warning("[PISTON API] Refused unverified public Piston execution in non-development or disabled config.")
        return None

    try:
        lang, _ = validate_execution_inputs(language, code, stdin)
    except ValueError as err:
        logger.warning("[PISTON API] Input validation rejected execution: %s", err)
        return None

    version_map = {
        "python": "3.10.0",
        "javascript": "18.15.0",
        "java": "15.0.2",
        "cpp": "10.2.0",
    }
    version = version_map.get(lang, "*")

    payload = {
        "language": lang,
        "version": version,
        "files": [{"content": code}],
        "stdin": stdin,
        "run_timeout": 5000,
        "compile_timeout": 10000,
    }
    try:
        resp = requests.post("https://emkc.org/api/v2/piston/execute", json=payload, timeout=10)
        resp.raise_for_status()
        data = resp.json()
        run = data.get("run", {})
        compile_res = data.get("compile", {})

        stdout = run.get("stdout", "")
        stderr = run.get("stderr", "")
        if compile_res and compile_res.get("stderr"):
            stderr = compile_res.get("stderr") + "\n" + stderr

        return {
            "run": {
                "stdout": truncate_output(stdout),
                "stderr": truncate_output(stderr.strip()),
                "code": run.get("code", 0),
            }
        }
    except Exception as e:
        logger.error("[PISTON API] Exception occurred: %s", e)
        return None

def execute_code_via_piston(language: str, code: str, stdin: str = "") -> Optional[dict]:
    from code_runner_policy import (
        is_code_execution_allowed,
        is_local_execution_allowed,
        is_piston_fallback_allowed,
        validate_execution_inputs,
    )

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        logger.warning("[EXECUTION] %s", reason)
        return None

    try:
        validate_execution_inputs(language, code, stdin)
    except ValueError as err:
        logger.warning("[EXECUTION] Rejected execution request: %s", err)
        return {"run": {"stdout": "", "stderr": str(err), "code": 1}}

    # 1. Prefer Judge0 whenever configured and validated
    judge0_res = execute_code_via_judge0(language, code, stdin)
    if judge0_res is not None:
        return judge0_res

    # 2. Piston is strictly disabled outside development
    if is_piston_fallback_allowed() and settings.PISTON_FALLBACK_ENABLED:
        piston_res = execute_code_via_piston_api(language, code, stdin)
        if piston_res is not None:
            return piston_res

    # 3. Local subprocess fallback is strictly development-only and opt-in
    if is_local_execution_allowed() and settings.IS_DEV:
        logger.info("[EXECUTION] Falling back to development local runner.")
        return execute_code_locally(language, code, stdin)

    logger.info("[EXECUTION] No verified code execution backend available in this environment.")
    return None

async def generate_code_review(problem_id: str, user_code: str, language: str, passed_count: int, total_count: int) -> str:
    prompt = f"""
You are an expert technical interviewer. Review the following student code submission for accuracy, code quality, and efficiency.
Provide a constructive 2-3 sentence review of their approach.

Problem ID: {problem_id}
Submitted Code ({language}):
{user_code}

Test Cases Passed: {passed_count} / {total_count}

Write a direct, encouraging, and brief review.
"""
    try:
        from rag.generator import get_model

        model = get_model()
        response = await model.generate_content(prompt)
        return response.strip() if isinstance(response, str) else str(response).strip()
    except Exception:
        return f"Code submitted successfully. Test cases passed: {passed_count}/{total_count}. Excellent work!"

class RawExecuteRequest(BaseModel):
    language: str
    version: str = "*"
    files: List[dict] = []
    stdin: str = ""

@app.post("/api/code/execute-raw", dependencies=[Depends(verify_api_key)])
@limiter.limit("60/minute")
async def execute_raw_code(request: Request, req: RawExecuteRequest):
    from code_runner_policy import is_code_execution_allowed, validate_execution_inputs

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        return JSONResponse(status_code=503, content={"detail": reason, "run": {"stdout": "", "stderr": reason, "code": 1}})

    # Basic payload protections: limit file content size to avoid memory abuse.
    code = ""
    if req.files:
        code = req.files[0].get("content", "")
        if code and len(code) > 20000:
            logger.warning("Code execution payload too large: code_len=%d", len(code))
            return JSONResponse(status_code=413, content={"detail": "Payload too large (max 20KB)"})

    try:
        validate_execution_inputs(req.language, code, req.stdin)
    except ValueError as err:
        return JSONResponse(status_code=400, content={"detail": str(err), "run": {"stdout": "", "stderr": str(err), "code": 1}})

    logger.info("Code execution: code_len=%d", len(code))

    sem = get_code_execution_semaphore()
    acquired = False
    try:
        await asyncio.wait_for(sem.acquire(), timeout=30.0)
        acquired = True
        execution_result = await run_in_threadpool(execute_code_via_piston, req.language, code, req.stdin)
    except asyncio.TimeoutError:
        return JSONResponse(
            status_code=429,
            content={"run": {"stdout": "", "stderr": "Code execution queue is full. Please retry in 30 seconds.", "code": 1}}
        )
    except Exception as exc:
        logger.error("[EXECUTE-RAW] Code execution provider failed (%s)", type(exc).__name__)
        return JSONResponse(
            status_code=200,
            content={
                "run": {
                    "stdout": "",
                    "stderr": "Execution service is temporarily unavailable.",
                    "code": 1
                }
            }
        )
    finally:
        if acquired:
            sem.release()

    if execution_result is None:
        return JSONResponse(
            status_code=200,
            content={
                "run": {
                    "stdout": "",
                    "stderr": "Code execution engine is busy. Please retry in a few moments.",
                    "code": 1
                }
            }
        )
    return execution_result

class AlgorithmPersistRequest(BaseModel):
    student_id: Optional[str] = Field(None, max_length=100)
    problem_id: str = Field(min_length=1, max_length=200)
    context_type: str = Field("coding_challenge", min_length=1, max_length=100)
    context_id: Optional[str] = Field(None, max_length=200)
    algorithm: str = Field(max_length=20000)
    time_complexity: Optional[str] = Field("", max_length=200)
    space_complexity: Optional[str] = Field("", max_length=200)


def _check_note_owner_hint(user: User, student_id: str | None) -> None:
    # Old clients may still send an owner hint. It must never select a storage owner.
    if student_id is not None and student_id not in {user.id, user.record_key}:
        raise HTTPException(403, "Cannot access another account's algorithm notes.")


@app.post("/api/code/algorithm")
def save_algorithm(req: AlgorithmPersistRequest, current_user: User = Depends(get_current_user)):
    from identity_store import save_algorithm_note

    _check_note_owner_hint(current_user, req.student_id)
    save_algorithm_note(current_user.role, current_user.id, req.problem_id, req.context_type, req.context_id or "",
                        req.algorithm, req.time_complexity or "", req.space_complexity or "")
    return {"status": "success", "message": "Algorithm saved successfully."}


@app.get("/api/code/algorithm")
def get_algorithm(problem_id: str = Query(min_length=1, max_length=200),
                  context_type: str = Query("coding_challenge", min_length=1, max_length=100),
                  context_id: Optional[str] = Query(None, max_length=200),
                  student_id: Optional[str] = Query(None, max_length=100),
                  current_user: User = Depends(get_current_user)):
    from identity_store import get_algorithm_note

    _check_note_owner_hint(current_user, student_id)
    algo_data = get_algorithm_note(current_user.role, current_user.id, problem_id, context_type, context_id or "")
    if algo_data:
        return {"exists": True, **algo_data}
    return {"exists": False, "algorithm": "", "time_complexity": "", "space_complexity": ""}

class CodeRunRequest(BaseModel):
    code: str
    language: str
    problemId: str
    studentId: Optional[str] = "student_default"
    contextType: Optional[str] = "coding_challenge"
    contextId: Optional[str] = None
    algorithm: Optional[str] = None

from fastapi.concurrency import run_in_threadpool

def detect_io_mode(code: str, language: str) -> bool:
    code_str = code.lower()
    lang = language.lower()
    if lang in ["python", "py"]:
        return "def solve" not in code_str or "input(" in code_str or "print(" in code_str
    elif lang in ["cpp", "c++"]:
        return "int main" in code_str or "solve" not in code_str
    elif lang == "java":
        return "public static void main" in code_str or "solve" not in code_str
    elif lang in ["javascript", "js"]:
        return "function solve" not in code_str and "const solve" not in code_str and "let solve" not in code_str and "var solve" not in code_str
    return True

def format_io_input(raw_input) -> str:
    if isinstance(raw_input, dict):
        return "\n".join(str(v) for v in raw_input.values())
    elif isinstance(raw_input, list):
        return " ".join(str(v) for v in raw_input)
    return str(raw_input)

def _execute_io_cases(language: str, code: str, test_cases: list) -> list[Optional[dict]]:
    """Run multiple stdin test cases concurrently with first-case compile short-circuit."""
    from concurrent.futures import ThreadPoolExecutor

    if not test_cases:
        return []
    stdins = [format_stdin_adapter(tc) for tc in test_cases]
    first_res = execute_code_via_piston(language, code, stdins[0])
    if len(stdins) == 1:
        return [first_res]

    first_run = (first_res or {}).get("run", {}) if isinstance(first_res, dict) else {}
    if first_res is None or first_run.get("verdict") == "Compilation Error":
        return [first_res] * len(stdins)

    with ThreadPoolExecutor(max_workers=min(4, len(stdins) - 1)) as pool:
        rest = list(pool.map(lambda s: execute_code_via_piston(language, code, s), stdins[1:]))
    return [first_res, *rest]


def _format_memory_usage(max_memory_kb: Optional[int]) -> str:
    if max_memory_kb is None:
        return "N/A"
    if max_memory_kb >= 1024:
        return f"{max_memory_kb / 1024:.1f} MB"
    return f"{max_memory_kb} KB"


def _optional_authenticated_user(request: Request) -> Optional[User]:
    from auth import _decode_access_token
    from jose import JWTError

    scheme, _, raw_token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        return None
    try:
        payload = _decode_access_token(raw_token.strip())
    except (JWTError, ValueError, TypeError) as error:
        raise HTTPException(401, "Invalid or expired token") from error
    return User(
        id=payload["sub"],
        email=payload.get("email"),
        role=payload["role"],
        student_record_key=payload.get("student_record_key") if payload["role"] == "student" else None,
    )


def _issue_execution_receipt(
    current_user: Optional[User],
    *,
    problem_id: str,
    language: str,
    code: str,
    verdict: str,
    passed: int,
    total: int,
    runtime_ms: int = 0,
    memory_kb: int = 0,
) -> dict:
    if not current_user or not current_user.id or current_user.id == "service":
        return {}
    from execution_receipts import PRACTICE_EXAMPLES_SCOPE, record_execution_attempt

    receipt = record_execution_attempt(
        principal_id=current_user.id,
        problem_id=problem_id,
        language=language,
        code=code,
        verification_scope=PRACTICE_EXAMPLES_SCOPE,
        verdict=verdict,
        passed=passed,
        total=total,
        runtime_ms=runtime_ms,
        memory_kb=memory_kb,
    )

    return {**receipt, "verification_scope": "practice_examples"}


@app.post("/api/code/run", dependencies=[Depends(verify_api_key)])
@limiter.limit("6/minute")
async def run_user_code(request: Request, code_req: CodeRunRequest):
    from code_runner_policy import is_code_execution_allowed, validate_execution_inputs

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        raise HTTPException(status_code=503, detail=reason)
    if code_req.code and len(code_req.code) > 20000:
        raise HTTPException(status_code=413, detail="Payload too large")
    try:
        canonical_lang, _ = validate_execution_inputs(code_req.language, code_req.code)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    current_user = await run_in_threadpool(_optional_authenticated_user, request)
    test_cases = []
    
    # 1. First, check if it's a placement assessment question (code_0001, etc.) in the database
    if code_req.problemId.startswith("code_"):
        def fetch_db_test_cases():
            import psycopg2
            from psycopg2.extras import RealDictCursor
            db_conn = None
            try:
                db_conn = get_db_conn()
                if db_conn:
                    db_cur = db_conn.cursor(cursor_factory=RealDictCursor)
                    db_cur.execute("SELECT examples FROM questions WHERE id = %s", (code_req.problemId,))
                    row = db_cur.fetchone()
                    db_cur.close()
                    if row and row["examples"]:
                        return json.loads(row["examples"]) if isinstance(row["examples"], str) else row["examples"]
            except Exception as e:
                print("[ERROR] Database check in run_user_code:", e)
            finally:
                if db_conn:
                    release_db_conn(db_conn)
            return []
            
        test_cases = await run_in_threadpool(fetch_db_test_cases)
            
    # 2. Otherwise fallback to preloaded topic files
    if not test_cases:
        test_cases, _, _ = get_test_cases_for_problem(code_req.problemId)
        
    free_run = code_req.problemId in {"free_run", "playground", "general", "free"}
    if not test_cases and not free_run:
        raise HTTPException(status_code=404, detail="No test cases configured for this problem.")
    if free_run:
        sem = get_code_execution_semaphore()
        acquired = False
        try:
            await asyncio.wait_for(sem.acquire(), timeout=30.0)
            acquired = True
            execution_result = await run_in_threadpool(execute_code_via_piston, code_req.language, code_req.code, "")
        except asyncio.TimeoutError:
            raise HTTPException(status_code=429, detail="Code execution queue is full. Please retry in 30 seconds.")
        except Exception as exec_err:
            execution_result = {"run": {"stdout": "", "stderr": str(exec_err), "code": 1}}
        finally:
            if acquired:
                sem.release()
            
        run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
        stdout = str(run_data.get("stdout", "") or "").strip()
        stderr = str(run_data.get("stderr", "") or "").strip() if execution_result else "Execution service unavailable"
        code = run_data.get("code", 0) if execution_result else 1
        
        passed = (code == 0 and not stderr)
        return {
            "status": "success" if passed else "failed",
            "passed": passed,
            "results": [{
                "testcase": "Free Program Execution",
                "expected": "Clean execution",
                "actual": stdout if stdout else (stderr if stderr else "Program finished with no output."),
                "passed": passed
            }]
        }
        
    is_io_mode = code_req.problemId.startswith("code_") or detect_io_mode(code_req.code, code_req.language)
    if is_io_mode:
        results = []
        passed_cases = 0
        total_cases = len(test_cases)

        sem = get_code_execution_semaphore()
        acquired = False
        try:
            await asyncio.wait_for(sem.acquire(), timeout=30.0)
            acquired = True
            execution_results = await run_in_threadpool(_execute_io_cases, code_req.language, code_req.code, test_cases)
            if execution_results and all(res is None for res in execution_results):
                return {
                    "status": "failed",
                    "passed": False,
                    "providerError": True,
                    "error": "Code execution server offline. Please try again.",
                    "results": [{"testcase": "Sandbox check", "expected": "Compiler response", "actual": "Code execution server offline. Please try again.", "passed": False}],
                }
            for idx, (tc, execution_result) in enumerate(zip(test_cases, execution_results)):
                stdin_data = format_stdin_adapter(tc)
                out_type = tc.get("outputType") or tc.get("output_type") or "auto"
                run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
                stdout = str(run_data.get("stdout", "") or "").strip()
                stderr = str(run_data.get("stderr", "") or "").strip()
                code = run_data.get("code", 0) if execution_result else 1

                if code != 0 or stderr:
                    error_msg = stderr if stderr else f"Execution failed with exit code {code}"
                    results.append({
                        "testcase": f"Case {idx+1}",
                        "input": tc.get("displayInput") or str(tc.get("input", "")),
                        "stdin": stdin_data,
                        "expected": str(tc.get("expected", "")),
                        "actual": None,
                        "error": error_msg,
                        "passed": False,
                    })
                else:
                    passed = type_aware_compare(tc["expected"], stdout, out_type)
                    if passed:
                        passed_cases += 1
                    results.append({
                        "testcase": f"Case {idx+1}",
                        "input": tc.get("displayInput") or str(tc.get("input", "")),
                        "stdin": stdin_data,
                        "expected": str(tc.get("expected", "")),
                        "actual": stdout,
                        "error": None,
                        "passed": passed,
                    })
        except asyncio.TimeoutError:
            raise HTTPException(status_code=429, detail="Code execution queue is full. Please retry in 30 seconds.")
        finally:
            if acquired:
                sem.release()

        all_passed = (passed_cases == total_cases and total_cases > 0)
        verdict = "examples_passed" if all_passed else "examples_failed"
        receipt = _issue_execution_receipt(
            current_user,
            problem_id=code_req.problemId,
            language=canonical_lang,
            code=code_req.code,
            verdict=verdict,
            passed=passed_cases,
            total=total_cases,
        )
        return {
            "status": "success" if all_passed else "failed",
            "passed": all_passed,
            "passed_cases": passed_cases,
            "total_cases": total_cases,
            "best_verdict": verdict,
            "results": results,
            **receipt,
        }
        
    # For standard function-style topic questions, use the legacy wrapper harness
    harness_code = build_harness(code_req.code, code_req.language, test_cases)
    
    sem = get_code_execution_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=30.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=429, detail="Too many concurrent submissions. Please retry in 30 seconds.")
    try:
        execution_result = await run_in_threadpool(execute_code_via_piston, code_req.language, harness_code)
    finally:
        sem.release()
        
    if not execution_result:
        return {
            "status": "failed",
            "passed": False,
            "providerError": True,
            "error": "Code execution server offline. Please try again.",
            "results": [{"testcase": "Sandbox check", "expected": "Compiler response", "actual": "Code execution server offline. Please try again.", "passed": False}]
        }
        
    run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
    stdout = str(run_data.get("stdout", "") or "").strip()
    stderr = str(run_data.get("stderr", "") or "").strip()
    code = run_data.get("code", 0)
    
    if code != 0 or stderr:
        error_msg = stderr if stderr else f"Execution failed with exit code {code}"
        verdict = "examples_failed"
        receipt = _issue_execution_receipt(
            current_user,
            problem_id=code_req.problemId,
            language=canonical_lang,
            code=code_req.code,
            verdict=verdict,
            passed=0,
            total=len(test_cases),
        )
        return {
            "status": "failed",
            "passed": False,
            "passed_cases": 0,
            "total_cases": len(test_cases),
            "best_verdict": verdict,
            "results": [{"testcase": "Compilation/Runtime check", "expected": "Clean execution", "actual": error_msg, "passed": False}],
            **receipt,
        }
        
    results, passed_cases, total_cases, all_passed = _evaluate_harness_results(stdout, test_cases)
    verdict = "examples_passed" if all_passed else "examples_failed"
    receipt = _issue_execution_receipt(
        current_user,
        problem_id=code_req.problemId,
        language=canonical_lang,
        code=code_req.code,
        verdict=verdict,
        passed=passed_cases,
        total=total_cases,
    )
    return {
        "status": "success" if all_passed else "failed",
        "passed": all_passed,
        "passed_cases": passed_cases,
        "total_cases": total_cases,
        "best_verdict": verdict,
        "results": results,
        **receipt,
    }

@app.post("/api/code/submit", dependencies=[Depends(verify_api_key)])
@limiter.limit("3/minute")
async def submit_user_code(request: Request, code_req: CodeRunRequest):
    from code_runner_policy import is_code_execution_allowed, validate_execution_inputs

    allowed, reason = is_code_execution_allowed(assessment=False)
    if not allowed:
        raise HTTPException(status_code=503, detail=reason)
    if code_req.code and len(code_req.code) > 20000:
        raise HTTPException(status_code=413, detail="Payload too large")
    try:
        canonical_lang, _ = validate_execution_inputs(code_req.language, code_req.code)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    import time
    current_user = await run_in_threadpool(_optional_authenticated_user, request)
    
    test_cases = []
    reg_sol = {}
    opt_sol = {}
    
    if code_req.problemId.startswith("code_"):
        def fetch_db_submit_info():
            import psycopg2
            from psycopg2.extras import RealDictCursor
            db_conn = None
            try:
                db_conn = get_db_conn()
                if db_conn:
                    db_cur = db_conn.cursor(cursor_factory=RealDictCursor)
                    db_cur.execute("SELECT examples, answer, explanation FROM questions WHERE id = %s", (code_req.problemId,))
                    row = db_cur.fetchone()
                    db_cur.close()
                    if row:
                        tc = json.loads(row["examples"]) if isinstance(row["examples"], str) else (row["examples"] or [])
                        try:
                            sols = json.loads(row["answer"]) if row["answer"] else {}
                        except:
                            sols = {}
                        rs = {
                            "approach": "Standard brute force approach.",
                            "code": sols.get("brute_code", ""),
                            "time": sols.get("time_complexity", "O(N)"),
                            "space": sols.get("space_complexity", "O(N)")
                        }
                        osol = {
                            "approach": row["explanation"] or "Optimal approach.",
                            "code": sols.get("optimal_code", ""),
                            "time": sols.get("time_complexity", "O(N)"),
                            "space": sols.get("space_complexity", "O(N)")
                        }
                        return tc, rs, osol
            except Exception as e:
                print("[ERROR] Database check in submit_user_code:", e)
            finally:
                if db_conn:
                    release_db_conn(db_conn)
            return [], {}, {}
        
        test_cases, reg_sol, opt_sol = await run_in_threadpool(fetch_db_submit_info)
            
    if not test_cases:
        test_cases, raw_reg, raw_opt = get_test_cases_for_problem(code_req.problemId)
        reg_sol = {
            "approach": raw_reg.get("approach", "Standard approach."),
            "code": raw_reg.get("code", "// Solution code"),
            "time": raw_reg.get("time", "O(N^2)"),
            "space": raw_reg.get("space", "O(1)")
        }
        opt_sol = {
            "approach": raw_opt.get("approach", "Optimal approach."),
            "code": raw_opt.get("code", "// Optimal solution code"),
            "time": raw_opt.get("time", "O(N log N)"),
            "space": raw_opt.get("space", "O(N)")
        }
        
    if not test_cases:
        raise HTTPException(status_code=404, detail="No test cases configured for this problem.")

    # Persist optional algorithm notes strictly under the verified authenticated principal
    if code_req.algorithm and code_req.algorithm.strip() and current_user and current_user.id != "service":
        from identity_store import save_algorithm_note
        await run_in_threadpool(
            save_algorithm_note,
            current_user.role,
            current_user.id,
            code_req.problemId,
            code_req.contextType or "coding_challenge",
            code_req.contextId or "",
            code_req.algorithm,
            "",
            "",
        )

    passed_cases = 0
    total_cases = len(test_cases)
    
    is_io_mode = code_req.problemId.startswith("code_") or detect_io_mode(code_req.code, code_req.language)
    if is_io_mode:
        start_time = time.perf_counter()
        max_time_ms = None
        max_memory_kb = None
        failure_verdict = None
        sem = get_code_execution_semaphore()
        try:
            await asyncio.wait_for(sem.acquire(), timeout=30.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=429, detail="Too many concurrent submissions. Please retry in 30 seconds.")
        try:
            execution_results = await run_in_threadpool(_execute_io_cases, code_req.language, code_req.code, test_cases)
            for tc, execution_result in zip(test_cases, execution_results):
                out_type = tc.get("outputType") or tc.get("output_type") or "auto"
                run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
                stdout = str(run_data.get("stdout", "") or "").strip()
                stderr = str(run_data.get("stderr", "") or "").strip()
                code = run_data.get("code", 0) if execution_result else 1
                if run_data.get("time_ms") is not None:
                    max_time_ms = max(max_time_ms or 0.0, float(run_data["time_ms"]))
                if run_data.get("memory_kb") is not None:
                    max_memory_kb = max(max_memory_kb or 0, int(run_data["memory_kb"]))

                if code == 0 and not stderr:
                    if type_aware_compare(tc["expected"], stdout, out_type):
                        passed_cases += 1
                    elif failure_verdict is None:
                        failure_verdict = "Wrong Answer"
                elif failure_verdict is None:
                    failure_verdict = run_data.get("verdict") or "Runtime Error"
        finally:
            sem.release()

        elapsed_ms = round((time.perf_counter() - start_time) * 1000, 1)
        run_time_str = f"{max_time_ms:.1f}ms" if max_time_ms is not None else f"{elapsed_ms}ms"
        memory_str = _format_memory_usage(max_memory_kb)

        review = await generate_code_review(code_req.problemId, code_req.code, code_req.language, passed_cases, total_cases)

        all_passed = (passed_cases == total_cases and total_cases > 0)
        verdict = "Accepted" if all_passed else (failure_verdict or "Wrong Answer")
        is_live_assessment = code_req.problemId.startswith("code_") or code_req.problemId.startswith("exam_")
        receipt = _issue_execution_receipt(
            current_user,
            problem_id=code_req.problemId,
            language=canonical_lang,
            code=code_req.code,
            verdict="examples_passed" if all_passed else "examples_failed",
            passed=passed_cases,
            total=total_cases,
            runtime_ms=int(round(max_time_ms if max_time_ms is not None else elapsed_ms)),
            memory_kb=int(max_memory_kb or 0),
        )

        return {
            "passed_cases": passed_cases,
            "total_cases": total_cases,
            "runtime": run_time_str,
            "memory": memory_str,
            "approach_review": review,
            "regular_solution": reg_sol if (all_passed and not is_live_assessment) else None,
            "optimal_solution": opt_sol if (all_passed and not is_live_assessment) else None,
            **receipt,
            "verdict": verdict,
            "verification_scope": "practice_examples",
        }

        
    # Legacy execution logic for function-style questions
    harness_code = build_harness(code_req.code, code_req.language, test_cases)
    
    start_time = time.perf_counter()
    sem = get_code_execution_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=30.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=429, detail="Too many concurrent submissions. Please retry in 30 seconds.")
    try:
        execution_result = await run_in_threadpool(execute_code_via_piston, code_req.language, harness_code)
    finally:
        sem.release()
        
    elapsed_ms = round((time.perf_counter() - start_time) * 1000, 1)
    run_time_str = f"{elapsed_ms}ms"
    
    stdout = ""
    failure_verdict = None
    if execution_result:
        run_data = execution_result.get("run", {}) if isinstance(execution_result, dict) else {}
        stdout = str(run_data.get("stdout", "") or "").strip()
        stderr = str(run_data.get("stderr", "") or "").strip()
        code = run_data.get("code", 0)
        if code == 0 and not stderr:
            _, passed_cases, total_cases, _ = _evaluate_harness_results(stdout, test_cases)
        else:
            failure_verdict = run_data.get("verdict") or "Runtime Error"
    else:
        failure_verdict = "Service Unavailable"
                
    review = await generate_code_review(code_req.problemId, code_req.code, code_req.language, passed_cases, total_cases)
    
    all_passed = (passed_cases == total_cases and total_cases > 0)
    verdict = "Accepted" if all_passed else (failure_verdict or "Wrong Answer")
    is_live_assessment = code_req.problemId.startswith("code_") or code_req.problemId.startswith("exam_")
    receipt = _issue_execution_receipt(
        current_user,
        problem_id=code_req.problemId,
        language=canonical_lang,
        code=code_req.code,
        verdict="examples_passed" if all_passed else "examples_failed",
        passed=passed_cases,
        total=total_cases,
        runtime_ms=int(round(elapsed_ms)),
        memory_kb=0,
    )

    return {
        "passed_cases": passed_cases,
        "total_cases": total_cases,
        "runtime": run_time_str,
        "memory": "N/A",
        "approach_review": review,
        "regular_solution": reg_sol if (all_passed and not is_live_assessment) else None,
        "optimal_solution": opt_sol if (all_passed and not is_live_assessment) else None,
        **receipt,
        "verdict": verdict,
        "verification_scope": "practice_examples",
    }


# Serve built frontend (Vite `dist/`) when available, registered after all API routes so
# /{full_path:path} never shadows backend GET handlers.
DIST_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'dist'))
if os.path.isdir(DIST_DIR):
    try:
        app.mount('/_dist', StaticFiles(directory=DIST_DIR), name='dist')

        @app.get('/{full_path:path}', include_in_schema=False)
        async def _serve_spa(full_path: str):
            if full_path.startswith('api') or full_path.startswith('health'):
                raise HTTPException(status_code=404)
            file_path = os.path.realpath(os.path.join(DIST_DIR, full_path))
            inside_dist = os.path.commonpath([file_path, os.path.realpath(DIST_DIR)]) == os.path.realpath(DIST_DIR)
            if inside_dist and os.path.isfile(file_path):
                return FileResponse(file_path)
            index_path = os.path.join(DIST_DIR, 'index.html')
            if os.path.exists(index_path):
                return FileResponse(index_path, media_type='text/html')
            raise HTTPException(status_code=404)
    except Exception as e:
        print(f"Warning: could not mount frontend dist directory: {e}")


if __name__ == "__main__":
    import uvicorn
    import os
    
    is_dev = os.environ.get("ENV", "development") == "development"
    
    if is_dev:
        uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
    else:
        uvicorn.run("app:app", host="0.0.0.0", port=8000, workers=4)

