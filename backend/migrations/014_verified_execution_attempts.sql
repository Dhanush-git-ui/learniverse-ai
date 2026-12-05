-- Migration: 014_verified_execution_attempts.sql
-- Purpose: Server-owned execution receipts and idempotency keys (LEV-004 & LEV-008)

CREATE TABLE IF NOT EXISTS verified_execution_attempts (
    attempt_id TEXT PRIMARY KEY,
    principal_id TEXT NOT NULL,
    problem_id TEXT NOT NULL,
    language TEXT NOT NULL,
    code_sha256 TEXT NOT NULL,
    verification_scope TEXT NOT NULL,
    verdict TEXT NOT NULL,
    passed INTEGER NOT NULL,
    total INTEGER NOT NULL,
    runtime_ms INTEGER NOT NULL DEFAULT 0,
    memory_kb INTEGER NOT NULL DEFAULT 0,
    executed_at TEXT NOT NULL,
    consumed_at TEXT,
    consumed_for TEXT
);

CREATE INDEX IF NOT EXISTS idx_verified_attempts_principal ON verified_execution_attempts (principal_id, problem_id);

CREATE TABLE IF NOT EXISTS analytics_idempotency (
    idempotency_key TEXT PRIMARY KEY,
    principal_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    created_at TEXT NOT NULL
);
