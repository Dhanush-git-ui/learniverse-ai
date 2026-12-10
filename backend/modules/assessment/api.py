import asyncio
import logging
import os
import json
import random
import re
import csv
import io
from hashlib import sha256
from hmac import compare_digest
import uuid
import sqlite3
import threading
import time as _time
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Response, BackgroundTasks, Query
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from typing import Dict, List, Literal, Optional, Any
from config import settings
from modules.assessment import coding_grader
from decimal import Decimal
from difflib import SequenceMatcher

logger = logging.getLogger("learniverse.assessment")

def check_code_plagiarism(submission_code: str, existing_submissions: List[str]) -> Dict[str, Any]:
    """
    Computes code similarity ratio against other candidate submissions for the same problem.
    Similarity >= 70% is flagged for recruiter / proctor review.
    """
    if not submission_code or len(submission_code.strip()) < 30 or not existing_submissions:
        return {"score": 0.0, "flagged": False, "warning": ""}
    
    clean_sub = re.sub(r'#.*|//.*|/\*[\s\S]*?\*/|\s+', ' ', submission_code).strip()
    max_similarity = 0.0
    
    for other in existing_submissions:
        if not other or len(other.strip()) < 30:
            continue
        clean_other = re.sub(r'#.*|//.*|/\*[\s\S]*?\*/|\s+', ' ', other).strip()
        ratio = SequenceMatcher(None, clean_sub, clean_other).ratio() * 100.0
        if ratio > max_similarity:
            max_similarity = ratio
            
    max_similarity = round(max_similarity, 1)
    flagged = max_similarity >= 70.0
    warning = f"Code similarity: {max_similarity}% (possible plagiarism detected)" if flagged else ""
    return {
        "score": max_similarity,
        "flagged": flagged,
        "warning": warning
    }

def _make_json_serializable(obj):
    """Recursively convert Decimal objects to float/int for psycopg2 Json, sqlite3 and json.dumps compatibility."""
    if isinstance(obj, Decimal):
        return float(obj) if obj % 1 != 0 else int(obj)
    elif isinstance(obj, dict):
        return {k: _make_json_serializable(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_make_json_serializable(v) for v in obj]
    elif isinstance(obj, tuple):
        return tuple(_make_json_serializable(v) for v in obj)
    return obj


def _score_coding_submission(submission, grade=None, marks=0, all_or_nothing=False):
    code = grade["code"] if grade else submission.get("code", "")
    attempted = bool(isinstance(code, str) and code.strip())
    passed = grade["passed_cases"] if grade else 0
    total = grade["total_cases"] if grade else 0
    solved = total > 0 and passed == total
    if all_or_nothing:
        awarded = float(marks) if solved else 0.0
    elif total >= 3 and passed <= 1:
        # Every hidden case has a different answer, so printing a guessed constant can
        # match one of them. One match alone is not evidence of a solution (LV2-022).
        awarded = 0.0
    else:
        awarded = round(float(marks) * passed / total, 2) if total else 0.0
    return attempted, passed, total, solved, awarded


def _score_scenario_submission(answer: Any, question: dict):
    """Score only against explicit machine-checkable rubric signals.

    Legacy prose-only rubrics are left unscored for reviewer grading; answer
    length alone never earns marks.
    """
    text = str(answer or "").casefold()
    attempted = bool(text.strip())
    rubrics = question.get("rubrics") or question.get("rubric") or []
    if isinstance(rubrics, dict):
        rubrics = rubrics.get("criteria", [])
    if not isinstance(rubrics, list) or not rubrics:
        return attempted, 0.0, False, True

    max_marks = 0.0
    awarded = 0.0
    has_machine_rules = False
    has_unscored_criteria = False
    for criterion in rubrics:
        if not isinstance(criterion, dict):
            continue
        try:
            points = max(0.0, float(criterion.get("marks", 0)))
        except (TypeError, ValueError):
            continue
        signals = criterion.get("signals")
        if not isinstance(signals, list) or not signals:
            has_unscored_criteria = True
            continue
        has_machine_rules = True
        normalized_signals = [str(signal).strip().casefold() for signal in signals if str(signal).strip()]
        if normalized_signals:
            max_marks += points
            hits = sum(signal in text for signal in normalized_signals)
            awarded += points * hits / len(normalized_signals)
        else:
            has_unscored_criteria = True

    if not has_machine_rules or max_marks <= 0:
        return attempted, 0.0, False, True
    try:
        question_max = max(0.0, float(question.get("marks", max_marks)))
    except (TypeError, ValueError):
        question_max = max_marks
    awarded = min(awarded, max_marks, question_max)
    return attempted, round(awarded, 2), awarded > 0, has_unscored_criteria


def _existing_submission_result(db, session_id: str):
    """Return a stored result so a retry after a lost response is idempotent."""
    db.execute(
        """
        SELECT total_marks, max_marks, percentage, question_answers, response_payload, status, violations_count
        FROM fixly_test_submissions
        WHERE session_id = %s
        ORDER BY submitted_at DESC
        LIMIT 1;
        """,
        (session_id,),
    )
    submission = db.fetchone()
    if not submission:
        return None

    if submission.get("response_payload"):
        return submission["response_payload"]

    question_answers = submission.get("question_answers") or []
    if isinstance(question_answers, str):
        try:
            question_answers = json.loads(question_answers)
        except (TypeError, ValueError):
            question_answers = []
    report = [
        {
            "id": item.get("question_id"),
            "category": item.get("category"),
            "topic": item.get("topic"),
            "difficulty": item.get("difficulty"),
            "question": item.get("question"),
            "options": item.get("options"),
            "correct_option": item.get("correct_option"),
            "explanation": item.get("explanation", ""),
            "user_answer": item.get("student_answer"),
            "is_correct": bool(item.get("is_correct")),
            "marks_awarded": float(item.get("marks_awarded") or 0),
            "coding_details": None,
            "question_type": item.get("question_type") or (
                "coding" if item.get("category") == "Coding" else
                "scenario" if item.get("category") == "Real-World Scenarios" else "mcq"
            ),
        }
        for item in question_answers
        if isinstance(item, dict)
    ]

    sections = {
        "Aptitude": "aptitude",
        "Verbal": "verbal",
        "Computer_Fundamentals": "comp_fundamentals",
        "Coding": "coding",
    }
    section_scores = {key: 0.0 for key in sections.values()}
    db.execute(
        "SELECT section_name, marks FROM section_results WHERE session_id::text = %s",
        (session_id,),
    )
    for section in db.fetchall() or []:
        score_key = sections.get(section.get("section_name"))
        if score_key:
            section_scores[score_key] = round(float(section.get("marks") or 0), 2)
    section_scores["total"] = round(float(submission.get("total_marks") or 0), 2)
    section_scores["percentage"] = round(float(submission.get("percentage") or 0), 2)
    return {
        "status": "success", "score": section_scores, "report": report,
        "assessment_status": submission.get("status") or "completed",
        "violation_count": submission.get("violations_count") or 0,
    }

def _save_submission_file_backup(record: dict):
    """Fail-proof disk backup for candidate submissions (explicit opt-in / admin recovery only)."""
    if not getattr(settings, "ENABLE_REQUEST_FILE_BACKUPS", False):
        return
    try:
        data_dir = os.path.join(os.path.dirname(__file__), "../../data")
        os.makedirs(data_dir, exist_ok=True)
        json_path = os.path.join(data_dir, "Fixly_Submissions_Live.json")
        
        submissions = []
        if os.path.exists(json_path):
            try:
                with open(json_path, "r", encoding="utf-8") as f:
                    submissions = json.load(f)
            except Exception:
                submissions = []
        
        clean_rec = _make_json_serializable(record)
        roll = str(clean_rec.get("roll_number", "")).strip().upper()
        existing_idx = next((i for i, s in enumerate(submissions) if str(s.get("roll_number", "")).strip().upper() == roll), None) if roll else None
        
        if existing_idx is not None:
            submissions[existing_idx] = clean_rec
        else:
            submissions.append(clean_rec)
            
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(submissions, f, indent=2, ensure_ascii=False)
            
        csv_path = os.path.join(data_dir, "Fixly_Submissions_Live.csv")
        fieldnames = ["id", "session_id", "student_name", "roll_number", "role", "branch", "total_marks", "max_marks", "percentage", "total_questions", "attempted", "correct_count", "wrong_count", "unanswered_count", "violations_count", "status", "submitted_at"]
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
            writer.writeheader()
            for s in submissions:
                writer.writerow(s)

        # Trigger automatic Excel & candidate TXT report generation
        try:
            import sys
            backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
            if backend_dir not in sys.path:
                sys.path.insert(0, backend_dir)
            from modules.assessment import export_results
            export_results.export_to_excel()
        except Exception as _ex:
            print(f"[EXCEL AUTO-EXPORT WARNING] {_ex}")
    except Exception as e:
        print(f"[FILE BACKUP WARNING] {e}")


from modules.identity.auth import User, get_current_user, require_admin, verify_api_key as require_api_key

load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))
load_dotenv()

router = APIRouter(prefix="/api/assessment", dependencies=[Depends(require_api_key)])

MAX_ALLOWED_VIOLATIONS = 3
# A note for the invigilator, not misconduct: it never counts towards the limit.
NO_CAMERA_EVENT = "no_camera"


def counted_events(events) -> list:
    return [event for event in events or [] if event.get("type") != NO_CAMERA_EVENT]
PLACEMENT_TEST_ID = "placement_assessment_v1"
FINAL_ASSESSMENT_STATUSES = {"completed", "auto_submitted", "disqualified"}

DB_URL = os.environ.get("DATABASE_URL")
SQLITE_DB_PATH = os.path.join(os.path.dirname(__file__), "assessment_local.db")

_db_pool = None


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


_RETRYABLE_PG_FRAGMENTS = (
    "ssl connection has been closed",
    "connection is closed",
    "server closed the connection unexpectedly",
    "could not connect to server",
    "ssl syscall error",
    "connection reset by peer",
    "terminating connection due to administrator command",
)

def _is_retryable_pg_error(exc: Exception) -> bool:
    return any(f in str(exc).lower() for f in _RETRYABLE_PG_FRAGMENTS)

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

# ---------------------------------------------------------------------------
# SQLite schema init guard — initialised exactly once per process
# ---------------------------------------------------------------------------
_sqlite_schema_lock = threading.Lock()
_sqlite_schema_initialized = False


def _ping_conn(conn) -> bool:
    if conn.closed != 0:
        return False
    try:
        cur = conn.cursor()
        cur.execute("SELECT 1")
        cur.close()
        return True
    except Exception:
        return False

def _get_pool():
    global _db_pool
    # Read the address when needed, not only once at import, so a changed setting is honoured.
    db_url = os.environ.get("DATABASE_URL") or DB_URL
    if not db_url:
        return None
    try:
        from db_pool import get_pool
        _db_pool = get_pool(db_url)
    except Exception as exc:
        print(f"[DB POOL] PostgreSQL pool unavailable ({type(exc).__name__}).")
        _db_pool = None
    return _db_pool

def _get_live_conn(pool, max_retries: int = 3):
    from psycopg2.pool import PoolError

    deadline = _time.monotonic() + settings.DB_POOL_ACQUIRE_TIMEOUT
    attempts = 0

    while attempts < max_retries:
        try:
            conn = pool.getconn()
        except PoolError as exc:
            remaining = deadline - _time.monotonic()
            if remaining <= 0:
                raise HTTPException(
                    status_code=503,
                    detail="Database is temporarily at capacity",
                    headers={"Retry-After": "1"},
                ) from exc
            _time.sleep(min(0.05, remaining))
            continue
        except Exception as exc:
            attempts += 1
            if attempts >= max_retries:
                raise HTTPException(status_code=503, detail="Assessment database is unavailable") from exc
            continue

        if _ping_conn(conn):
            return conn

        attempts += 1
        try:
            pool.putconn(conn, close=True)
        except Exception:
            pass
    raise HTTPException(status_code=503, detail="Assessment database is unavailable")


# ------------------------------------------------------------
# SQLITE COMPATIBILITY LAYER FOR OFFLINE / LOCAL DEVELOPMENT
# ------------------------------------------------------------

def _init_sqlite_db():
    # Use check_same_thread=False here too; WAL mode survives across connections.
    conn = sqlite3.connect(SQLITE_DB_PATH, check_same_thread=False, timeout=30)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute("PRAGMA busy_timeout=5000;")
    cur.execute("PRAGMA synchronous=NORMAL;")

    cur.execute("""
        CREATE TABLE IF NOT EXISTS questions (
            id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            question_type TEXT DEFAULT 'mcq',
            topic TEXT NOT NULL,
            subtopic TEXT,
            difficulty TEXT NOT NULL,
            question TEXT NOT NULL,
            options TEXT,
            correct_option TEXT,
            answer TEXT,
            explanation TEXT,
            marks INT DEFAULT 1,
            negative_marks REAL DEFAULT 0,
            time_limit INT DEFAULT 120,
            estimated_time INT DEFAULT 90,
            blooms_level TEXT DEFAULT 'Understand',
            tags TEXT DEFAULT '[]',
            generator_version TEXT DEFAULT 'v2.0',
            examples TEXT
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS test_sessions (
            session_id TEXT PRIMARY KEY,
            test_id TEXT DEFAULT 'placement_assessment_v1',
            student_roll_number TEXT NOT NULL,
            student_name TEXT DEFAULT 'Student',
            branch TEXT DEFAULT 'CSE',
            year TEXT DEFAULT '4th Year',
            start_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            deadline_at TIMESTAMP,
            end_time TIMESTAMP,
            status TEXT DEFAULT 'started',
            total_questions INT DEFAULT 62,
            attempted INT DEFAULT 0,
            correct INT DEFAULT 0,
            wrong INT DEFAULT 0,
            unanswered INT DEFAULT 62,
            total_marks REAL DEFAULT 0.00,
            percentage REAL DEFAULT 0.00,
            time_taken INT DEFAULT 0,
            tab_switch_count INT DEFAULT 0,
            fullscreen_exit_count INT DEFAULT 0,
            copy_attempts INT DEFAULT 0,
            suspicious_events TEXT DEFAULT '[]',
            suspicion_score REAL DEFAULT 0.00,
            ip_address TEXT DEFAULT '127.0.0.1',
            browser TEXT DEFAULT 'Web Browser',
            device TEXT DEFAULT 'Desktop',
            questions TEXT DEFAULT '[]',
            answers TEXT DEFAULT '{}',
            coding_submissions TEXT DEFAULT '{}',
            draft_revision INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS question_responses (
            response_id TEXT PRIMARY KEY,
            session_id TEXT,
            section TEXT NOT NULL,
            question_id TEXT NOT NULL,
            question_text TEXT,
            option_a TEXT,
            option_b TEXT,
            option_c TEXT,
            option_d TEXT,
            selected_option TEXT,
            correct_option TEXT,
            is_correct INT DEFAULT 0,
            marks_awarded REAL DEFAULT 0.00,
            time_spent INT DEFAULT 0,
            difficulty TEXT,
            topic TEXT,
            subtopic TEXT,
            explanation TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS section_results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            section_name TEXT NOT NULL,
            questions INT DEFAULT 0,
            attempted INT DEFAULT 0,
            correct INT DEFAULT 0,
            wrong INT DEFAULT 0,
            unanswered INT DEFAULT 0,
            marks REAL DEFAULT 0.00,
            percentage REAL DEFAULT 0.00,
            average_time REAL DEFAULT 0.00
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS violations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            attempt_id TEXT,
            type TEXT,
            details TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT,
            roll_number TEXT,
            questions TEXT
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS fixly_test_submissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            student_name TEXT NOT NULL,
            roll_number TEXT NOT NULL,
            role TEXT DEFAULT 'Mobile App Developer Intern',
            branch TEXT DEFAULT 'CSE',
            total_marks REAL DEFAULT 0.00,
            max_marks REAL DEFAULT 20.00,
            percentage REAL DEFAULT 0.00,
            total_questions INT DEFAULT 20,
            attempted INT DEFAULT 0,
            correct_count INT DEFAULT 0,
            wrong_count INT DEFAULT 0,
            unanswered_count INT DEFAULT 0,
            question_answers TEXT DEFAULT '[]',
            violations_count INT DEFAULT 0,
            violations_log TEXT DEFAULT '[]',
            status TEXT DEFAULT 'completed',
            response_payload TEXT,
            submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    for table, definitions in (
        ("test_sessions", {
            "deadline_at": "TIMESTAMP",
            "draft_revision": "INTEGER NOT NULL DEFAULT 0",
            "proctor_token_hash": "TEXT",
            "coding_grading": "TEXT NOT NULL DEFAULT '{}'",
        }),
        ("fixly_test_submissions", {"response_payload": "TEXT"}),
    ):
        columns = {row[1] for row in cur.execute(f"PRAGMA table_info({table})")}
        for name, definition in definitions.items():
            if name not in columns:
                cur.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
    conn.commit()
    from modules.assessment.scheduled_tests import SCHEMA_PATH
    cur.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    cur.executescript("""
        CREATE TABLE IF NOT EXISTS submission_outbox (
            outbox_id TEXT PRIMARY KEY,
            event_type TEXT NOT NULL,
            session_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            next_attempt_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            completed_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_submission_outbox_unique_event
            ON submission_outbox (event_type, session_id);
        CREATE INDEX IF NOT EXISTS idx_submission_outbox_pending
            ON submission_outbox (status, next_attempt_at);
    """)
    conn.close()

class SQLiteCursorAdapter:
    def __init__(self, conn):
        self.conn = conn
        self.cur = conn.cursor()
        self.description = None
        self._last_returning = None

    def execute(self, query: str, params: Optional[tuple] = None):
        clean_q = query.strip()
        # Strip Postgres type casts (::text, ::jsonb)
        clean_q = re.sub(r'::[a-zA-Z0-9_]+', '', clean_q)
        # Convert ILIKE to LIKE
        clean_q = re.sub(r'\bILIKE\b', 'LIKE', clean_q, flags=re.IGNORECASE)
        # Convert Postgres placeholders %s to SQLite ?
        clean_q = clean_q.replace('%s', '?')

        sqlite_params = []
        if params is not None:
            for p in params:
                if isinstance(p, (dict, list)):
                    sqlite_params.append(json.dumps(p))
                elif hasattr(p, "adapted"):
                    sqlite_params.append(json.dumps(p.adapted))
                elif isinstance(p, Decimal):
                    sqlite_params.append(float(p))
                elif isinstance(p, datetime):
                    sqlite_params.append(p.isoformat())
                else:
                    sqlite_params.append(p)

        try:
            self.cur.execute(clean_q, tuple(sqlite_params))
            self.description = self.cur.description
        except Exception as e:
            if "gen_random_uuid()" in clean_q:
                clean_q = clean_q.replace("gen_random_uuid()", f"'{str(uuid.uuid4())}'")
                self.cur.execute(clean_q, tuple(sqlite_params))
                self.description = self.cur.description
            else:
                raise e
        return self

    def fetchone(self):
        row = self.cur.fetchone()
        if row is None:
            return None
        d = dict(row)
        for k, v in list(d.items()):
            if isinstance(v, str) and (v.startswith('{') or v.startswith('[')):
                try:
                    d[k] = json.loads(v)
                except Exception:
                    pass
            elif k == "start_time" and isinstance(v, str):
                try:
                    d[k] = datetime.fromisoformat(v.replace("Z", "+00:00"))
                except Exception:
                    pass
        return d

    def fetchall(self):
        rows = self.cur.fetchall()
        result = []
        for row in rows:
            d = dict(row)
            for k, v in list(d.items()):
                if isinstance(v, str) and (v.startswith('{') or v.startswith('[')):
                    try:
                        d[k] = json.loads(v)
                    except Exception:
                        pass
                elif k == "start_time" and isinstance(v, str):
                    try:
                        d[k] = datetime.fromisoformat(v.replace("Z", "+00:00"))
                    except Exception:
                        pass
            result.append(d)
        return result

    def close(self):
        self.cur.close()

    def commit(self):
        self.conn.commit()

    @property
    def rowcount(self):
        return self.cur.rowcount


def _safe_execute_values(db, sql: str, rows: list):
    """Execute batch inserts for both PostgreSQL and SQLite."""
    if not rows:
        return
    if isinstance(db, SQLiteCursorAdapter):
        clean_sql = re.sub(r'::[a-zA-Z0-9_]+', '', sql).strip()
        m = re.search(r'(INSERT\s+INTO\s+[a-zA-Z0-9_]+\s*\([^)]+\)\s*VALUES)', clean_sql, re.IGNORECASE)
        if m:
            prefix = m.group(1)
            col_count = len(rows[0])
            placeholders = "(" + ", ".join(["?"] * col_count) + ")"
            sqlite_sql = f"{prefix} {placeholders};"
            conv_rows = []
            for r in rows:
                conv_r = []
                for val in r:
                    if isinstance(val, (dict, list)):
                        conv_r.append(json.dumps(val))
                    elif hasattr(val, "adapted"):
                        conv_r.append(json.dumps(val.adapted))
                    elif isinstance(val, Decimal):
                        conv_r.append(float(val))
                    else:
                        conv_r.append(val)
                conv_rows.append(tuple(conv_r))
            db.cur.executemany(sqlite_sql, conv_rows)
    else:
        try:
            from psycopg2.extras import execute_values
            target_cur = db.cur if hasattr(db, "cur") else db
            execute_values(target_cur, sql, rows)
        except Exception as e:
            raise RuntimeError("Could not persist assessment response rows") from e


def ensure_schema():
    """Create assessment tables without allowing production SQLite fallback."""
    if settings.IS_DEV:
        _init_sqlite_db()
    pool = _get_pool()
    if not pool:
        if not settings.IS_DEV:
            raise RuntimeError("Assessment PostgreSQL database is unavailable")
        return
    conn = None
    try:
        conn = _get_live_conn(pool)
        if not conn:
            if not settings.IS_DEV:
                raise RuntimeError("Could not acquire an assessment PostgreSQL connection")
            return
        from migrations.run_migration import apply_migrations

        apply_migrations(conn)
    except Exception as e:
        if conn and conn.closed == 0:
            try:
                conn.rollback()
            except Exception:
                pass
        if not settings.IS_DEV:
            raise RuntimeError("Assessment PostgreSQL schema initialization failed") from e
        print(f"[SCHEMA WARNING] PostgreSQL schema initialization failed: {e}")
    finally:
        if conn:
            try:
                pool.putconn(conn, close=(conn.closed != 0))
            except Exception:
                pass


class PostgresCursorAdapter:
    def __init__(self, cur, conn):
        self.cur = cur
        self.conn = conn
        self.connection = conn

    def execute(self, query: str, params: Optional[tuple] = None):
        if params is not None:
            from psycopg2.extras import Json
            adapted = []
            for p in params:
                if isinstance(p, (dict, list)):
                    adapted.append(Json(_make_json_serializable(p)))
                elif isinstance(p, Decimal):
                    adapted.append(float(p))
                else:
                    adapted.append(p)
            params = tuple(adapted)
        # Transaction ownership belongs to the caller (get_db_cursor / an explicit
        # transaction block). Do not roll back here: a premature rollback here
        # discards writes made earlier in the same transaction and lets callers
        # that swallow the exception commit an empty transaction.
        return self.cur.execute(query, params)

    def fetchone(self):
        return self.cur.fetchone()

    def fetchall(self):
        return self.cur.fetchall()

    def close(self):
        self.cur.close()

    def commit(self):
        self.conn.commit()

    @property
    def description(self):
        return self.cur.description

    @property
    def rowcount(self):
        return self.cur.rowcount


def get_db_cursor():
    """Yields a database cursor: PostgreSQL pool if online, otherwise local SQLite."""
    pool = _get_pool()
    conn = None
    if pool:
        conn = _get_live_conn(pool)

    if conn:
        raw_cur = None
        cur = None
        is_broken = False
        try:
            from psycopg2.extras import RealDictCursor
            raw_cur = conn.cursor(cursor_factory=RealDictCursor)
            cur = PostgresCursorAdapter(raw_cur, conn)
            yield cur
            if conn.closed == 0:
                conn.commit()
        except BaseException:
            if conn.closed == 0:
                try:
                    conn.rollback()
                except Exception:
                    is_broken = True
            raise
        finally:
            try:
                if cur is not None:
                    cur.close()
                elif raw_cur is not None:
                    raw_cur.close()
            except Exception:
                pass
            broken = is_broken or conn.closed != 0
            if pool:
                try:
                    pool.putconn(conn, close=broken)
                except Exception:
                    pass
    else:
        if not settings.IS_DEV:
            raise HTTPException(status_code=503, detail="Assessment database is unavailable")
        # Local SQLite is an explicit development-only fallback.
        # Initialise schema exactly once — guarded by a threading lock to prevent
        # TOCTOU races when FastAPI dispatches sync Depends() across its thread pool.
        global _sqlite_schema_initialized
        if not _sqlite_schema_initialized:
            with _sqlite_schema_lock:
                if not _sqlite_schema_initialized:
                    _init_sqlite_db()
                    _sqlite_schema_initialized = True
        # check_same_thread=False is safe here because we use WAL mode (reader/writer
        # isolation is handled by SQLite) and we wrap writes in explicit transactions.
        # timeout=30 makes the connection busy-wait up to 30 s before raising.
        sqlite_conn = sqlite3.connect(SQLITE_DB_PATH, check_same_thread=False, timeout=30)
        sqlite_conn.row_factory = sqlite3.Row
        adapter = SQLiteCursorAdapter(sqlite_conn)
        try:
            yield adapter
            sqlite_conn.commit()
        except BaseException:
            try:
                sqlite_conn.rollback()
            except Exception:
                pass
            raise
        finally:
            try:
                adapter.close()
                sqlite_conn.close()
            except Exception:
                pass


@contextmanager
def _statement_savepoint(db, prefix: str = "best_effort"):
    """Keep one best-effort statement from poisoning a caller-owned transaction.

    PostgreSQL aborts the whole transaction after a statement error, so a caller
    that catches an error and continues would otherwise see InFailedSqlTransaction
    on every later statement. A savepoint scopes the failure. SQLite does not abort
    the surrounding transaction on a statement error, so this is a no-op there.

    This is only for exploratory reads and default-data seeding. It must never be
    used to let assessment submission or outbox writes partially commit.
    """
    if not isinstance(db, PostgresCursorAdapter):
        yield
        return
    name = f"{prefix}_{uuid.uuid4().hex}"
    db.execute(f"SAVEPOINT {name}")
    try:
        yield
    except Exception:
        db.execute(f"ROLLBACK TO SAVEPOINT {name}")
        db.execute(f"RELEASE SAVEPOINT {name}")
        raise
    else:
        db.execute(f"RELEASE SAVEPOINT {name}")


# ------------------------------------------------------------
# IN-MEMORY QUESTION CACHE & DIFFICULTY SAMPLING ENGINE
# ------------------------------------------------------------
_IN_MEMORY_QUESTIONS = None

def _load_local_json_fallback_questions() -> List[Dict]:
    possible_paths = [
        os.path.join(os.path.dirname(__file__), "../../../../questions.json"),
        os.path.join(os.path.dirname(__file__), "../../../questions.json"),
        os.path.join(os.path.dirname(__file__), "../../questions.json"),
        "questions.json",
        os.path.join(os.path.dirname(__file__), "../../../placement_assessment_mongodb_dataset.json"),
        "placement_assessment_mongodb_dataset.json"
    ]
    path = next((p for p in possible_paths if os.path.exists(p)), None)
    if not path:
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        
        flat_qs = []
        if isinstance(data, list):
            # questions.json format
            from modules.assessment.question_keys import map_category, resolve_correct_option

            for item in data:
                target_cat = map_category(item.get("category_label") or item.get("category"))
                opts = [str(o).strip() for o in (item.get("options") or [])]
                c_opt = resolve_correct_option(item.get("answer"), opts, item.get("correct_option"))
                if c_opt is None:
                    logger.warning("Skipping question %s: its answer does not match one option", item.get("id"))
                    continue

                q_dict = {
                    "id": str(item.get("id")),
                    "category": target_cat,
                    "topic": item.get("topic") or "General",
                    "subtopic": item.get("topic"),
                    "difficulty": item.get("difficulty") or "Easy",
                    "question": item.get("question", ""),
                    "options": opts,
                    "correct_option": c_opt,
                    "answer": item.get("answer"),
                    "explanation": item.get("solution") or item.get("explanation", ""),
                    "marks": item.get("marks", 1),
                    "negative_marks": item.get("negative_marks", 0.0)
                }
                flat_qs.append(q_dict)
        elif isinstance(data, dict):
            # legacy MongoDB format
            cat_map = {
                "aptitude_questions": "Aptitude",
                "verbal_questions": "Verbal",
                "computer_fundamentals_questions": "Computer_Fundamentals",
                "coding_questions": "Coding"
            }
            for key, cat_name in cat_map.items():
                for item in data.get(key, []):
                    q_dict = {
                        "id": str(item.get("_id") or item.get("id")),
                        "category": cat_name,
                        "topic": item.get("topic", "General"),
                        "difficulty": item.get("difficulty", "Easy"),
                        "question": item.get("question", ""),
                        "options": item.get("options") or [],
                        "correct_option": item.get("correctOption") or item.get("correct_option"),
                        "answer": item.get("answer"),
                        "explanation": item.get("explanation", ""),
                        "marks": item.get("marks", 1),
                        "negative_marks": item.get("negativeMarks", 0.0)
                    }
                    flat_qs.append(q_dict)

        # Load Placement Coding Problems (TCS CodeVita, HackWithInfy, Placement Sets)
        placement_coding_path = os.path.join(os.path.dirname(__file__), "../../data/placement_coding_questions.json")
        if os.path.exists(placement_coding_path):
            try:
                with open(placement_coding_path, "r", encoding="utf-8") as pcf:
                    pc_data = json.load(pcf)
                    for pc in pc_data:
                        flat_qs.append(pc)
            except Exception as e:
                print(f"[OFFLINE FALLBACK] Error loading placement coding questions: {e}")

        # Load Coding problems from data/topics
        topics_dir = os.path.join(os.path.dirname(__file__), "../../data/topics")
        if os.path.exists(topics_dir):
            for fname in os.listdir(topics_dir):
                if fname.endswith(".json"):
                    try:
                        with open(os.path.join(topics_dir, fname), "r", encoding="utf-8") as tf:
                            tdata = json.load(tf)
                            for cp in tdata.get("coding_problems", []):
                                flat_qs.append({
                                    "id": str(cp.get("id")),
                                    "category": "Coding",
                                    "topic": cp.get("title") or tdata.get("topic", "Coding"),
                                    "difficulty": cp.get("difficulty", "Easy"),
                                    "question": cp.get("statement") or cp.get("description", ""),
                                    "options": [],
                                    "correct_option": None,
                                    "examples": cp.get("examples", []),
                                    "answer": json.dumps({
                                        "optimal_code": cp.get("solution_optimal", {}).get("python", "") or cp.get("solution_optimal", {}).get("code", ""),
                                        "brute_code": cp.get("solution_regular", {}).get("python", "") or cp.get("solution_regular", {}).get("code", ""),
                                        "time_complexity": cp.get("solution_optimal", {}).get("time_complexity", "O(N)") or cp.get("solution_optimal", {}).get("time", "O(N)")
                                    }),
                                    "marks": 10,
                                    "negative_marks": 0.0
                                })
                    except Exception:
                        pass

        return flat_qs
    except Exception as e:
        print(f"[OFFLINE FALLBACK] Error loading dataset: {e}")
        return []

def _get_all_questions_cached(cur=None) -> List[Dict]:
    global _IN_MEMORY_QUESTIONS
    if _IN_MEMORY_QUESTIONS is None:
        if cur is not None:
            try:
                # The fallback below deliberately swallows a failed read; scope it
                # with a savepoint so the caller's PostgreSQL transaction is usable
                # for the attempt insert that follows.
                with _statement_savepoint(cur, "questions_cache"):
                    cur.execute("SELECT id, question, options, correct_option, category, topic, subtopic, difficulty, marks, negative_marks, examples, answer, explanation, generator_version FROM questions")
                    rows = cur.fetchall()
                if rows:
                    _IN_MEMORY_QUESTIONS = [_make_json_serializable(dict(r)) for r in rows]
            except Exception as e:
                print(f"[OFFLINE FALLBACK] DB query for questions: {e}")
        
        if not _IN_MEMORY_QUESTIONS:
            _IN_MEMORY_QUESTIONS = _load_local_json_fallback_questions()
    return _IN_MEMORY_QUESTIONS

def reload_questions_cache(cur=None):
    global _IN_MEMORY_QUESTIONS
    _IN_MEMORY_QUESTIONS = None
    return _get_all_questions_cached(cur)


def _sample_questions_by_difficulty(questions_pool: List[Dict], category: str, count: int, easy_ratio: float = 0.65, exclude_ids: Optional[set] = None) -> List[Dict]:
    if exclude_ids is None:
        exclude_ids = set()

    cat_targets = {category, category.replace("_", " "), category.replace(" ", "_")}
    cat_qs = [q for q in questions_pool if q.get("category") in cat_targets and q.get("id") not in exclude_ids]
    if not cat_qs:
        return []
    
    easy_qs = [q for q in cat_qs if str(q.get("difficulty", "")).lower() in ("easy", "beginner")]
    easy_ids = {q.get("id") for q in easy_qs}
    hard_qs = [q for q in cat_qs if q.get("id") not in easy_ids]
    
    target_easy = round(count * easy_ratio)
    target_hard = count - target_easy
    
    selected_easy = []
    if easy_qs:
        sample_size = min(len(easy_qs), target_easy)
        selected_easy = random.sample(easy_qs, sample_size)
            
    selected_hard = []
    if hard_qs:
        sample_size = min(len(hard_qs), target_hard)
        selected_hard = random.sample(hard_qs, sample_size)
            
    result = selected_easy + selected_hard
    selected_ids = {q.get("id") for q in result}

    if len(result) < count:
        remaining_needed = count - len(result)
        available = [q for q in cat_qs if q.get("id") not in selected_ids]
        if available:
            sample_size = min(len(available), remaining_needed)
            result.extend(random.sample(available, sample_size))
            
    for q in result:
        exclude_ids.add(q.get("id"))

    random.shuffle(result)
    return result[:count]


# Options whose meaning depends on the other options ("All of the above") must stay last.
POSITION_DEPENDENT_OPTION_PATTERNS = [
    r"\bnone\s+of\s+(these|the\s+above)\b",
    r"\ball\s+of\s+(these|the\s+above)\b",
    r"\bboth\s+[a-d]\s+and\s+[a-d]\b",
    r"\bdata\s+inadequate\b",
    r"\bcannot\s+be\s+determined\b",
    r"\bcan't\s+say\b",
    r"\binsufficient\s+data\b",
]


def _is_position_dependent_option(opt_str: str) -> bool:
    s = opt_str.strip().lower()
    return any(re.search(pat, s) for pat in POSITION_DEPENDENT_OPTION_PATTERNS)


def _prepare_candidate_question(q_raw: Dict) -> Optional[Dict]:
    """Shuffle a question's own options and remap its answer key.

    The question bank is the only source of options: nothing is invented here, and
    the correct answer is never rewritten. A question whose key does not point at
    one of at least two real options is returned as None so it is never shown.
    """
    q = _make_json_serializable(dict(q_raw))
    if str(q.get("category", "")).lower() == "coding" or q.get("type") == "coding":
        return q

    stem = str(q.get("question", "")).strip()
    if stem:
        q["question"] = re.sub(r"\s*Placement variant\s+[A-Z\-_]+-\d+\.?", "", stem, flags=re.IGNORECASE).strip()

    raw_options = q.get("options")
    if not isinstance(raw_options, list):
        return None
    options = [str(o).strip() for o in raw_options if o is not None and str(o).strip()]
    letter = str(q.get("correct_option", "")).strip().upper()
    correct_idx = ord(letter) - ord("A") if len(letter) == 1 and "A" <= letter <= "Z" else -1
    if len(options) < 2 or len(options) != len(raw_options) or not 0 <= correct_idx < len(options):
        logger.warning("Skipping question %s: answer key does not match its options", q.get("id"))
        return None
    if len(set(o.casefold() for o in options)) != len(options):
        logger.warning("Skipping question %s: duplicate options", q.get("id"))
        return None

    indexed = list(enumerate(options))
    movable = [item for item in indexed if not _is_position_dependent_option(item[1])]
    fixed = [item for item in indexed if _is_position_dependent_option(item[1])]
    random.shuffle(movable)
    ordered = movable + fixed
    q["options"] = [text for _, text in ordered]
    q["correct_option"] = chr(ord("A") + [i for i, _ in ordered].index(correct_idx))
    return q


def _sanitize_questions_for_candidate(questions: List[Dict]) -> List[Dict]:
    """Expose only fields used in the assessment runner."""
    visible_fields = {
        "id", "category", "topic", "difficulty", "question", "options", "marks",
        "tags", "company_tags", "companyTags", "case_image",
        "diagram_url", "image_url", "question_type", "section_name", "penalty", "all_or_nothing",
    }
    sanitized = []
    for q in questions:
        public = {key: value for key, value in q.items() if key in visible_fields}
        if public.get("category") == "Coding" or public.get("question_type") == "coding":
            public["server_graded"] = bool(coding_grader.coding_cases(q))
        if isinstance(q.get("examples"), list):
            public["examples"] = [
                {key: example[key] for key in ("input", "output", "expected", "explanation") if key in example}
                for example in q["examples"] if isinstance(example, dict)
            ]
        sanitized.append(_make_json_serializable(public))
    return sanitized


def _calculate_suspicion_score(events: List[Dict], violation_count: int) -> float:
    """Compute a composite suspicion score (0-100) based on cheating event telemetry."""
    score = 0.0
    for e in counted_events(events):
        t = str(e.get("type", "")).lower()
        if "tab" in t:
            score += 15.0
        elif "blur" in t:
            score += 10.0
        elif "fullscreen" in t:
            score += 20.0
        elif "devtools" in t or "shortcut" in t:
            score += 30.0
        elif "copy" in t or "paste" in t:
            score += 15.0
        elif "screen" in t:
            score += 20.0
        else:
            score += 10.0
    score += violation_count * 10.0
    return min(100.0, round(score, 2))


# Pydantic Schemas
class ProctoredAttemptRequest(BaseModel):
    proctor_token: Optional[uuid.UUID] = None


class StartAttemptRequest(ProctoredAttemptRequest):
    attempt_id: Optional[uuid.UUID] = None
    user_id: Optional[str] = Field(None, max_length=100)
    roll_number: Optional[str] = Field(None, max_length=50)
    student_name: Optional[str] = Field(default="Student", max_length=100)
    branch: Optional[str] = Field(default="CSE", max_length=50)
    year: Optional[str] = Field(default="4th Year", max_length=20)
    trainer_test_id: Optional[str] = Field(default=None, max_length=100)
    browser_info: Dict = Field(default_factory=dict)

class ResumeAttemptRequest(ProctoredAttemptRequest):
    attempt_id: Optional[str] = Field(None, max_length=100)
    user_id: str = Field(..., max_length=100)

class LogViolationRequest(ProctoredAttemptRequest):
    attempt_id: str = Field(..., max_length=100)
    event_id: Optional[uuid.UUID] = None
    violation_type: str = Field(..., max_length=50)
    details: str = Field(..., max_length=1000)

class AutoSaveRequest(ProctoredAttemptRequest):
    draft_revision: Optional[int] = Field(None, ge=0)
    attempt_id: str = Field(..., max_length=100)
    answers: Dict = Field(default_factory=dict)
    coding_submissions: Dict = Field(default_factory=dict)

class SubmitAttemptRequest(ProctoredAttemptRequest):
    draft_revision: Optional[int] = Field(None, ge=0)
    attempt_id: str = Field(..., max_length=100)
    answers: Dict = Field(default_factory=dict)
    coding_submissions: Dict = Field(default_factory=dict)

class GradeCodeRequest(ProctoredAttemptRequest):
    attempt_id: str = Field(..., max_length=100)
    question_id: str = Field(..., max_length=100)
    code: str = Field(..., min_length=1, max_length=coding_grader.MAX_CODE_LENGTH)
    language: Literal["python", "javascript", "cpp", "java"]

class CandidateFeedbackRequest(BaseModel):
    attempt_id: Optional[str] = Field(None, max_length=100)
    roll_number: Optional[str] = Field(None, max_length=50)
    student_name: Optional[str] = Field(None, max_length=100)
    rating: int = Field(5, ge=1, le=5)
    tags: List[str] = Field(default_factory=list)
    comments: Optional[str] = Field(None, max_length=2000)

class DirectFixlySubmissionRequest(BaseModel):
    student_name: str
    roll_number: str
    role: Optional[str] = "Mobile App Developer Intern"
    branch: Optional[str] = "CSE"
    total_marks: float
    max_marks: Optional[float] = 20.0
    percentage: float
    total_questions: Optional[int] = 20
    attempted: Optional[int] = 0
    correct_count: Optional[int] = 0
    wrong_count: Optional[int] = 0
    unanswered_count: Optional[int] = 0
    question_answers: Optional[List[Dict[str, Any]]] = Field(default_factory=list)
    violations_count: Optional[int] = 0
    violations_log: Optional[List[Dict[str, Any]]] = Field(default_factory=list)
    session_id: Optional[str] = None
    status: Optional[str] = "completed"

SubmitTestRequest = SubmitAttemptRequest


@router.post("/reset")
def reset_attempts(_admin: User = Depends(require_admin)):
    raise HTTPException(status_code=410, detail="Select the active candidate session in the assessment monitor.")


def _as_utc(value):
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return None


def _attempt_deadline(session):
    deadline = _as_utc(session.get("deadline_at"))
    if deadline:
        return deadline
    start = _as_utc(session.get("start_time"))
    if not start:
        raise HTTPException(status_code=409, detail="The attempt has no valid start time. Contact the placement team.")
    # Older attempts used a fixed two-hour duration.
    return start + timedelta(hours=2)


# A save sent as a section ends may arrive a little late.
SECTION_SAVE_GRACE = timedelta(seconds=20)


def _section_windows(session):
    """(section, opens_at, closes_at) in order, for a test with a timer on each section."""
    windows = []
    opens = _as_utc(session.get("start_time"))
    for question in session.get("questions") or []:
        minutes = question.get("section_minutes")
        name = question.get("category")
        if not opens or not minutes or any(window[0] == name for window in windows):
            continue
        closes = opens + timedelta(minutes=minutes)
        windows.append((name, opens, closes))
        opens = closes
    return windows


def _keep_closed_sections(session, answers, coding):
    """Outside a section's own time, what was already saved for it stands."""
    windows = _section_windows(session)
    if not windows:
        return answers, coding
    now = datetime.now(timezone.utc)
    open_now = {name for name, opens, closes in windows if opens <= now < closes + SECTION_SAVE_GRACE}
    locked = {str(question.get("id")) for question in session.get("questions") or []
              if question.get("category") not in open_now}
    return tuple(
        {**{key: value for key, value in sent.items() if key not in locked},
         **{key: value for key, value in (saved or {}).items() if key in locked}}
        for sent, saved in ((answers, session.get("answers")), (coding, session.get("coding_submissions")))
    )


def _lock_sqlite_writes(db):
    if isinstance(db, SQLiteCursorAdapter) and not db.conn.in_transaction:
        db.execute("BEGIN IMMEDIATE")


def _find_assessment_session(db, attempt_id=None, roll=None, *, draft_only=False, test_id=PLACEMENT_TEST_ID,
                             include_disqualified=False, prefer_saved_result=False):
    lock = " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""
    if attempt_id and lock:
        try:
            attempt_id = str(uuid.UUID(attempt_id))
        except ValueError:
            return None
    if prefer_saved_result:
        if attempt_id and isinstance(db, (PostgresCursorAdapter, SQLiteCursorAdapter)):
            placeholders = ", ".join(["%s"] * len(FINAL_ASSESSMENT_STATUSES))
            db.execute(
                "SELECT session_id, student_roll_number, status, test_id, proctor_token_hash "
                f"FROM test_sessions WHERE session_id = %s AND status IN ({placeholders})",
                (attempt_id, *FINAL_ASSESSMENT_STATUSES),
            )
            if session := db.fetchone():
                return session
        _lock_sqlite_writes(db)
    if attempt_id:
        fields = ("session_id, student_roll_number, status, start_time, deadline_at, draft_revision, proctor_token_hash, "
                  "questions, answers, coding_submissions") if draft_only else "*"
        db.execute(f"SELECT {fields} FROM test_sessions WHERE session_id = %s" + lock, (attempt_id,))
    else:
        statuses = ("(status = 'started' OR (status = 'disqualified' AND proctor_token_hash IS NOT NULL))"
                    if include_disqualified else "status = 'started'")
        db.execute(
            f"""
            SELECT * FROM test_sessions
            WHERE student_roll_number = %s AND test_id = %s AND {statuses}
            ORDER BY start_time DESC, session_id DESC LIMIT 1
            """ + lock,
            (roll, test_id),
        )
    return db.fetchone()


def _proctor_token_hash(token):
    return sha256(token.bytes).hexdigest() if token else ""


def _check_proctor_token(session, token):
    expected = session.get("proctor_token_hash")
    if session["status"] == "started" and expected and not compare_digest(expected, _proctor_token_hash(token)):
        raise HTTPException(403, "This attempt is locked to the tab where it started. Return to that tab or contact your proctor.")


def _candidate_result(session, result):
    if str(session.get("test_id") or "").startswith("scheduled-"):
        # Marks of a scheduled test are for the placement team only.
        score = result.get("score") or {}
        return {"status": result.get("status"), "assessment_status": result.get("assessment_status"),
                "violation_count": result.get("violation_count"), "scheduled_assessment": True, "report": [],
                "score": {key: score.get(key) for key in ("attempted", "question_count")}}
    # Protected question pools are reused. Keep per-question grading in the staff records.
    return {**result, "report": []} if session.get("proctor_token_hash") else result


def _saved_result(db, session):
    if str(session.get("test_id") or "").startswith("scheduled-"):
        db.execute("SELECT result_data FROM trainer_test_results WHERE session_id=%s", (str(session["session_id"]),))
        row = db.fetchone()
        result = row["result_data"] if row else None
        if isinstance(result, str):
            result = json.loads(result)
    else:
        result = _existing_submission_result(db, str(session["session_id"]))
    if result is None:
        raise HTTPException(status_code=409, detail="This attempt is closed and its result is unavailable. Contact the placement team.")
    return _candidate_result(session, result)


def expire_scheduled_attempts(batch_size: int = 20) -> int:
    """Finalize saved drafts even when the candidate's browser is offline."""
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    count = 0
    for _ in range(batch_size):
        with contextmanager(get_db_cursor)() as db:
            ensure_question_bank_schema(db)
            _lock_sqlite_writes(db)
            lock = " FOR UPDATE OF ts SKIP LOCKED" if isinstance(db, PostgresCursorAdapter) else ""
            db.execute("""
                SELECT ts.* FROM test_sessions ts JOIN trainer_test_schedules s ON s.test_id=ts.test_id
                WHERE ts.status='started' AND ts.deadline_at <= %s
                ORDER BY ts.deadline_at LIMIT 1
            """ + lock, (datetime.now(timezone.utc),))
            session = db.fetchone()
            if not session:
                break
            _finalize_assessment(db, session, _draft_submission(session), BackgroundTasks(), "auto_submitted")
            count += 1
    return count


def _draft_submission(session):
    return SubmitTestRequest(
        attempt_id=str(session["session_id"]),
        answers=session.get("answers") or {},
        coding_submissions=session.get("coding_submissions") or {},
    )

def _active_coding_grade(grading):
    pending = grading.get("pending")
    if pending and _as_utc(pending["expires_at"]) > datetime.now(timezone.utc):
        return pending
    return None


def _candidate_coding_receipts(grading):
    return {
        question_id: {"code": grade["code"], "language": grade["language"]}
        for question_id, grade in grading.get("grades", {}).items()
    }


def _attempt_response(db, session, background_tasks, proctor_token=None, *, bind_legacy=False):
    attempt_id = str(session["session_id"])
    if session["status"] in FINAL_ASSESSMENT_STATUSES:
        return {"has_active_session": False, "attempt_id": attempt_id, "result": _saved_result(db, session)}
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment is not available to resume.")
    now = datetime.now(timezone.utc)
    deadline = _attempt_deadline(session)
    if now >= deadline:
        result = _finalize_assessment(db, session, _draft_submission(session), background_tasks, "auto_submitted")
        return {"has_active_session": False, "attempt_id": attempt_id, "result": _candidate_result(session, result)}

    _check_proctor_token(session, proctor_token)
    questions = _sanitize_questions_for_candidate(session.get("questions") or [])
    if not questions:
        raise HTTPException(status_code=409, detail="No questions were saved with this attempt. Contact the placement team.")
    if bind_legacy and not session.get("proctor_token_hash"):
        db.execute("UPDATE test_sessions SET proctor_token_hash = %s WHERE session_id = %s",
                   (_proctor_token_hash(proctor_token), attempt_id))
        db.commit()
    return {
        "has_active_session": True,
        "attempt_id": attempt_id,
        "test_id": session["test_id"],
        "session_id": attempt_id,
        "duration": max(1, int((deadline - now).total_seconds())),
        "deadline_at": deadline.isoformat(),
        "server_time": now.isoformat(),
        "questions": questions,
        "roll_number": session["student_roll_number"],
        "student_name": session.get("student_name"),
        "branch": session.get("branch"),
        "role": "Campus Placement Assessment",
        "saved_answers": session.get("answers") or {},
        "saved_coding_submissions": session.get("coding_submissions") or {},
        "graded_coding": _candidate_coding_receipts(session.get("coding_grading") or {}),
        "draft_revision": session.get("draft_revision") or 0,
        "violation_count": len(counted_events(session.get("suspicious_events"))),
        "sections": [
            {"name": name, "opens_in": (opens - now).total_seconds(), "closes_in": (closes - now).total_seconds()}
            for name, opens, closes in _section_windows(session)
        ],
    }


@router.get("/published-tests")
def published_tests_route(current_user: User = Depends(get_current_user)):
    # Use the cursor inside one worker thread so a connection is never held while
    # the request waits for another thread.
    with contextmanager(get_db_cursor)() as db:
        return list_published_trainer_tests(current_user, db)


def list_published_trainer_tests(current_user: User, db):
    from modules.assessment.open_registration import GUEST_KEY
    from modules.assessment.question_bank_admin import ensure_question_bank_schema
    from modules.assessment.scheduled_tests import as_utc, exam_rules, schedule_status

    if current_user.role == "admin":
        raise HTTPException(status_code=403, detail="Student test cards are available to student accounts.")
    ensure_question_bank_schema(db)
    now = datetime.now(timezone.utc)
    roll = current_user.record_key.strip().upper()
    db.execute("""
        SELECT t.test_id, t.title, t.role_name, t.total_time, t.total_score, s.starts_at, s.ends_at, s.description,
               s.questions AS saved_questions,
               COALESCE(s.question_count, (SELECT COUNT(DISTINCT q.question_id) FROM trainer_test_questions q
                                         WHERE q.test_id=t.test_id)) AS question_count,
               EXISTS(SELECT 1 FROM test_sessions ts WHERE ts.test_id=t.test_id AND ts.student_roll_number=%s
                      AND ts.status IN ('completed', 'auto_submitted', 'disqualified')) AS submitted
        FROM trainer_tests t LEFT JOIN trainer_test_schedules s ON s.test_id=t.test_id
        WHERE t.status IN ('Published', 'In Progress')
          AND (s.test_id IS NULL OR EXISTS(SELECT 1 FROM trainer_test_assignments a WHERE a.test_id=t.test_id AND a.roll_number=%s))
        ORDER BY t.updated_at DESC
    """, (roll, roll))
    items = [dict(row) for row in db.fetchall()]
    if GUEST_KEY.fullmatch(roll):
        items = [item for item in items if item["starts_at"] is not None]
    for item in items:
        item["submitted"] = bool(item["submitted"])
        item.update(exam_rules(item.pop("saved_questions")))
        if item["starts_at"] is not None:
            item["status"] = schedule_status(item["starts_at"], item["ends_at"], now)
            item["starts_at"] = as_utc(item["starts_at"]).isoformat()
            item["ends_at"] = as_utc(item["ends_at"]).isoformat()
    return {"items": items, "server_time": now.isoformat()}


@router.post("/start")
def start_attempt(req: StartAttemptRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return _start_attempt(req, background_tasks, current_user, db)


def _start_attempt(req: StartAttemptRequest, background_tasks: BackgroundTasks, current_user: User, db):
    from modules.assessment import open_registration, scheduled_tests
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    clean_roll = (req.roll_number or req.user_id or "").strip().upper()
    if not re.fullmatch(r"(?:[A-Z0-9]{8,12}|(?:LU|GU)[0-9A-F]{32})", clean_roll):
        raise HTTPException(status_code=400, detail="Enter a valid roll number.")
    _assert_candidate_identity(current_user, clean_roll)
    if not req.proctor_token:
        raise HTTPException(422, "Open the assessment in the browser to start a protected attempt.")
    assessment_test_id = (req.trainer_test_id or PLACEMENT_TEST_ID).strip()
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    trainer_test = None
    schedule = None
    assignment = None
    if req.trainer_test_id:
        lock = " FOR SHARE" if isinstance(db, PostgresCursorAdapter) else ""
        db.execute(
            "SELECT test_id, title, role_name, status, total_time FROM trainer_tests WHERE test_id=%s" + lock,
            (assessment_test_id,),
        )
        trainer_test = db.fetchone()
        if not trainer_test:
            raise HTTPException(status_code=404, detail="This published test is unavailable. Ask your instructor to publish it again.")
        schedule = scheduled_tests.schedule_for(db, assessment_test_id)
        if schedule:
            if current_user.role != "student":
                raise HTTPException(403, "Open this assessment with an assigned student account.")
            assignment = scheduled_tests.assignment_for(db, assessment_test_id, current_user.record_key.strip().upper())
            if not assignment or assignment["roll_number"] != clean_roll:
                raise HTTPException(404, "This assessment is unavailable for your account.")
    if schedule is None and open_registration.GUEST_KEY.fullmatch(current_user.record_key):
        # A link registration opens its own test, not the placement paper or practice tests.
        raise HTTPException(404, "This assessment is unavailable for your account.")
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"{assessment_test_id}:{clean_roll}",))

    if req.attempt_id:
        session = _find_assessment_session(db, attempt_id=str(req.attempt_id))
        if session:
            _assert_session_owner(current_user, session)
            if session["student_roll_number"] != clean_roll or session["test_id"] != assessment_test_id:
                raise HTTPException(status_code=409, detail="The selected attempt belongs to another assessment.")
            return _attempt_response(db, session, background_tasks, req.proctor_token, bind_legacy=True)
    if schedule:
        lock = " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""
        db.execute("""
            SELECT * FROM test_sessions WHERE test_id=%s AND student_roll_number=%s
            ORDER BY start_time DESC, session_id DESC LIMIT 1
        """ + lock, (assessment_test_id, clean_roll))
        active_session = db.fetchone()
    else:
        active_session = _find_assessment_session(db, roll=clean_roll, test_id=assessment_test_id,
                                                  include_disqualified=True)
    if active_session:
        return _attempt_response(db, active_session, background_tasks, req.proctor_token, bind_legacy=True)
    retake_grant_id = None
    if not schedule:
        finished = _latest_finished_attempt(db, clean_roll, assessment_test_id)
        if finished is not None and finished["count"] >= settings.ASSESSMENT_MAX_ATTEMPTS > 0:
            retake_grant_id = _open_retake_grant(db, assessment_test_id, clean_roll)
            if retake_grant_id is None:
                # The attempt limit is reached: show the saved result instead of a new paper.
                return _attempt_response(db, finished["session"], background_tasks, req.proctor_token)
    if trainer_test and trainer_test["status"] not in {"Published", "In Progress"}:
        raise HTTPException(status_code=404, detail="This published test is unavailable. Ask your instructor to publish it again.")

    registered = next((s for s in _get_roster() if str(s.get("roll_number") or "").strip().upper() == clean_roll), None) or {}
    student_name = registered.get("name") or req.student_name or "Candidate"
    branch = registered.get("branch") or req.branch or "CSE"
    year = req.year or "3rd/4th Year"
    if schedule:
        status = scheduled_tests.schedule_status(schedule["starts_at"], schedule["ends_at"], datetime.now(timezone.utc))
        if status != "Live":
            detail = "This assessment has not started yet." if status == "Upcoming" else "This assessment has closed."
            raise HTTPException(409, detail)
        questions = scheduled_tests.candidate_questions(schedule)
        assessment_duration = int(trainer_test["total_time"]) * 60
        person = open_registration.registration_for(db, assessment_test_id, clean_roll)
        student_name = person["full_name"] if person else registered.get("name") or clean_roll
        branch = assignment["department"]
        year = assignment["academic_year"]
    elif trainer_test:
        db.execute(
            "SELECT q.id, q.category, q.question_type, q.topic, q.difficulty, q.question, q.options, q.correct_option, q.answer, q.explanation, ttq.marks, s.name AS section_name FROM trainer_test_questions ttq JOIN trainer_test_sections s ON s.section_id=ttq.section_id JOIN questions q ON q.id=ttq.question_id WHERE ttq.test_id=%s ORDER BY s.position, ttq.position",
            (assessment_test_id,),
        )
        questions = []
        for row in db.fetchall():
            question_type = str(row.get("question_type") or "mcq").casefold()
            if question_type not in {"mcq", "multiple_choice", "multiple-choice"}:
                raise HTTPException(status_code=422, detail="This test includes a question type that the assessment runner cannot grade yet. Please publish an MCQ-only test.")
            options = row.get("options") or []
            if isinstance(options, str):
                try:
                    options = json.loads(options)
                except (TypeError, ValueError):
                    options = []
            if not isinstance(options, list) or len(options) < 2 or not row.get("correct_option"):
                raise HTTPException(status_code=422, detail="A selected question is missing options or its verified answer key.")
            raw_category = str(row.get("category") or row.get("section_name") or "").casefold()
            category = "Verbal" if "verbal" in raw_category else "Computer_Fundamentals" if any(word in raw_category for word in ("computer", "technical", "fundamental", "core cs")) else "Aptitude"
            questions.append({
                "id": str(row["id"]), "category": category, "topic": row.get("topic") or "General",
                "difficulty": row.get("difficulty") or "Medium", "question": row.get("question") or "",
                "options": [str(option) for option in options], "correct_option": str(row["correct_option"]).strip().upper(),
                "answer": row.get("answer"), "explanation": row.get("explanation") or "",
                "marks": float(row.get("marks") or 1), "question_type": "mcq",
            })
        if not questions:
            raise HTTPException(status_code=422, detail="This published test has no questions. Add questions before starting it.")
        assessment_duration = max(1, int(trainer_test.get("total_time") or 45)) * 60
        student_name = req.student_name or "Candidate"
        branch = req.branch or "CSE"
    else:
        pool = _get_all_questions_cached(db)
        prepared = (
            _prepare_candidate_question(dict(question))
            for category in ("Aptitude", "Verbal", "Computer_Fundamentals")
            for question in _sample_questions_by_difficulty(pool, category, 20)
        )
        questions = [question for question in prepared if question is not None]
        if not questions:
            raise HTTPException(status_code=503, detail="Assessment questions are unavailable.")
        questions.extend(coding_grader.sample_assessment_coding_questions())
        assessment_duration = settings.ASSESSMENT_MAX_DURATION_SECONDS
    if not questions:
        raise HTTPException(status_code=503, detail="Assessment questions are unavailable.")

    session_id = str(req.attempt_id or uuid.uuid4())
    token_hash = _proctor_token_hash(req.proctor_token)
    now = datetime.now(timezone.utc)
    deadline = now + timedelta(seconds=assessment_duration)
    if schedule:
        deadline = min(deadline, scheduled_tests.as_utc(schedule["ends_at"]))
        if now >= deadline:
            raise HTTPException(409, "This assessment has closed.")
    db.execute(
        """
        INSERT INTO test_sessions (
            session_id, test_id, student_roll_number, student_name, branch, year,
            status, total_questions, unanswered, browser, questions, start_time, deadline_at, proctor_token_hash
        )
        VALUES (%s, %s, %s, %s, %s, %s, 'started', %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (session_id) DO NOTHING;
        """,
        (session_id, assessment_test_id, clean_roll, student_name[:100], branch[:50],
         year[:20], len(questions), len(questions),
         str(req.browser_info.get("user_agent", "Web Browser"))[:500], questions, now, deadline, token_hash),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Could not reserve this attempt. Please retry.")
    if retake_grant_id:
        db.execute(
            "UPDATE assessment_retake_grants SET used_by_session_id=%s, used_at=%s WHERE grant_id=%s AND used_at IS NULL",
            (session_id, now, retake_grant_id),
        )
        if db.rowcount != 1:
            raise HTTPException(status_code=409, detail="Could not reserve this attempt. Please retry.")
    db.commit()
    return _attempt_response(db, {
        "session_id": session_id, "test_id": assessment_test_id, "status": "started", "student_roll_number": clean_roll,
        "student_name": student_name, "branch": branch, "questions": questions, "deadline_at": deadline,
        "proctor_token_hash": token_hash, "start_time": now,
    }, background_tasks, req.proctor_token)


def _latest_finished_attempt(db, roll: str, test_id: str):
    placeholders = ", ".join(["%s"] * len(FINAL_ASSESSMENT_STATUSES))
    db.execute(
        f"SELECT COUNT(*) AS count FROM test_sessions WHERE student_roll_number=%s AND test_id=%s AND status IN ({placeholders})",
        (roll, test_id, *FINAL_ASSESSMENT_STATUSES),
    )
    count = int((db.fetchone() or {}).get("count") or 0)
    if not count:
        return None
    db.execute(
        f"SELECT * FROM test_sessions WHERE student_roll_number=%s AND test_id=%s AND status IN ({placeholders}) "
        "ORDER BY start_time DESC, session_id DESC LIMIT 1",
        (roll, test_id, *FINAL_ASSESSMENT_STATUSES),
    )
    return {"count": count, "session": db.fetchone()}


def _open_retake_grant(db, test_id: str, roll: str):
    lock = " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""
    db.execute(
        "SELECT grant_id FROM assessment_retake_grants WHERE test_id=%s AND roll_number=%s AND used_at IS NULL "
        "ORDER BY granted_at LIMIT 1" + lock,
        (test_id, roll),
    )
    row = db.fetchone()
    return row["grant_id"] if row else None


@router.post("/resume")
def resume_attempt(req: ResumeAttemptRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    _assert_candidate_identity(current_user, req.user_id)
    clean_roll = req.user_id.strip().upper()
    with contextmanager(get_db_cursor)() as db:
        session = _find_assessment_session(db, attempt_id=req.attempt_id, roll=clean_roll, prefer_saved_result=True)
        if not session:
            return {"has_active_session": False}
        _assert_session_owner(current_user, session)
        return _attempt_response(db, session, background_tasks, req.proctor_token)


@router.post("/log-violation")
def log_violation_route(req: LogViolationRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return log_violation(req, background_tasks, current_user, db)


def log_violation(req: LogViolationRequest, background_tasks: BackgroundTasks, current_user: User, db):
    _lock_sqlite_writes(db)
    session = _find_assessment_session(db, attempt_id=req.attempt_id)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _assert_session_owner(current_user, session)
    _check_proctor_token(session, req.proctor_token)
    if session["status"] in FINAL_ASSESSMENT_STATUSES:
        result = _saved_result(db, session)
        return {"status": "finalized", "violation_count": result["violation_count"], "result": result}
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is not active.")

    now = datetime.now(timezone.utc)
    if now >= _attempt_deadline(session):
        result = _candidate_result(session, _finalize_assessment(db, session, _draft_submission(session), background_tasks, "auto_submitted"))
        return {"status": "finalized", "violation_count": result["violation_count"], "result": result}

    attempt_id = str(session["session_id"])
    db.execute("SELECT COUNT(*) AS count FROM violations WHERE attempt_id = %s", (attempt_id,))
    count = db.fetchone()["count"]
    events = session.get("suspicious_events") or []
    event_id = str(req.event_id) if req.event_id else None
    if event_id and any(event.get("event_id") == event_id for event in events):
        return {"status": "logged", "violation_count": count, "disqualified": False}
    if req.violation_type == NO_CAMERA_EVENT:
        if not any(event.get("type") == NO_CAMERA_EVENT for event in events):
            events.append({"type": NO_CAMERA_EVENT, "details": "Took the test without a camera.",
                           "timestamp": now.isoformat()})
            db.execute("UPDATE test_sessions SET suspicious_events = %s WHERE session_id = %s", (events, attempt_id))
        return {"status": "logged", "violation_count": count, "disqualified": False}
    focus_events = {"fullscreen_exit", "window_blur", "tab_switch", "tab_switch_attempt"}
    if not event_id and events:
        previous = events[-1]
        previous_time = _as_utc(previous.get("timestamp"))
        same_interruption = previous.get("type") in focus_events and req.violation_type in focus_events
        if previous_time and same_interruption and (now - previous_time).total_seconds() < 2:
            return {"status": "logged", "violation_count": count, "disqualified": False}

    db.execute(
        "INSERT INTO violations (attempt_id, type, details) VALUES (%s, %s, %s)",
        (attempt_id, req.violation_type, req.details),
    )
    count += 1
    event = {"type": req.violation_type, "details": req.details, "timestamp": now.isoformat()}
    if event_id:
        event["event_id"] = event_id
    events.append(event)
    violation = req.violation_type.lower()
    db.execute(
        """
        UPDATE test_sessions
        SET tab_switch_count = COALESCE(tab_switch_count, 0) + %s,
            fullscreen_exit_count = COALESCE(fullscreen_exit_count, 0) + %s,
            copy_attempts = COALESCE(copy_attempts, 0) + %s,
            suspicion_score = %s, suspicious_events = %s
        WHERE session_id = %s
        """,
        (int("tab" in violation), int("fullscreen" in violation), int("copy" in violation),
         _calculate_suspicion_score(events, count), events, attempt_id),
    )
    if count >= MAX_ALLOWED_VIOLATIONS:
        result = _candidate_result(session, _finalize_assessment(db, session, _draft_submission(session), background_tasks, "disqualified"))
        return {"status": "finalized", "violation_count": count, "disqualified": True, "result": result}
    db.commit()
    return {"status": "logged", "violation_count": count, "disqualified": False}


@router.post("/autosave", name="auto_save")
def autosave_assessment(req: AutoSaveRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return auto_save(req, current_user, db)


def auto_save(req: AutoSaveRequest, current_user: User, db):
    _lock_sqlite_writes(db)
    session = _find_assessment_session(db, attempt_id=req.attempt_id, draft_only=True)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _assert_session_owner(current_user, session)
    _check_proctor_token(session, req.proctor_token)
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is closed.")
    if datetime.now(timezone.utc) >= _attempt_deadline(session):
        raise HTTPException(status_code=409, detail="The assessment deadline has passed.")

    revision = session.get("draft_revision") or 0
    if req.draft_revision is not None and req.draft_revision != revision:
        raise HTTPException(status_code=409, detail="A newer draft was saved. Reopen the attempt before saving again.")
    db.execute(
        """
        UPDATE test_sessions
        SET answers = %s, coding_submissions = %s, draft_revision = draft_revision + 1
        WHERE session_id = %s AND status = 'started' AND draft_revision = %s;
        """,
        (*_keep_closed_sections(session, req.answers, req.coding_submissions), str(session["session_id"]), revision),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Assessment draft changed. Reopen the attempt before saving again.")
    db.commit()
    return {"status": "saved", "draft_revision": revision + 1}


def _coding_question(db, req, current_user):
    if not req.code.strip():
        raise HTTPException(422, "Enter code before submitting.")
    session = _find_assessment_session(db, attempt_id=req.attempt_id)
    if not session:
        raise HTTPException(404, "Assessment session not found.")
    _assert_session_owner(current_user, session)
    _check_proctor_token(session, req.proctor_token)
    if session["status"] != "started" or datetime.now(timezone.utc) >= _attempt_deadline(session):
        raise HTTPException(409, "The assessment is closed to new code submissions.")
    question = next((question for question in session.get("questions") or []
                     if str(question.get("id")) == req.question_id and question.get("category") == "Coding"), None)
    if question is None:
        raise HTTPException(404, "Coding question not found in this assessment.")
    windows = _section_windows(session)
    now = datetime.now(timezone.utc)
    if windows and not any(name == "Coding" and opens <= now for name, opens, _ in windows):
        raise HTTPException(409, "The coding section has not opened yet.")
    return session, question


@router.post("/run-code")
def run_assessment_samples(req: GradeCodeRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        _, question = _coding_question(db, req, current_user)
        examples = question.get("examples") or []
    if not coding_grader.coding_cases(question):
        raise HTTPException(422, "Sample execution is unavailable for this coding question.")
    if not coding_grader.grading_slots.acquire(blocking=False):
        raise HTTPException(429, "The code runner is busy. Retry shortly.")
    try:
        comparator = question.get("comparator", "exact_tokens")
        runs = coding_grader.run_cases_batch(req.code, req.language, [example["input"] for example in examples])
        results = []
        for example, run in zip(examples, runs):
            output = run["stdout"] if run["code"] == 0 else run["stderr"]
            results.append({
                "input": example["input"],
                "expected": example["output"],
                "actual": output,
                "passed": run["code"] == 0 and coding_grader.compare_output(example["output"], output, comparator=comparator),
            })
        return {"results": results}
    except coding_grader.GraderUnavailable:
        raise HTTPException(503, "The code runner is temporarily unavailable.") from None
    finally:
        coding_grader.grading_slots.release()


@router.post("/grade-code")
async def grade_assessment_code(req: GradeCodeRequest, current_user: User = Depends(get_current_user)):
    # Wait briefly without occupying a worker thread or checking out a database
    # connection. A slot covers recording the verdict as well.
    deadline = _time.monotonic() + coding_grader.GRADING_SLOT_WAIT_SECONDS
    while not coding_grader.grading_slots.acquire(blocking=False):
        remaining = deadline - _time.monotonic()
        if remaining <= 0:
            raise HTTPException(
                status_code=429,
                detail="The code grader is busy. Retry shortly.",
                headers={"Retry-After": "1"},
            )
        await asyncio.sleep(min(0.05, remaining))
    try:
        return await run_in_threadpool(_grade_assessment_code, req, current_user)
    finally:
        coding_grader.grading_slots.release()


def _grade_assessment_code(req: GradeCodeRequest, current_user: User):
    attempt_id = req.attempt_id
    receipt = {"code": req.code, "language": req.language}
    with contextmanager(get_db_cursor)() as db:
        _lock_sqlite_writes(db)
        session, question = _coding_question(db, req, current_user)
        cases = coding_grader.coding_cases(question)
        if not cases:
            raise HTTPException(422, "This coding question is reviewed by the placement team.")
        grading = session.get("coding_grading") or {}
        if _active_coding_grade(grading):
            raise HTTPException(409, "A code submission is already being graded. Wait and retry.")
        previous = grading.get("grades", {}).get(req.question_id, {})
        if all(previous.get(key) == value for key, value in receipt.items()):
            return {"status": "graded"}
        if previous.get("submissions", 0) >= coding_grader.MAX_SUBMISSIONS_PER_QUESTION:
            raise HTTPException(429, "The coding submission limit for this question has been reached.")
        request_id = str(uuid.uuid4())
        grading["pending"] = {
            "request_id": request_id,
            "question_id": req.question_id,
            "expires_at": (datetime.now(timezone.utc) + timedelta(seconds=coding_grader.GRADING_LEASE_SECONDS)).isoformat(),
        }
        db.execute("UPDATE test_sessions SET coding_grading = %s WHERE session_id = %s", (grading, attempt_id))
        db.commit()

    try:
        comparator = question.get("comparator", "exact_tokens")
        if coding_grader.grade_code is coding_grader._DEFAULT_GRADE_CODE:
            detail = coding_grader.grade_code_detailed(req.code, req.language, cases, comparator=comparator)
            grade = {
                **receipt,
                "passed_cases": detail["passed_cases"],
                "total_cases": detail["total_cases"],
                "verdict": detail["verdict"],
                "runtime_ms": detail["runtime_ms"],
                "memory_kb": detail["memory_kb"],
                "submissions": previous.get("submissions", 0) + 1,
            }
        else:
            passed, total = coding_grader.grade_code(req.code, req.language, cases)
            grade = {**receipt, "passed_cases": passed, "total_cases": total, "submissions": previous.get("submissions", 0) + 1}
    except coding_grader.GraderUnavailable:
        grade = None

    with contextmanager(get_db_cursor)() as db:
        _lock_sqlite_writes(db)
        session = _find_assessment_session(db, attempt_id=attempt_id)
        grading = (session or {}).get("coding_grading") or {}
        pending = grading.get("pending", {})
        if not session or session["status"] != "started" or pending.get("request_id") != request_id:
            raise HTTPException(409, "The code submission is no longer active.")
        del grading["pending"]
        if grade is not None:
            grading.setdefault("grades", {})[req.question_id] = grade
        db.execute("UPDATE test_sessions SET coding_grading = %s WHERE session_id = %s", (grading, attempt_id))
        db.commit()
    if grade is None:
        raise HTTPException(503, "The code grader is temporarily unavailable. Your previous graded version is still saved.")
    return {"status": "graded"}


@router.post("/submit", name="submit_test")
def submit_assessment(req: SubmitTestRequest, background_tasks: BackgroundTasks, current_user: User = Depends(get_current_user)):
    # Acquire and use the cursor in the same worker, then release it before any
    # post-submit tasks run. Those tasks may need their own connection.
    with contextmanager(get_db_cursor)() as db:
        return submit_test(req, background_tasks, current_user, db)


def submit_test(req: SubmitTestRequest, background_tasks: BackgroundTasks, current_user: User, db):
    session = _find_assessment_session(db, attempt_id=req.attempt_id, prefer_saved_result=True)
    if not session:
        raise HTTPException(status_code=404, detail="Assessment session not found")
    _assert_session_owner(current_user, session)
    _check_proctor_token(session, req.proctor_token)
    if session["status"] in FINAL_ASSESSMENT_STATUSES:
        return _saved_result(db, session)
    if session["status"] != "started":
        raise HTTPException(status_code=409, detail="Assessment session is not active.")
    if datetime.now(timezone.utc) >= _attempt_deadline(session):
        return _candidate_result(session, _finalize_assessment(db, session, _draft_submission(session), background_tasks, "auto_submitted"))
    if req.draft_revision is not None and req.draft_revision != (session.get("draft_revision") or 0):
        raise HTTPException(status_code=409, detail="A newer draft was saved. Reopen the attempt before submitting again.")
    req.answers, req.coding_submissions = _keep_closed_sections(session, req.answers, req.coding_submissions)
    return _candidate_result(session, _finalize_assessment(db, session, req, background_tasks, "completed"))


def _finalize_assessment(db, session, req, background_tasks, final_status):
    grading = session.get("coding_grading") or {}
    if final_status != "disqualified" and _active_coding_grade(grading):
        raise HTTPException(409, "Code grading is still in progress. Please wait before submitting.")
    db.execute(
        "UPDATE test_sessions SET status = 'submitting' WHERE session_id = %s AND status = 'started'",
        (str(session["session_id"]),),
    )
    if db.rowcount != 1:
        raise HTTPException(status_code=409, detail="Assessment session is not active.")

    saved_questions = session.get("questions") or []
    report_questions = {str(q["id"]): q for q in saved_questions if isinstance(q, dict) and "id" in q}

    section_breakdown = {}

    detailed_report = []
    response_rows = []
    coding_grades = grading.get("grades", {})
    peer_coding_submissions = None

    for q_id, q_meta in report_questions.items():
        sec = q_meta.get("category", "Aptitude")
        if sec not in section_breakdown:
            section_breakdown[sec] = {"questions": 0, "attempted": 0, "correct": 0, "wrong": 0, "marks": 0.0, "max_marks": 0.0}
        section_breakdown[sec]["questions"] += 1
        section_breakdown[sec]["max_marks"] += float(q_meta.get("marks", 1))

        is_coding = (sec == "Coding" or q_meta.get("question_type") == "coding")
        is_scenario = (sec == "Real-World Scenarios" or q_meta.get("question_type") == "scenario" or "scenario" in q_id.lower())
        user_ans = req.answers.get(q_id, "")
        sub_coding = req.coding_submissions.get(q_id, {})

        is_attempted = False
        is_correct = False
        marks_awarded = 0.0
        coding_meta = {}

        if is_coding:
            sub_coding = sub_coding if isinstance(sub_coding, dict) else {}
            if isinstance(user_ans, str) and q_id in req.answers:
                sub_coding = {**sub_coding, "code": user_ans}
            draft_code = sub_coding.get("code")
            draft_code = draft_code if isinstance(draft_code, str) else ""
            grade = coding_grades.get(q_id)
            user_code = grade["code"] if grade else draft_code
            is_attempted, passed, total, is_correct, marks_awarded = _score_coding_submission(
                sub_coding, grade, q_meta.get("marks", 1), bool(q_meta.get("all_or_nothing")),
            )
            
            try:
                sols = json.loads(q_meta["answer"]) if isinstance(q_meta.get("answer"), str) else (q_meta.get("answer") or {})
            except Exception:
                sols = {}

            # Plagiarism check against other candidate submissions (fetched once per submit, not per coding question)
            other_codes = []
            if is_attempted:
                if peer_coding_submissions is None:
                    db.execute("""
                        SELECT coding_submissions FROM test_sessions
                        WHERE session_id <> %s AND coding_submissions IS NOT NULL
                        LIMIT 50;
                    """, (str(session.get("session_id")),))
                    peer_coding_submissions = list(db.fetchall() or [])
                for prev_sess in peer_coding_submissions:
                    cs = prev_sess.get("coding_submissions")
                    if isinstance(cs, str):
                        try: cs = json.loads(cs)
                        except Exception: cs = {}
                    if isinstance(cs, dict) and q_id in cs:
                        c_item = cs[q_id]
                        c_str = c_item.get("code") if isinstance(c_item, dict) else str(c_item)
                        if c_str:
                            other_codes.append(str(c_str))

            plag_info = check_code_plagiarism(user_code, other_codes)

            coding_meta = {
                "user_code": user_code,
                "language": grade["language"] if grade else sub_coding.get("language"),
                "grading_status": "graded" if grade else "unsubmitted" if coding_grader.coding_cases(q_meta) else "manual_review",
                **({"unsubmitted_draft": draft_code} if grade and draft_code != user_code and draft_code.strip() else {}),
                "optimal_code": sols.get("optimal_code", ""),
                "brute_code": sols.get("brute_code", ""),
                "time_complexity": sols.get("time_complexity", "O(N)"),
                "passed_cases": passed,
                "total_cases": total,
                "plagiarism_score": plag_info["score"],
                "plagiarism_flag": plag_info["flagged"],
                "plagiarism_warning": plag_info["warning"]
            }
        elif is_scenario:
            is_attempted, marks_awarded, is_correct, needs_manual_review = _score_scenario_submission(user_ans, q_meta)
        else:
            is_attempted = (user_ans is not None and str(user_ans).strip() != "")
            correct_opt = q_meta.get("correct_option", "A")
            is_correct = (user_ans == correct_opt)
            if is_attempted:
                if is_correct:
                    marks_awarded = float(q_meta.get("marks", 1))
                else:
                    marks_awarded = -float(q_meta.get("penalty", 0))

        if is_attempted:
            section_breakdown[sec]["attempted"] += 1

        if is_correct:
            section_breakdown[sec]["correct"] += 1
        elif is_attempted:
            section_breakdown[sec]["wrong"] += 1

        section_breakdown[sec]["marks"] += marks_awarded

        opts = q_meta.get("options") or []
        detailed_report.append({
            "id": q_id,
            "category": sec,
            "topic": q_meta.get("topic"),
            "difficulty": q_meta.get("difficulty"),
            "question": q_meta.get("question"),
            "options": opts,
            "correct_option": ("Manual review required" if needs_manual_review else "Evaluated by Engineering Rubrics") if is_scenario else (q_meta.get("correct_option") if not is_coding else None),
            "explanation": q_meta.get("explanation", ""),
            "user_answer": user_ans,
            "is_correct": is_correct,
            "marks_awarded": round(marks_awarded, 2),
            **({"needs_manual_review": needs_manual_review} if is_scenario else {}),
            "coding_details": coding_meta if is_coding else None,
            "question_type": "scenario" if is_scenario else ("coding" if is_coding else "mcq")
        })

        response_rows.append((
            str(uuid.uuid4()),
            str(session["session_id"]),
            sec,
            q_id,
            q_meta.get("question"),
            opts[0] if len(opts) > 0 else None,
            opts[1] if len(opts) > 1 else None,
            opts[2] if len(opts) > 2 else None,
            opts[3] if len(opts) > 3 else None,
            str(user_ans) if user_ans is not None else None,
            "Evaluated by Rubrics" if is_scenario else q_meta.get("correct_option"),
            is_correct,
            round(marks_awarded, 2),
            q_meta.get("difficulty", "Medium"),
            q_meta.get("topic", "General"),
            q_meta.get("explanation", "")
        ))

    score_total = sum(sec_data["marks"] for sec_data in section_breakdown.values())
    total_q_count = len(report_questions)
    total_attempted = sum(sec_data["attempted"] for sec_data in section_breakdown.values())
    total_correct = sum(sec_data["correct"] for sec_data in section_breakdown.values())
    total_wrong = sum(sec_data["wrong"] for sec_data in section_breakdown.values())
    unanswered_count = total_q_count - total_attempted
    max_marks = sum(float(q.get("marks", 1)) for q in report_questions.values())
    if max_marks <= 0:
        max_marks = float(total_q_count)
    percentage = round((score_total / max_marks * 100.0), 2) if max_marks > 0 else 0.0
    percentage = min(100.0, percentage)

    # Save to test_sessions table
    try:
        db.execute(
            """
            UPDATE test_sessions
            SET status = %s,
                end_time = CURRENT_TIMESTAMP,
                answers = %s,
                coding_submissions = %s,
                attempted = %s,
                correct = %s,
                wrong = %s,
                unanswered = %s,
                total_marks = %s,
                percentage = %s
            WHERE session_id = %s AND status = 'submitting';
            """,
            (
                final_status,
                req.answers or {},
                req.coding_submissions or {},
                total_attempted,
                total_correct,
                total_wrong,
                unanswered_count,
                round(score_total, 2),
                percentage,
                str(session["session_id"])
            )
        )
        if db.rowcount != 1:
            raise HTTPException(status_code=409, detail="Assessment submission was already processed.")
    except Exception as e:
        if isinstance(e, HTTPException):
            raise
        raise HTTPException(status_code=503, detail="Assessment submission could not be persisted.") from e

    # Save section_results
    try:
        for sec_name, sec_info in section_breakdown.items():
            if sec_info["questions"] > 0:
                sec_pct = round(sec_info["marks"] / (sec_info["max_marks"] or sec_info["questions"]) * 100.0, 2)
                db.execute(
                    """
                    INSERT INTO section_results (session_id, section_name, questions, attempted, correct, wrong, unanswered, marks, percentage)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s);
                    """,
                    (
                        str(session["session_id"]),
                        sec_name,
                        sec_info["questions"],
                        sec_info["attempted"],
                        sec_info["correct"],
                        sec_info["wrong"],
                        sec_info["questions"] - sec_info["attempted"],
                        round(sec_info["marks"], 2),
                        sec_pct
                    )
                )
    except Exception as e:
        raise HTTPException(status_code=503, detail="Assessment results could not be persisted.") from e

    # Save question_responses
    try:
        if response_rows:
            _safe_execute_values(
                db,
                """
                INSERT INTO question_responses (
                    response_id, session_id, section, question_id, question_text,
                    option_a, option_b, option_c, option_d,
                    selected_option, correct_option, is_correct, marks_awarded,
                    difficulty, topic, explanation
                )
                VALUES %s;
                """,
                response_rows
            )
    except Exception as e:
        raise HTTPException(status_code=503, detail="Assessment responses could not be persisted.") from e

    # ── Record in dedicated fixly_test_submissions table & file backup ──
    try:
        # 1. Fetch violations logged for this session
        v_rows = []
        db.execute(
            "SELECT type, details, created_at FROM violations WHERE attempt_id = %s ORDER BY created_at ASC;",
            (str(session["session_id"]),)
        )
        v_rows = db.fetchall() or []

        v_list = [
            {"type": v.get("type"), "details": v.get("details"), "time": str(v.get("created_at"))}
            for v in v_rows
        ] if v_rows else []
        v_count = len(v_list)

        result = {
            "status": "success",
            "assessment_status": final_status,
            "violation_count": v_count,
            "score": {
                "aptitude": round(section_breakdown.get("Aptitude", {}).get("marks", 0.0), 2),
                "verbal": round(section_breakdown.get("Verbal", {}).get("marks", 0.0), 2),
                "comp_fundamentals": round(section_breakdown.get("Computer_Fundamentals", {}).get("marks", 0.0), 2),
                "coding": round(section_breakdown.get("Coding", {}).get("marks", 0.0), 2),
                "total": round(score_total, 2),
                "percentage": percentage
            },
            "report": detailed_report
        }
        if str(session.get("test_id") or "").startswith("scheduled-"):
            result["report"] = []
            result["scheduled_assessment"] = True
            result["score"]["max_marks"] = round(max_marks, 2)
            result["score"]["attempted"] = total_attempted
            result["score"]["question_count"] = total_q_count
            db.execute(
                "INSERT INTO trainer_test_results (session_id, result_data) VALUES (%s,%s)",
                (str(session["session_id"]), json.dumps(result)),
            )
            db.commit()
            return result

        # 2. Extract clean question answers breakdown
        each_question_answer = [
            {
                "question_id": r.get("id"),
                "category": r.get("category"),
                "topic": r.get("topic"),
                "difficulty": r.get("difficulty"),
                "question_type": r.get("question_type"),
                "question": r.get("question"),
                "options": r.get("options"),
                "student_answer": r.get("user_answer") or "(unattempted)",
                "correct_option": r.get("correct_option"),
                "is_correct": bool(r.get("is_correct")),
                "marks_awarded": float(r.get("marks_awarded", 0.0)),
                "explanation": r.get("explanation", ""),
                **({"coding_meta": r["coding_details"]} if (r.get("coding_details") or {}).get("user_code") else {})
            }
            for r in detailed_report
        ]

        # 3. Determine candidate track / role
        student_roll = session.get("student_roll_number") or ""
        roster_match = next((s for s in _get_roster() if s.get("roll_number", "").upper() == student_roll.upper()), None)
        candidate_role = roster_match.get("role") if roster_match else (session.get("role") or "Mobile App Developer Intern")

        sub_record = {
            "session_id": str(session["session_id"]),
            "student_name": session.get("student_name") or "Candidate",
            "roll_number": student_roll,
            "role": candidate_role,
            "branch": session.get("branch") or "CSE",
            "total_marks": round(score_total, 2),
            "max_marks": max_marks,
            "percentage": percentage,
            "total_questions": total_q_count,
            "attempted": total_attempted,
            "correct_count": total_correct,
            "wrong_count": total_wrong,
            "unanswered_count": unanswered_count,
            "question_answers": _make_json_serializable(each_question_answer),
            "violations_count": v_count,
            "violations_log": _make_json_serializable(v_list),
            "status": final_status,
            "submitted_at": datetime.now(timezone.utc).isoformat()
        }

        db.execute(
            """
            INSERT INTO fixly_test_submissions (
                session_id, student_name, roll_number, role, branch,
                total_marks, max_marks, percentage, total_questions, attempted,
                correct_count, wrong_count, unanswered_count,
                question_answers, violations_count, violations_log, status, response_payload
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
            """,
            (
                sub_record["session_id"],
                sub_record["student_name"],
                sub_record["roll_number"],
                sub_record["role"],
                sub_record["branch"],
                sub_record["total_marks"],
                sub_record["max_marks"],
                sub_record["percentage"],
                sub_record["total_questions"],
                sub_record["attempted"],
                sub_record["correct_count"],
                sub_record["wrong_count"],
                sub_record["unanswered_count"],
                sub_record["question_answers"],
                sub_record["violations_count"],
                sub_record["violations_log"],
                sub_record["status"],
                result,
            )
        )

        # Persist the session status, per-question rows, section totals, outbox
        # records, and submission record in a single ACID commit before reconciling.
        from modules.college_sync.outbox import enqueue_post_submit_events, reconcile_pending_outbox

        coding_analytics_items = []
        if coding_grades and final_status != "disqualified":
            for question_id, grade in coding_grades.items():
                question = report_questions[question_id]
                passed, total = grade["passed_cases"], grade["total_cases"]
                title = (question.get("question") or question_id).partition("\n")[0].removeprefix("### ")
                coding_analytics_items.append({
                    "user_id": session["student_roll_number"],
                    "problem_id": question_id,
                    "title": title[:300],
                    "language": grade["language"],
                    "code": grade["code"],
                    "verdict": "accepted" if passed == total else "wrong answer",
                    "passed": passed,
                    "total": total,
                    "assessment_graded": True,
                })
        # Durability contract: assessment rows and their outbox events commit
        # atomically. Never swallow an outbox failure here - let it propagate so
        # the transaction owner rolls the whole submission back and the caller
        # receives a retryable 503 instead of a false success.
        enqueue_post_submit_events(
            session_id=str(session["session_id"]),
            sub_record=sub_record,
            coding_analytics_items=coding_analytics_items or None,
            db=db,
        )
        db.commit()
    except HTTPException:
        # Preserve deliberate, pre-commit HTTP errors (for example duplicate
        # submission 409s) instead of mislabelling them as persistence failures.
        raise
    except Exception as e:
        raise HTTPException(status_code=503, detail="Assessment result record could not be persisted.") from e

    # The transaction is committed above. Scheduling post-commit work is
    # best-effort and must never turn a persisted submission into a 503 (which
    # would invite a retry and misrepresent what actually happened).
    try:
        background_tasks.add_task(reconcile_pending_outbox, session_id=str(session["session_id"]), limit=10)
        if getattr(settings, "ENABLE_REQUEST_FILE_BACKUPS", False):
            background_tasks.add_task(_save_submission_file_backup, sub_record)
    except Exception as schedule_err:
        logger.warning("Post-submit scheduling warning (%s)", type(schedule_err).__name__)
    return result


@router.get("/fixly/submissions")
def get_fixly_submissions(role: Optional[str] = None, roll_number: Optional[str] = None, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    query = """
        SELECT id, session_id, student_name, roll_number, role, branch,
               total_marks, max_marks, percentage, total_questions, attempted,
               correct_count, wrong_count, unanswered_count,
               question_answers, violations_count, violations_log, status, submitted_at
        FROM fixly_test_submissions
        WHERE 1=1
    """
    params = []
    if role:
        query += " AND role ILIKE %s"
        params.append(f"%{role}%")
    if roll_number:
        query += " AND roll_number ILIKE %s"
        params.append(f"%{roll_number}%")
    query += " ORDER BY submitted_at DESC;"
    
    db.execute(query, tuple(params) if params else None)
    rows = db.fetchall() or []
    return {"status": "success", "count": len(rows), "submissions": rows}


@router.get("/fixly/submissions/{submission_id}")
def get_fixly_submission_detail(submission_id: str, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    db.execute(
        """
        SELECT * FROM fixly_test_submissions 
        WHERE id::text = %s OR session_id::text = %s 
        LIMIT 1;
        """,
        (submission_id, submission_id)
    )
    row = db.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Submission not found")
    return {"status": "success", "submission": row}


@router.post("/fixly/submit-direct")
def submit_fixly_direct(req: DirectFixlySubmissionRequest, background_tasks: BackgroundTasks, admin: User = Depends(require_admin), db=Depends(get_db_cursor)):
    # Writes an admin-supplied score with no graded attempt behind it (LV2-047), so it
    # is off unless an operator turns it on for a one-off import, and every use is logged.
    if os.environ.get("ENABLE_DIRECT_SCORE_IMPORT", "false").strip().lower() != "true":
        raise HTTPException(status_code=404, detail="Not Found")
    sess_id = req.session_id or str(uuid.uuid4())
    logger.warning("Direct score import by admin %s for session %s", admin.id, sess_id)
    total_q = req.total_questions or len(req.question_answers or []) or 20
    
    sub_record = {
        "session_id": sess_id,
        "student_name": req.student_name,
        "roll_number": req.roll_number.strip().upper(),
        "role": req.role or "Mobile App Developer Intern",
        "branch": req.branch or "CSE",
        "total_marks": round(req.total_marks, 2),
        "max_marks": round(req.max_marks or 20.0, 2),
        "percentage": round(req.percentage, 2),
        "total_questions": total_q,
        "attempted": req.attempted or 0,
        "correct_count": req.correct_count or 0,
        "wrong_count": req.wrong_count or 0,
        "unanswered_count": req.unanswered_count or 0,
        "question_answers": _make_json_serializable(req.question_answers or []),
        "violations_count": req.violations_count or 0,
        "violations_log": _make_json_serializable(req.violations_log or []),
        "status": req.status or "completed",
        "submitted_at": datetime.now(timezone.utc).isoformat()
    }
    
    # 1. Save to Database (PostgreSQL / SQLite)
    try:
        db.execute(
            """
            INSERT INTO fixly_test_submissions (
                session_id, student_name, roll_number, role, branch,
                total_marks, max_marks, percentage, total_questions, attempted,
                correct_count, wrong_count, unanswered_count,
                question_answers, violations_count, violations_log, status
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
            """,
            (
                sess_id,
                sub_record["student_name"],
                sub_record["roll_number"],
                sub_record["role"],
                sub_record["branch"],
                sub_record["total_marks"],
                sub_record["max_marks"],
                sub_record["percentage"],
                sub_record["total_questions"],
                sub_record["attempted"],
                sub_record["correct_count"],
                sub_record["wrong_count"],
                sub_record["unanswered_count"],
                sub_record["question_answers"],
                sub_record["violations_count"],
                sub_record["violations_log"],
                sub_record["status"]
            )
        )
        db.commit()
    except Exception as e:
        raise HTTPException(status_code=503, detail="Submission could not be persisted.") from e

    # 2. Save fail-proof disk backup
    _save_submission_file_backup(sub_record)

    # 3. Save to dedicated bulk_test_submissions table with date
    try:
        from modules.college_sync.cdc import save_to_bulk_test_table
        save_to_bulk_test_table(sub_record)
    except Exception as _bte:
        print(f"[BULK TEST TABLE WARNING] {_bte}")

    # 4. Non-blocking real-time sync to CDC HITAM
    try:
        from modules.college_sync.cdc import dispatch_to_cdc_hitam_sync
        background_tasks.add_task(dispatch_to_cdc_hitam_sync, sub_record)
    except Exception as _cdce:
        print(f"[CDC DISPATCH WARNING] {_cdce}")

    return {
        "status": "success", 
        "message": "Saved to fixly_test_submissions and persistent disk backup",
        "student_name": sub_record["student_name"],
        "roll_number": sub_record["roll_number"]
    }


@router.get("/fixly/export-excel")
def export_fixly_excel_endpoint(_admin=Depends(require_admin)):
    """Download the complete candidate test submissions directly as an Excel file (.xlsx)"""
    import sys
    backend_path = os.path.join(os.path.dirname(__file__), "..", "..")
    if backend_path not in sys.path:
        sys.path.insert(0, backend_path)
    from modules.assessment.export_results import export_to_excel
    out_path = export_to_excel()
    if not out_path or not os.path.exists(out_path):
        raise HTTPException(status_code=404, detail="No test submissions recorded yet.")
    
    return FileResponse(
        out_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=os.path.basename(out_path)
    )


@router.post("/feedback")
def feedback_route(req: CandidateFeedbackRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return submit_candidate_feedback(req, current_user, db)


def submit_candidate_feedback(req: CandidateFeedbackRequest, current_user: User, db):
    candidate_roll = (req.roll_number or "").strip()
    if req.attempt_id:
        db.execute(
            "SELECT session_id, student_roll_number FROM test_sessions WHERE session_id::text = %s",
            (req.attempt_id,),
        )
        feedback_session = db.fetchone()
        if not feedback_session:
            raise HTTPException(status_code=404, detail="Assessment session not found")
        _assert_session_owner(current_user, feedback_session)
        candidate_roll = str(feedback_session.get("student_roll_number") or "")
    if not candidate_roll:
        raise HTTPException(status_code=400, detail="An owned assessment session is required")
    _assert_candidate_identity(current_user, candidate_roll)
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    tags = [str(tag)[:50] for tag in (req.tags or [])][:20]
    db.execute(
        "INSERT INTO candidate_feedback (feedback_id, attempt_id, roll_number, rating, tags, comments) VALUES (%s, %s, %s, %s, %s, %s)",
        (str(uuid.uuid4()), req.attempt_id, candidate_roll.strip().upper(), req.rating, json.dumps(tags), req.comments),
    )
    db.commit()
    return {"status": "success", "message": "Feedback submitted successfully."}


# ------------------------------------------------------------
# ANALYTICS & ADMIN DASHBOARD ENDPOINTS
# ------------------------------------------------------------

@router.get("/analytics/{session_id}")
def session_analytics_route(session_id: str, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return get_session_analytics(session_id, current_user, db)


def get_session_analytics(session_id: str, current_user: User, db):
    """Fetch comprehensive post-assessment analytics."""
    db.execute(
        """
        SELECT session_id, test_id, student_roll_number, student_name, branch, year,
               start_time, end_time, status, total_questions, attempted, correct, wrong, unanswered,
               total_marks, percentage, suspicion_score, suspicious_events
        FROM test_sessions
        WHERE session_id::text = %s;
        """,
        (session_id,)
    )
    session = db.fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Session analytics not found")
    _assert_session_owner(current_user, session)
    if current_user.role != "admin" and str(session.get("test_id") or "").startswith("scheduled-"):
        raise HTTPException(status_code=403, detail="Results of this test are available to the placement team only.")

    db.execute(
        """
        SELECT section_name, questions, attempted, correct, wrong, unanswered, marks, percentage
        FROM section_results
        WHERE session_id::text = %s;
        """,
        (session_id,)
    )
    sections = db.fetchall()

    db.execute(
        """
        SELECT topic, is_correct, count(*) as count
        FROM question_responses
        WHERE session_id::text = %s
        GROUP BY topic, is_correct;
        """,
        (session_id,)
    )
    topic_stats = db.fetchall()

    strong_topics = list({t["topic"] for t in topic_stats if t.get("is_correct")})
    weak_topics = list({t["topic"] for t in topic_stats if not t.get("is_correct") and t.get("topic") not in strong_topics})

    return {
        "session": session,
        "sections": sections,
        "strong_topics": strong_topics[:5],
        "weak_topics": weak_topics[:5],
        "accuracy": round((session["correct"] / float(session["attempted"]) * 100.0) if session["attempted"] > 0 else 0.0, 2),
        "recommendation": "Focus review on: " + (", ".join(weak_topics[:3]) if weak_topics else "Advanced Problem Solving")
    }


@router.get("/admin/sessions")
def get_admin_sessions(
    search: Optional[str] = None,
    status: Optional[str] = None,
    branch: Optional[str] = None,
    _admin=Depends(require_admin),
    db=Depends(get_db_cursor),
):
    """Admin search & filter interface across test sessions."""
    query = """
        SELECT session_id, student_roll_number, student_name, branch, year,
               start_time, end_time, status, total_marks, percentage, suspicion_score
        FROM test_sessions
        WHERE 1=1
    """
    params = []

    if search:
        query += " AND (student_roll_number ILIKE %s OR student_name ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%"])
    if status:
        query += " AND status = %s"
        params.append(status)
    if branch:
        query += " AND branch = %s"
        params.append(branch)

    query += " ORDER BY start_time DESC LIMIT 100;"
    db.execute(query, tuple(params))
    rows = db.fetchall()
    return {"sessions": rows}


@router.get("/admin/session/{session_id}")
def get_admin_session_detail(session_id: str, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    """Timeline audit replay & detailed response breakdown for proctors."""
    db.execute("SELECT * FROM test_sessions WHERE session_id::text = %s;", (session_id,))
    session = db.fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    db.execute("SELECT * FROM question_responses WHERE session_id::text = %s ORDER BY created_at ASC;", (session_id,))
    responses = db.fetchall()

    return {
        "session": session,
        "responses": responses,
        "suspicious_events": session.get("suspicious_events") or []
    }


@router.get("/admin/export")
def export_admin_sessions_csv(test_id: Optional[str] = None, _admin=Depends(require_admin),
                              db=Depends(get_db_cursor)):
    """Export student assessment results to CSV, for one test when test_id is given."""
    if test_id and test_id.startswith("scheduled-"):
        from modules.assessment.scheduled_tests import result_sheet

        monitor = get_assessment_drive_monitor(db, test_id)
        names = {str(s.get("roll_number") or "").strip().upper(): s.get("name") for s in _get_roster()}
        output = io.StringIO()
        csv.writer(output).writerows(result_sheet(monitor, names))
        # The marker at the start lets Excel read names with non-English letters.
        return Response(content="\ufeff" + output.getvalue(), media_type="text/csv",
                        headers={"Content-Disposition": "attachment; filename=test_results.csv"})
    where = "WHERE test_id = %s" if test_id else ""
    db.execute(
        f"""
        SELECT student_roll_number, student_name, branch, year, status,
               total_marks, percentage, attempted, correct, wrong, suspicion_score, start_time
        FROM test_sessions
        {where}
        ORDER BY start_time DESC;
        """,
        (test_id,) if test_id else (),
    )
    rows = db.fetchall()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Roll Number", "Student Name", "Branch", "Year", "Status",
        "Total Marks", "Percentage", "Attempted", "Correct", "Wrong", "Suspicion Score", "Start Time"
    ])
    for r in rows:
        writer.writerow([
            r["student_roll_number"], r["student_name"], r["branch"], r["year"], r["status"],
            r["total_marks"], r["percentage"], r["attempted"], r["correct"], r["wrong"], r["suspicion_score"], r["start_time"]
        ])

    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=placement_assessment_results.csv"}
    )


# -------------------------------------------------------------
# Multi-Tenant Startup Admin Panel & Candidate Routing APIs
# -------------------------------------------------------------
from modules.assessment import multi_tenant_service

@router.get("/catalog")
def get_assessment_catalog():
    """Fetch startup catalog with categorized ongoing, upcoming, and past test drives."""
    with contextmanager(get_db_cursor)() as db:
        return multi_tenant_service.get_all_tests_catalog(db)

@router.get("/lookup-candidate")
def lookup_candidate_route(identifier: str = Query(...), current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return lookup_candidate(identifier, current_user, db)


def lookup_candidate(identifier: str, current_user: User, db):
    """Validates candidate eligibility by Roll Number or Email, checking timing and test status."""
    return multi_tenant_service.lookup_candidate_assessment(
        db,
        _authorized_lookup_identifier(current_user, identifier),
        exact_roll=current_user.role != "admin",
    )

@router.get("/admin/tests/{test_id}/live")
def get_test_live_monitoring(test_id: str, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    """Full real-time command center: in-progress, completed, not started, live timer & violations."""
    return get_assessment_drive_monitor(db, test_id)


def get_assessment_drive_monitor(db, test_id: str):
    if test_id.startswith("scheduled-"):
        from modules.assessment.question_bank_admin import ensure_question_bank_schema
        from modules.assessment.scheduled_tests import get_scheduled_monitor

        ensure_question_bank_schema(db)
        multi_tenant_service.init_multi_tenant_tables(db)
        return get_scheduled_monitor(db, test_id)
    return multi_tenant_service.get_test_live_monitor(db, test_id)

class CreateTestRequest(BaseModel):
    company_name: str
    company_logo: Optional[str] = ""
    test_name: str
    role_track: str = "Full Stack Developer"
    start_time: str
    end_time: str
    duration_minutes: int = 60
    total_marks: float = 70.0
    pass_percentage: float = 50.0
    roster: List[Dict[str, Any]] = []
    questions: List[Dict[str, Any]] = []

@router.post("/admin/tests")
def create_test_assessment(payload: CreateTestRequest, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    """Creates a new assessment test for a startup, with roster candidates and questions."""
    data = payload.model_dump() if hasattr(payload, "model_dump") else payload.dict()
    return multi_tenant_service.create_assessment_test(db, data)

class RetakeGrantRequest(BaseModel):
    roll_number: str = Field(..., min_length=1, max_length=50)
    reason: str = Field(..., min_length=5, max_length=500)


@router.post("/admin/tests/{test_id}/retake-grants")
def grant_retake(test_id: str, req: RetakeGrantRequest, admin: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Allow one more attempt for a student who has finished a test (audited)."""
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    roll = req.roll_number.strip().upper()
    if _latest_finished_attempt(db, roll, test_id) is None:
        raise HTTPException(409, "This student has no finished attempt on this test.")
    if _open_retake_grant(db, test_id, roll):
        raise HTTPException(409, "This student already has an unused retake.")
    grant_id = str(uuid.uuid4())
    db.execute(
        "INSERT INTO assessment_retake_grants (grant_id, test_id, roll_number, granted_by, reason) VALUES (%s, %s, %s, %s, %s)",
        (grant_id, test_id, roll, admin.id, req.reason.strip()),
    )
    db.commit()
    logger.info("Retake granted on %s by admin %s (grant %s)", test_id, admin.id, grant_id)
    return {"status": "success", "grant_id": grant_id}


class ResetCandidateRequest(BaseModel):
    roll_number: str = Field(..., min_length=1, max_length=100)
    session_id: str = Field(..., min_length=1, max_length=100)

@router.post("/admin/tests/{test_id}/candidate-reset")
def reset_candidate_attempt(test_id: str, req: ResetCandidateRequest, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    """Clear the selected active monitoring record after a disconnection."""
    return multi_tenant_service.reset_candidate_session(db, test_id, req.roll_number, req.session_id)

class HeartbeatRequest(ProctoredAttemptRequest):
    test_id: Optional[str] = "default"
    roll_number: str
    student_name: Optional[str] = "Candidate"
    session_id: Optional[str] = ""
    current_question: int = 1
    violations: int = 0

@router.post("/heartbeat")
def candidate_heartbeat_route(req: HeartbeatRequest, current_user: User = Depends(get_current_user)):
    with contextmanager(get_db_cursor)() as db:
        return candidate_heartbeat(req, current_user, db)


def candidate_heartbeat(req: HeartbeatRequest, current_user: User, db):
    """Live heartbeat from candidate browser during assessment."""
    _assert_candidate_identity(current_user, req.roll_number)
    test_id = req.test_id or "default"
    _lock_sqlite_writes(db)
    session_id = req.session_id or ""
    if not session_id:
        raise HTTPException(404, "Assessment attempt not found.")
    session = _find_assessment_session(db, attempt_id=session_id)
    if not session or session["student_roll_number"] != req.roll_number.strip().upper():
        raise HTTPException(404, "Assessment attempt not found.")
    _assert_session_owner(current_user, session)
    _check_proctor_token(session, req.proctor_token)
    if session["status"] != "started" or datetime.now(timezone.utc) >= _attempt_deadline(session):
        return {"status": "closed"}
    # The default runner also serves older drive rosters whose monitor uses a separate ID.
    if session["test_id"] != PLACEMENT_TEST_ID:
        test_id = session["test_id"]
    elif test_id.startswith("scheduled-"):
        raise HTTPException(404, "Assessment attempt not found.")
    return multi_tenant_service.heartbeat_candidate_session(
        db, test_id, req.roll_number, session["student_name"], session_id, req.current_question,
        len(counted_events(session.get("suspicious_events"))),
    )

class BulkAssignRequest(BaseModel):
    emails_or_rolls: List[str]
    branch: Optional[str] = "CSE"
    role: Optional[str] = "Technology Intern"

@router.post("/admin/tests/{test_id}/bulk-assign")
def bulk_assign_candidates_endpoint(test_id: str, payload: BulkAssignRequest, _admin=Depends(require_admin), db=Depends(get_db_cursor)):
    """Bulk enrolls candidates into a test roster by email or roll numbers."""
    return multi_tenant_service.bulk_assign_to_test(
        db, test_id, payload.emails_or_rolls, payload.branch or "CSE", payload.role or "Technology Intern"
    )


@router.get("/admin/governance/outbox")
def get_governance_outbox_status(_admin=Depends(require_admin)):
    """Return durable submission outbox backlog metrics (LEV-005)."""
    from modules.college_sync.outbox import get_outbox_summary

    return {"status": "ok", "outbox": get_outbox_summary()}


@router.post("/admin/governance/outbox/reconcile")
def trigger_outbox_reconciliation(_admin=Depends(require_admin)):
    """Manually reconcile due submission outbox events (LEV-005)."""
    from modules.college_sync.outbox import get_outbox_summary, reconcile_pending_outbox

    stats = reconcile_pending_outbox(limit=50)
    return {"status": "ok", "reconciled": stats, "outbox": get_outbox_summary()}


