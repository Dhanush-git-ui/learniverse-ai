"""Isolated SQLite staging database layer for Astra Commercial API Ingestion Engine."""
from __future__ import annotations

import csv
import json
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Literal

from astra_engine.models import (
    NormalizedHiringGuide,
    NormalizedOpening,
    NormalizedQuestion,
    assert_no_pii_payload,
)


class SyncOverlapError(RuntimeError):
    """Raised when an overlapping synchronization run is already in progress."""


DEFAULT_PERMISSIONS: list[tuple[str, str]] = [
    ("production_api_verified", "Commercial API verified live against production base URL"),
    ("commercial_pricing_verified", "Commercial API pricing and billing rates verified"),
    ("permanent_storage_rights", "Permitted to store Commercial API records persistently"),
    ("student_display_rights", "Permitted to display Astra records to Learniverse students"),
    ("redistribution_rights", "Permitted to redistribute or expose records via Learniverse AI"),
    ("rag_embedding_rights", "Permitted to embed educational records for RAG retrieval"),
    ("job_sync_rights", "Permitted to run automated 72h production job synchronization"),
    ("commercial_usage_rights", "Active paid commercial plan and explicit legal usage clearance"),
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return cleaned or "unknown"


def _json_or_none(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    careers_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    dataset_scope TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS career_roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT,
    level TEXT,
    source_dataset TEXT NOT NULL,
    is_synthetic INTEGER NOT NULL DEFAULT 1,
    discovered_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS questions (
    record_id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    question_type TEXT,
    difficulty TEXT,
    category TEXT,
    company_name TEXT,
    company_id INTEGER REFERENCES companies(id),
    question_text TEXT NOT NULL,
    answer_text TEXT,
    explanation_text TEXT,
    options_json TEXT,
    solutions_json TEXT,
    test_cases_json TEXT,
    teaching_payload_json TEXT,
    synthetic INTEGER NOT NULL DEFAULT 1,
    content_hash TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS question_topics (
    question_id TEXT NOT NULL REFERENCES questions(record_id) ON DELETE CASCADE,
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    PRIMARY KEY (question_id, topic_id)
);

CREATE TABLE IF NOT EXISTS company_preparation (
    record_id TEXT PRIMARY KEY,
    company_id INTEGER REFERENCES companies(id),
    company_name TEXT NOT NULL,
    hiring_type TEXT,
    difficulty TEXT,
    test_platform TEXT,
    overview TEXT,
    eligibility_json TEXT,
    recruitment_rounds_json TEXT,
    test_sections_json TEXT,
    interview_rounds_json TEXT,
    key_topics_json TEXT,
    preparation_tips_json TEXT,
    careers_url TEXT,
    last_verified_at TEXT,
    synthetic INTEGER NOT NULL DEFAULT 1,
    content_hash TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
    record_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    company_id INTEGER REFERENCES companies(id),
    company_name TEXT NOT NULL,
    location TEXT,
    work_mode TEXT,
    category TEXT,
    level TEXT,
    description TEXT,
    apply_url TEXT,
    experience TEXT,
    salary TEXT,
    eligibility TEXT,
    posted_at TEXT,
    deadline_at TEXT,
    fresher_eligible INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    expired_at TEXT,
    synthetic INTEGER NOT NULL DEFAULT 1,
    content_hash TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS internships (
    record_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    company_id INTEGER REFERENCES companies(id),
    company_name TEXT NOT NULL,
    location TEXT,
    work_mode TEXT,
    category TEXT,
    level TEXT,
    description TEXT,
    apply_url TEXT,
    experience TEXT,
    stipend TEXT,
    duration_months INTEGER,
    has_ppo INTEGER,
    eligibility TEXT,
    posted_at TEXT,
    deadline_at TEXT,
    fresher_eligible INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    expired_at TEXT,
    synthetic INTEGER NOT NULL DEFAULT 1,
    content_hash TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_skills (
    opening_id TEXT NOT NULL,
    opening_type TEXT NOT NULL CHECK (opening_type IN ('job', 'internship')),
    skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    PRIMARY KEY (opening_id, opening_type, skill_id)
);

CREATE TABLE IF NOT EXISTS job_role_mappings (
    opening_id TEXT NOT NULL,
    opening_type TEXT NOT NULL CHECK (opening_type IN ('job', 'internship')),
    role_id INTEGER NOT NULL REFERENCES career_roles(id) ON DELETE CASCADE,
    confidence REAL NOT NULL DEFAULT 1.0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (opening_id, opening_type, role_id)
);

CREATE TABLE IF NOT EXISTS synchronization_history (
    run_id TEXT PRIMARY KEY,
    pipeline TEXT NOT NULL,
    environment TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    last_cursor TEXT,
    filter_fingerprint TEXT,
    pages_fetched INTEGER NOT NULL DEFAULT 0,
    records_received INTEGER NOT NULL DEFAULT 0,
    records_inserted INTEGER NOT NULL DEFAULT 0,
    records_updated INTEGER NOT NULL DEFAULT 0,
    records_unchanged INTEGER NOT NULL DEFAULT 0,
    records_expired INTEGER NOT NULL DEFAULT 0,
    records_invalid INTEGER NOT NULL DEFAULT 0,
    failed_requests INTEGER NOT NULL DEFAULT 0,
    billed_paise INTEGER NOT NULL DEFAULT 0,
    error_summary TEXT
);

CREATE TABLE IF NOT EXISTS api_usage (
    idempotency_key TEXT PRIMARY KEY,
    run_id TEXT REFERENCES synchronization_history(run_id),
    dataset TEXT NOT NULL,
    environment TEXT NOT NULL,
    method TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    request_fingerprint TEXT NOT NULL,
    cursor_sent TEXT,
    next_cursor TEXT,
    status_code INTEGER,
    error_code TEXT,
    replayed INTEGER NOT NULL DEFAULT 0,
    billed_paise INTEGER NOT NULL DEFAULT 0,
    outcome_unconfirmed INTEGER NOT NULL DEFAULT 0,
    latency_ms REAL,
    requested_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS source_permissions (
    permission_key TEXT PRIMARY KEY,
    granted INTEGER NOT NULL DEFAULT 0,
    environment TEXT NOT NULL DEFAULT 'development',
    notes TEXT,
    verified_at TEXT
);

CREATE TABLE IF NOT EXISTS api_discovery_snapshots (
    dataset TEXT NOT NULL,
    environment TEXT NOT NULL,
    total_count INTEGER NOT NULL DEFAULT 0,
    observed_at TEXT,
    filters_json TEXT NOT NULL,
    discovered_at TEXT NOT NULL,
    PRIMARY KEY (dataset, environment)
);

CREATE INDEX IF NOT EXISTS idx_questions_source ON questions(source);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_internships_status ON internships(status);
CREATE INDEX IF NOT EXISTS idx_sync_pipeline_status ON synchronization_history(pipeline, environment, status);
CREATE INDEX IF NOT EXISTS idx_api_usage_run ON api_usage(run_id);
"""


class StagingDatabase:
    """Thread-safe / single-writer SQLite staging storage completely isolated from Learniverse production DB."""

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)
            for key, notes in DEFAULT_PERMISSIONS:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO source_permissions (permission_key, granted, environment, notes)
                    VALUES (?, 0, 'development', ?)
                    """,
                    (key, notes),
                )

    def get_permissions(self) -> dict[str, bool]:
        with self.connect() as conn:
            rows = conn.execute("SELECT permission_key, granted FROM source_permissions").fetchall()
        return {row["permission_key"]: bool(row["granted"]) for row in rows}

    def set_permission(self, key: str, granted: bool, environment: str = "development", notes: str | None = None) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO source_permissions (permission_key, granted, environment, notes, verified_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(permission_key) DO UPDATE SET
                    granted = excluded.granted,
                    environment = excluded.environment,
                    notes = COALESCE(excluded.notes, source_permissions.notes),
                    verified_at = excluded.verified_at
                """,
                (key, int(bool(granted)), environment, notes, utc_now_iso()),
            )

    # ------------------------------------------------------------------
    # Synchronization Lifecycle & Checkpoint Locking
    # ------------------------------------------------------------------
    def acquire_sync_run(
        self,
        run_id: str,
        pipeline: str,
        environment: str,
        filter_fingerprint: str = "",
    ) -> str:
        with self.connect() as conn:
            active = conn.execute(
                """
                SELECT run_id, started_at FROM synchronization_history
                WHERE pipeline = ? AND environment = ? AND status = 'running'
                LIMIT 1
                """,
                (pipeline, environment),
            ).fetchone()
            if active is not None:
                raise SyncOverlapError(
                    f"Overlapping sync detected for pipeline='{pipeline}' env='{environment}': "
                    f"run_id={active['run_id']} started_at={active['started_at']}"
                )
            conn.execute(
                """
                INSERT INTO synchronization_history (
                    run_id, pipeline, environment, status, started_at, filter_fingerprint
                ) VALUES (?, ?, ?, 'running', ?, ?)
                """,
                (run_id, pipeline, environment, utc_now_iso(), filter_fingerprint),
            )
        return run_id

    def get_resumable_run(
        self,
        pipeline: str,
        environment: str,
        filter_fingerprint: str = "",
        run_id: str | None = None,
    ) -> dict[str, Any] | None:
        with self.connect() as conn:
            if run_id:
                row = conn.execute(
                    """
                    SELECT * FROM synchronization_history
                    WHERE run_id = ? AND pipeline = ? AND environment = ?
                      AND status IN ('interrupted', 'partial', 'failed')
                    """,
                    (run_id, pipeline, environment),
                ).fetchone()
            else:
                row = conn.execute(
                    """
                    SELECT * FROM synchronization_history
                    WHERE pipeline = ? AND environment = ? AND filter_fingerprint = ?
                      AND status IN ('interrupted', 'partial', 'failed')
                    ORDER BY started_at DESC
                    LIMIT 1
                    """,
                    (pipeline, environment, filter_fingerprint),
                ).fetchone()
        return dict(row) if row is not None else None

    def reactivate_sync_run(self, run_id: str) -> None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT pipeline, environment FROM synchronization_history WHERE run_id = ?",
                (run_id,),
            ).fetchone()
            if row is None:
                raise KeyError(f"Unknown run_id: {run_id}")
            overlap = conn.execute(
                """
                SELECT run_id FROM synchronization_history
                WHERE pipeline = ? AND environment = ? AND status = 'running' AND run_id != ?
                """,
                (row["pipeline"], row["environment"], run_id),
            ).fetchone()
            if overlap is not None:
                raise SyncOverlapError(f"Overlapping active run {overlap['run_id']} blocks resume.")
            conn.execute(
                "UPDATE synchronization_history SET status = 'running', finished_at = NULL WHERE run_id = ?",
                (run_id,),
            )

    def save_checkpoint(
        self,
        run_id: str,
        last_cursor: str | None,
        pages_fetched: int,
        records_received: int,
        failed_requests: int = 0,
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE synchronization_history
                SET last_cursor = ?,
                    pages_fetched = ?,
                    records_received = ?,
                    failed_requests = ?
                WHERE run_id = ?
                """,
                (last_cursor, pages_fetched, records_received, failed_requests, run_id),
            )

    def finish_sync_run(
        self,
        run_id: str,
        status: Literal["completed", "failed", "interrupted", "partial"],
        stats: dict[str, int] | None = None,
        error_summary: str | None = None,
    ) -> None:
        s = stats or {}
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE synchronization_history
                SET status = ?,
                    finished_at = ?,
                    pages_fetched = COALESCE(?, pages_fetched),
                    records_received = COALESCE(?, records_received),
                    records_inserted = COALESCE(?, records_inserted),
                    records_updated = COALESCE(?, records_updated),
                    records_unchanged = COALESCE(?, records_unchanged),
                    records_expired = COALESCE(?, records_expired),
                    records_invalid = COALESCE(?, records_invalid),
                    failed_requests = COALESCE(?, failed_requests),
                    billed_paise = COALESCE(?, billed_paise),
                    error_summary = ?
                WHERE run_id = ?
                """,
                (
                    status,
                    utc_now_iso(),
                    s.get("pages_fetched"),
                    s.get("records_received"),
                    s.get("records_inserted"),
                    s.get("records_updated"),
                    s.get("records_unchanged"),
                    s.get("records_expired"),
                    s.get("records_invalid"),
                    s.get("failed_requests"),
                    s.get("billed_paise"),
                    error_summary,
                    run_id,
                ),
            )

    def force_clear_stale_running(self, pipeline: str, environment: str) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                """
                UPDATE synchronization_history
                SET status = 'interrupted', finished_at = ?, error_summary = 'Cleared stale running lock'
                WHERE pipeline = ? AND environment = ? AND status = 'running'
                """,
                (utc_now_iso(), pipeline, environment),
            )
            return cur.rowcount

    # ------------------------------------------------------------------
    # Idempotency & Cost Ledger
    # ------------------------------------------------------------------
    def record_api_intent(
        self,
        idempotency_key: str,
        run_id: str | None,
        dataset: str,
        environment: str,
        method: str,
        endpoint: str,
        request_fingerprint: str,
        cursor_sent: str | None = None,
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO api_usage (
                    idempotency_key, run_id, dataset, environment, method, endpoint,
                    request_fingerprint, cursor_sent, requested_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    idempotency_key,
                    run_id,
                    dataset,
                    environment,
                    method,
                    endpoint,
                    request_fingerprint,
                    cursor_sent,
                    utc_now_iso(),
                ),
            )

    def update_api_outcome(
        self,
        idempotency_key: str,
        status_code: int | None,
        error_code: str | None,
        next_cursor: str | None,
        replayed: bool,
        billed_paise: int,
        outcome_unconfirmed: bool,
        latency_ms: float,
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE api_usage
                SET status_code = ?,
                    error_code = ?,
                    next_cursor = ?,
                    replayed = ?,
                    billed_paise = ?,
                    outcome_unconfirmed = ?,
                    latency_ms = ?,
                    completed_at = ?
                WHERE idempotency_key = ?
                """,
                (
                    status_code,
                    error_code,
                    next_cursor,
                    int(bool(replayed)),
                    billed_paise,
                    int(bool(outcome_unconfirmed)),
                    round(latency_ms, 2),
                    utc_now_iso(),
                    idempotency_key,
                ),
            )

    def get_usage_summary(self, environment: str | None = None) -> dict[str, Any]:
        with self.connect() as conn:
            where = "WHERE environment = ?" if environment else ""
            params = (environment,) if environment else ()
            rows = conn.execute(
                f"""
                SELECT dataset,
                       COUNT(*) AS calls,
                       SUM(replayed) AS replays,
                       SUM(CASE WHEN error_code IS NOT NULL THEN 1 ELSE 0 END) AS errors,
                       SUM(billed_paise) AS billed_paise
                FROM api_usage
                {where}
                GROUP BY dataset
                """,
                params,
            ).fetchall()
            total_row = conn.execute(
                f"SELECT COUNT(*) AS total_calls, COALESCE(SUM(billed_paise), 0) AS total_paise FROM api_usage {where}",
                params,
            ).fetchone()
        return {
            "total_calls": int(total_row["total_calls"]),
            "total_billed_paise": int(total_row["total_paise"]),
            "by_dataset": [dict(r) for r in rows],
        }

    # ------------------------------------------------------------------
    # Entity Normalization Helpers
    # ------------------------------------------------------------------
    def _ensure_company(self, conn: sqlite3.Connection, name: str | None, careers_url: str | None = None) -> int | None:
        if not name or not name.strip():
            return None
        clean_name = name.strip()
        s = slugify(clean_name)
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO companies (slug, name, careers_url, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
                careers_url = COALESCE(excluded.careers_url, companies.careers_url),
                updated_at = excluded.updated_at
            """,
            (s, clean_name, careers_url, now, now),
        )
        row = conn.execute("SELECT id FROM companies WHERE slug = ?", (s,)).fetchone()
        return int(row["id"]) if row else None

    def _ensure_topic(self, conn: sqlite3.Connection, name: str, scope: str = "study") -> int:
        clean_name = name.strip()
        s = slugify(clean_name)
        now = utc_now_iso()
        conn.execute(
            """
            INSERT OR IGNORE INTO topics (name, slug, dataset_scope, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (clean_name, s, scope, now),
        )
        row = conn.execute("SELECT id FROM topics WHERE slug = ?", (s,)).fetchone()
        return int(row["id"])

    def _ensure_skill(self, conn: sqlite3.Connection, name: str) -> int:
        clean_name = name.strip()
        s = slugify(clean_name)
        now = utc_now_iso()
        conn.execute(
            "INSERT OR IGNORE INTO skills (name, slug, created_at) VALUES (?, ?, ?)",
            (clean_name, s, now),
        )
        row = conn.execute("SELECT id FROM skills WHERE slug = ?", (s,)).fetchone()
        return int(row["id"])

    def _ensure_role(
        self,
        conn: sqlite3.Connection,
        name: str,
        source_dataset: str,
        category: str | None = None,
        level: str | None = None,
        is_synthetic: bool = True,
    ) -> int:
        clean_name = name.strip()
        s = slugify(clean_name)
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO career_roles (slug, name, category, level, source_dataset, is_synthetic, discovered_at, last_seen_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
                category = COALESCE(excluded.category, career_roles.category),
                level = COALESCE(excluded.level, career_roles.level),
                last_seen_at = excluded.last_seen_at
            """,
            (s, clean_name, category or clean_name, level, source_dataset, int(is_synthetic), now, now),
        )
        row = conn.execute("SELECT id FROM career_roles WHERE slug = ?", (s,)).fetchone()
        return int(row["id"])

    def upsert_career_role(
        self,
        name: str,
        source_dataset: str,
        category: str | None = None,
        level: str | None = None,
        is_synthetic: bool = True,
    ) -> int:
        with self.connect() as conn:
            return self._ensure_role(conn, name, source_dataset, category, level, is_synthetic)

    def save_discovery_snapshot(
        self,
        dataset: str,
        environment: str,
        total_count: int,
        observed_at: str | None,
        filters_dict: dict[str, Any],
    ) -> None:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO api_discovery_snapshots (dataset, environment, total_count, observed_at, filters_json, discovered_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(dataset, environment) DO UPDATE SET
                    total_count = excluded.total_count,
                    observed_at = excluded.observed_at,
                    filters_json = excluded.filters_json,
                    discovered_at = excluded.discovered_at
                """,
                (dataset, environment, int(total_count), observed_at, json.dumps(filters_dict, ensure_ascii=False), now),
            )

    # ------------------------------------------------------------------
    # Domain Upserts (Idempotent via content_hash)
    # ------------------------------------------------------------------
    def upsert_question(self, q: NormalizedQuestion) -> Literal["inserted", "updated", "unchanged"]:
        now = utc_now_iso()
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT content_hash FROM questions WHERE record_id = ?",
                (q.record_id,),
            ).fetchone()
            company_id = self._ensure_company(conn, q.company_name)

            if existing is None:
                conn.execute(
                    """
                    INSERT INTO questions (
                        record_id, source, question_type, difficulty, category,
                        company_name, company_id, question_text, answer_text, explanation_text,
                        options_json, solutions_json, test_cases_json, teaching_payload_json,
                        synthetic, content_hash, first_seen_at, last_seen_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        q.record_id,
                        q.source,
                        q.question_type,
                        q.difficulty,
                        q.category,
                        q.company_name,
                        company_id,
                        q.question_text,
                        q.answer_text,
                        q.explanation_text,
                        _json_or_none(q.options),
                        _json_or_none(q.solutions),
                        _json_or_none(q.test_cases),
                        _json_or_none(q.teaching_payload),
                        int(q.synthetic),
                        q.content_hash,
                        now,
                        now,
                        now,
                    ),
                )
                status: Literal["inserted", "updated", "unchanged"] = "inserted"
            elif existing["content_hash"] != q.content_hash:
                conn.execute(
                    """
                    UPDATE questions
                    SET source = ?, question_type = ?, difficulty = ?, category = ?,
                        company_name = ?, company_id = ?, question_text = ?, answer_text = ?,
                        explanation_text = ?, options_json = ?, solutions_json = ?,
                        test_cases_json = ?, teaching_payload_json = ?, synthetic = ?,
                        content_hash = ?, last_seen_at = ?, updated_at = ?
                    WHERE record_id = ?
                    """,
                    (
                        q.source,
                        q.question_type,
                        q.difficulty,
                        q.category,
                        q.company_name,
                        company_id,
                        q.question_text,
                        q.answer_text,
                        q.explanation_text,
                        _json_or_none(q.options),
                        _json_or_none(q.solutions),
                        _json_or_none(q.test_cases),
                        _json_or_none(q.teaching_payload),
                        int(q.synthetic),
                        q.content_hash,
                        now,
                        now,
                        q.record_id,
                    ),
                )
                status = "updated"
            else:
                conn.execute(
                    "UPDATE questions SET last_seen_at = ? WHERE record_id = ?",
                    (now, q.record_id),
                )
                status = "unchanged"

            if status in ("inserted", "updated"):
                conn.execute("DELETE FROM question_topics WHERE question_id = ?", (q.record_id,))
                for topic_name in q.topics:
                    tid = self._ensure_topic(conn, topic_name, scope="study")
                    conn.execute(
                        "INSERT OR IGNORE INTO question_topics (question_id, topic_id) VALUES (?, ?)",
                        (q.record_id, tid),
                    )
        return status

    def upsert_hiring_guide(self, h: NormalizedHiringGuide) -> Literal["inserted", "updated", "unchanged"]:
        now = utc_now_iso()
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT content_hash FROM company_preparation WHERE record_id = ?",
                (h.record_id,),
            ).fetchone()
            company_id = self._ensure_company(conn, h.company_name, careers_url=h.careers_url)

            for kt in h.key_topics or []:
                if isinstance(kt, str) and kt.strip():
                    self._ensure_topic(conn, kt, scope="hiring")

            if existing is None:
                conn.execute(
                    """
                    INSERT INTO company_preparation (
                        record_id, company_id, company_name, hiring_type, difficulty, test_platform,
                        overview, eligibility_json, recruitment_rounds_json, test_sections_json,
                        interview_rounds_json, key_topics_json, preparation_tips_json,
                        careers_url, last_verified_at, synthetic, content_hash,
                        first_seen_at, last_seen_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        h.record_id,
                        company_id,
                        h.company_name,
                        h.hiring_type,
                        h.difficulty,
                        h.test_platform,
                        h.overview,
                        _json_or_none(h.eligibility),
                        _json_or_none(h.recruitment_rounds),
                        _json_or_none(h.test_sections),
                        _json_or_none(h.interview_rounds),
                        _json_or_none(h.key_topics),
                        _json_or_none(h.preparation_tips),
                        h.careers_url,
                        h.last_verified_at,
                        int(h.synthetic),
                        h.content_hash,
                        now,
                        now,
                        now,
                    ),
                )
                return "inserted"

            if existing["content_hash"] != h.content_hash:
                conn.execute(
                    """
                    UPDATE company_preparation
                    SET company_id = ?, company_name = ?, hiring_type = ?, difficulty = ?,
                        test_platform = ?, overview = ?, eligibility_json = ?,
                        recruitment_rounds_json = ?, test_sections_json = ?,
                        interview_rounds_json = ?, key_topics_json = ?, preparation_tips_json = ?,
                        careers_url = ?, last_verified_at = ?, synthetic = ?,
                        content_hash = ?, last_seen_at = ?, updated_at = ?
                    WHERE record_id = ?
                    """,
                    (
                        company_id,
                        h.company_name,
                        h.hiring_type,
                        h.difficulty,
                        h.test_platform,
                        h.overview,
                        _json_or_none(h.eligibility),
                        _json_or_none(h.recruitment_rounds),
                        _json_or_none(h.test_sections),
                        _json_or_none(h.interview_rounds),
                        _json_or_none(h.key_topics),
                        _json_or_none(h.preparation_tips),
                        h.careers_url,
                        h.last_verified_at,
                        int(h.synthetic),
                        h.content_hash,
                        now,
                        now,
                        h.record_id,
                    ),
                )
                return "updated"

            conn.execute(
                "UPDATE company_preparation SET last_seen_at = ? WHERE record_id = ?",
                (now, h.record_id),
            )
            return "unchanged"

    def upsert_opening(
        self,
        o: NormalizedOpening,
        sync_timestamp: str | None = None,
    ) -> Literal["inserted", "updated", "unchanged"]:
        now = sync_timestamp or utc_now_iso()
        table = "internships" if o.opening_type == "internship" else "jobs"
        fresher_int = None if o.fresher_eligible is None else int(o.fresher_eligible)
        ppo_int = None if o.has_ppo is None else int(o.has_ppo)

        with self.connect() as conn:
            existing = conn.execute(
                f"SELECT content_hash, status FROM {table} WHERE record_id = ?",
                (o.record_id,),
            ).fetchone()
            company_id = self._ensure_company(conn, o.company_name)

            if existing is None:
                if o.opening_type == "internship":
                    conn.execute(
                        """
                        INSERT INTO internships (
                            record_id, title, company_id, company_name, location, work_mode,
                            category, level, description, apply_url, experience, stipend,
                            duration_months, has_ppo, eligibility, posted_at, deadline_at,
                            fresher_eligible, status, expired_at, synthetic, content_hash,
                            first_seen_at, last_seen_at, synced_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            o.record_id, o.title, company_id, o.company_name, o.location, o.work_mode,
                            o.category, o.level, o.description, o.apply_url, o.experience, o.stipend,
                            o.duration_months, ppo_int, o.eligibility, o.posted_at, o.deadline_at,
                            fresher_int, int(o.synthetic), o.content_hash,
                            o.first_seen_at or now, o.last_seen_at or now, now, now,
                        ),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO jobs (
                            record_id, title, company_id, company_name, location, work_mode,
                            category, level, description, apply_url, experience, salary,
                            eligibility, posted_at, deadline_at, fresher_eligible,
                            status, expired_at, synthetic, content_hash,
                            first_seen_at, last_seen_at, synced_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            o.record_id, o.title, company_id, o.company_name, o.location, o.work_mode,
                            o.category, o.level, o.description, o.apply_url, o.experience, o.salary,
                            o.eligibility, o.posted_at, o.deadline_at, fresher_int,
                            int(o.synthetic), o.content_hash,
                            o.first_seen_at or now, o.last_seen_at or now, now, now,
                        ),
                    )
                outcome: Literal["inserted", "updated", "unchanged"] = "inserted"
            elif existing["content_hash"] != o.content_hash or existing["status"] != "active":
                if o.opening_type == "internship":
                    conn.execute(
                        """
                        UPDATE internships
                        SET title = ?, company_id = ?, company_name = ?, location = ?, work_mode = ?,
                            category = ?, level = ?, description = ?, apply_url = ?, experience = ?,
                            stipend = ?, duration_months = ?, has_ppo = ?, eligibility = ?,
                            posted_at = ?, deadline_at = ?, fresher_eligible = ?,
                            status = 'active', expired_at = NULL, synthetic = ?, content_hash = ?,
                            last_seen_at = ?, synced_at = ?, updated_at = ?
                        WHERE record_id = ?
                        """,
                        (
                            o.title, company_id, o.company_name, o.location, o.work_mode,
                            o.category, o.level, o.description, o.apply_url, o.experience,
                            o.stipend, o.duration_months, ppo_int, o.eligibility,
                            o.posted_at, o.deadline_at, fresher_int, int(o.synthetic), o.content_hash,
                            o.last_seen_at or now, now, now, o.record_id,
                        ),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE jobs
                        SET title = ?, company_id = ?, company_name = ?, location = ?, work_mode = ?,
                            category = ?, level = ?, description = ?, apply_url = ?, experience = ?,
                            salary = ?, eligibility = ?, posted_at = ?, deadline_at = ?, fresher_eligible = ?,
                            status = 'active', expired_at = NULL, synthetic = ?, content_hash = ?,
                            last_seen_at = ?, synced_at = ?, updated_at = ?
                        WHERE record_id = ?
                        """,
                        (
                            o.title, company_id, o.company_name, o.location, o.work_mode,
                            o.category, o.level, o.description, o.apply_url, o.experience,
                            o.salary, o.eligibility, o.posted_at, o.deadline_at, fresher_int,
                            int(o.synthetic), o.content_hash,
                            o.last_seen_at or now, now, now, o.record_id,
                        ),
                    )
                outcome = "updated"
            else:
                conn.execute(
                    f"UPDATE {table} SET last_seen_at = ?, synced_at = ? WHERE record_id = ?",
                    (o.last_seen_at or now, now, o.record_id),
                )
                outcome = "unchanged"

            # Maintain normalized skills and career role mappings
            if outcome in ("inserted", "updated"):
                conn.execute(
                    "DELETE FROM job_skills WHERE opening_id = ? AND opening_type = ?",
                    (o.record_id, o.opening_type),
                )
                for skill_name in o.skills:
                    sid = self._ensure_skill(conn, skill_name)
                    conn.execute(
                        "INSERT OR IGNORE INTO job_skills (opening_id, opening_type, skill_id) VALUES (?, ?, ?)",
                        (o.record_id, o.opening_type, sid),
                    )

                if o.category and o.category.strip():
                    rid = self._ensure_role(
                        conn,
                        name=o.category,
                        source_dataset="jobs",
                        category=o.category,
                        level=o.level,
                        is_synthetic=o.synthetic,
                    )
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO job_role_mappings (opening_id, opening_type, role_id, confidence, created_at)
                        VALUES (?, ?, ?, 1.0, ?)
                        """,
                        (o.record_id, o.opening_type, rid, now),
                    )
        return outcome

    def expire_missing_openings(
        self,
        environment: str,
        active_job_ids: set[str],
        active_internship_ids: set[str],
        sync_timestamp: str | None = None,
    ) -> int:
        """
        Safely mark missing previously-active openings as 'expired' without deleting history.
        Caller MUST ensure traversal finished completely without failed requests or narrow filters.
        """
        now = sync_timestamp or utc_now_iso()
        is_synthetic = 1 if environment == "development" else 0
        expired_count = 0

        with self.connect() as conn:
            for table, seen_ids in (("jobs", active_job_ids), ("internships", active_internship_ids)):
                rows = conn.execute(
                    f"SELECT record_id FROM {table} WHERE status = 'active' AND synthetic = ?",
                    (is_synthetic,),
                ).fetchall()
                missing_ids = [r["record_id"] for r in rows if r["record_id"] not in seen_ids]
                if missing_ids:
                    placeholders = ",".join("?" for _ in missing_ids)
                    cur = conn.execute(
                        f"""
                        UPDATE {table}
                        SET status = 'expired', expired_at = ?, updated_at = ?
                        WHERE record_id IN ({placeholders})
                        """,
                        (now, now, *missing_ids),
                    )
                    expired_count += cur.rowcount
        return expired_count

    # ------------------------------------------------------------------
    # Validation, Inspection, and Export
    # ------------------------------------------------------------------
    def get_table_counts(self) -> dict[str, int]:
        tables = [
            "questions",
            "topics",
            "question_topics",
            "career_roles",
            "skills",
            "job_skills",
            "companies",
            "company_preparation",
            "jobs",
            "internships",
            "job_role_mappings",
            "synchronization_history",
            "api_usage",
            "source_permissions",
            "api_discovery_snapshots",
        ]
        counts: dict[str, int] = {}
        with self.connect() as conn:
            for tbl in tables:
                counts[tbl] = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
            counts["jobs_active"] = int(conn.execute("SELECT COUNT(*) FROM jobs WHERE status='active'").fetchone()[0])
            counts["jobs_expired"] = int(conn.execute("SELECT COUNT(*) FROM jobs WHERE status='expired'").fetchone()[0])
            counts["internships_active"] = int(
                conn.execute("SELECT COUNT(*) FROM internships WHERE status='active'").fetchone()[0]
            )
            counts["internships_expired"] = int(
                conn.execute("SELECT COUNT(*) FROM internships WHERE status='expired'").fetchone()[0]
            )
        return counts

    def validate_integrity(self) -> dict[str, Any]:
        """Runs automated quality, PII absence, and referential integrity checks on staging DB."""
        issues: list[str] = []
        with self.connect() as conn:
            empty_q = conn.execute(
                "SELECT COUNT(*) FROM questions WHERE TRIM(question_text) = '' OR question_text IS NULL"
            ).fetchone()[0]
            if empty_q:
                issues.append(f"{empty_q} questions have empty question_text")

            empty_jobs = conn.execute(
                "SELECT COUNT(*) FROM jobs WHERE TRIM(title) = '' OR TRIM(company_name) = ''"
            ).fetchone()[0]
            if empty_jobs:
                issues.append(f"{empty_jobs} jobs missing title or company_name")

            empty_intern = conn.execute(
                "SELECT COUNT(*) FROM internships WHERE TRIM(title) = '' OR TRIM(company_name) = ''"
            ).fetchone()[0]
            if empty_intern:
                issues.append(f"{empty_intern} internships missing title or company_name")

            orphan_qt = conn.execute(
                """
                SELECT COUNT(*) FROM question_topics qt
                LEFT JOIN questions q ON q.record_id = qt.question_id
                WHERE q.record_id IS NULL
                """
            ).fetchone()[0]
            if orphan_qt:
                issues.append(f"{orphan_qt} orphaned question_topics rows")

            orphan_roles = conn.execute(
                """
                SELECT COUNT(*) FROM job_role_mappings jrm
                LEFT JOIN career_roles cr ON cr.id = jrm.role_id
                WHERE cr.id IS NULL
                """
            ).fetchone()[0]
            if orphan_roles:
                issues.append(f"{orphan_roles} orphaned job_role_mappings rows")

            # Scan stored rows for accidental PII keys or patterns inside JSON blobs
            for tbl, col in (
                ("jobs", "description"),
                ("internships", "description"),
                ("company_preparation", "overview"),
                ("questions", "question_text"),
            ):
                rows = conn.execute(f"SELECT record_id, {col} FROM {tbl}").fetchall()
                for row in rows:
                    try:
                        assert_no_pii_payload({col: row[col]}, path=f"{tbl}:{row['record_id']}")
                    except Exception as exc:
                        issues.append(str(exc))

        return {
            "passed": len(issues) == 0,
            "issue_count": len(issues),
            "issues": issues,
            "counts": self.get_table_counts(),
        }

    def export_data(self, output_dir: Path, fmt: Literal["json", "csv"] = "json") -> list[Path]:
        output_dir = Path(output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)
        export_tables = [
            "questions",
            "topics",
            "career_roles",
            "skills",
            "companies",
            "company_preparation",
            "jobs",
            "internships",
            "job_role_mappings",
            "synchronization_history",
            "source_permissions",
        ]
        written: list[Path] = []
        with self.connect() as conn:
            for tbl in export_tables:
                rows = [dict(r) for r in conn.execute(f"SELECT * FROM {tbl}").fetchall()]
                if fmt == "json":
                    out_file = output_dir / f"{tbl}.json"
                    out_file.write_text(json.dumps(rows, indent=2, ensure_ascii=False), encoding="utf-8")
                    written.append(out_file)
                elif fmt == "csv":
                    out_file = output_dir / f"{tbl}.csv"
                    try:
                        import pandas as pd  # Lazy import so WDAC/AppControl never blocks core engine

                        pd.DataFrame(rows).to_csv(out_file, index=False, encoding="utf-8")
                    except (ImportError, OSError):
                        fieldnames = list(rows[0].keys()) if rows else [
                            r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()
                        ]
                        with out_file.open("w", newline="", encoding="utf-8") as fh:
                            writer = csv.DictWriter(fh, fieldnames=fieldnames)
                            writer.writeheader()
                            if rows:
                                writer.writerows(rows)
                    written.append(out_file)
                else:
                    raise ValueError(f"Unsupported export format: {fmt}")
        return written
