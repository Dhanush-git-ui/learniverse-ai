-- AI interviews: admin-scheduled interview rounds and every interview session.
-- Transcripts and reports are JSON text. Works on PostgreSQL and on the SQLite development store.

CREATE TABLE IF NOT EXISTS interview_rounds (
    round_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    interview_type TEXT NOT NULL,
    company TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT 'medium',
    question_count INTEGER NOT NULL DEFAULT 6,
    minutes INTEGER NOT NULL DEFAULT 30,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interview_sessions (
    session_id TEXT PRIMARY KEY,
    principal_id TEXT NOT NULL,
    candidate_email TEXT NOT NULL DEFAULT '',
    candidate_name TEXT NOT NULL DEFAULT '',
    roll_number TEXT NOT NULL DEFAULT '',
    round_id TEXT REFERENCES interview_rounds(round_id) ON DELETE SET NULL,
    interview_type TEXT NOT NULL,
    company TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT 'medium',
    question_count INTEGER NOT NULL DEFAULT 6,
    resume_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    transcript TEXT NOT NULL DEFAULT '[]',
    report TEXT,
    overall_score INTEGER,
    focus_losses INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL,
    deadline_at TEXT NOT NULL,
    finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_interview_sessions_principal ON interview_sessions (principal_id, started_at);
CREATE INDEX IF NOT EXISTS idx_interview_sessions_round ON interview_sessions (round_id);
-- One attempt per student per scheduled round.
CREATE UNIQUE INDEX IF NOT EXISTS uq_interview_round_attempt ON interview_sessions (round_id, principal_id) WHERE round_id IS NOT NULL;
