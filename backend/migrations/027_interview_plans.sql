-- What each AI interview was prepared with: questions picked from the bank (with their checked
-- answers, never sent to the student) and topics to revisit. JSON text. PostgreSQL and SQLite.

CREATE TABLE IF NOT EXISTS interview_plans (
    session_id TEXT PRIMARY KEY REFERENCES interview_sessions(session_id) ON DELETE CASCADE,
    plan TEXT NOT NULL
);
