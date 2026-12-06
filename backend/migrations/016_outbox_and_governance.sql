-- Migration: 015_outbox_and_governance.sql
-- Purpose: Durable submission outbox, governance reconciliation, and hot-path indexes (LEV-005, LEV-010)

CREATE TABLE IF NOT EXISTS submission_outbox (
    outbox_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    session_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    UNIQUE (event_type, session_id)
);

CREATE INDEX IF NOT EXISTS idx_submission_outbox_pending ON submission_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_verified_attempts_attempt_owner ON verified_execution_attempts (attempt_id, principal_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_active ON auth_sessions (session_id, revoked_at, expires_at);
