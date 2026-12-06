-- Connect new analytics records to their authoritative execution result.
ALTER TABLE coding_submissions
    ADD COLUMN IF NOT EXISTS execution_attempt_id TEXT UNIQUE REFERENCES verified_execution_attempts (attempt_id),
    ADD COLUMN IF NOT EXISTS assessment_graded BOOLEAN NOT NULL DEFAULT FALSE;
