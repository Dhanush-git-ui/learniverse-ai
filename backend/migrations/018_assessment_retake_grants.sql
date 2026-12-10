-- LV2-007: a finished assessment can be taken again only after an administrator
-- grants a retake. Each grant is used by exactly one new attempt and is kept as an
-- audit record of who allowed it and why.
CREATE TABLE IF NOT EXISTS assessment_retake_grants (
    grant_id TEXT PRIMARY KEY,
    test_id TEXT NOT NULL,
    roll_number TEXT NOT NULL,
    granted_by TEXT NOT NULL,
    reason TEXT NOT NULL,
    granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    used_by_session_id TEXT,
    used_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_retake_grants_open ON assessment_retake_grants (test_id, roll_number, used_at);
