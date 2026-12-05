-- Migration: 013_session_lifecycle.sql
-- Purpose: Server-side session lifecycle, refresh rotation, and token revocation (LEV-011)

CREATE TABLE IF NOT EXISTS auth_sessions (
    session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    student_record_key TEXT,
    email TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    branch TEXT NOT NULL DEFAULT '',
    token_family_id TEXT NOT NULL,
    refresh_token_hash TEXT NOT NULL,
    previous_refresh_hash TEXT,
    csrf_token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_rotated_at TEXT NOT NULL,
    revoked_at TEXT,
    revocation_reason TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_family ON auth_sessions (token_family_id);

CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti TEXT PRIMARY KEY,
    session_id TEXT,
    expires_at TEXT NOT NULL,
    revoked_at TEXT NOT NULL
);
