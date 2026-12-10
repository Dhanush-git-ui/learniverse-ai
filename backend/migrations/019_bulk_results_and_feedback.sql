-- LV2-017: bulk_test_submissions was only ever created by hand on the production
-- database. IF NOT EXISTS leaves an existing table untouched.
CREATE TABLE IF NOT EXISTS bulk_test_submissions (
    id SERIAL PRIMARY KEY,
    test_date DATE,
    batch_id TEXT,
    session_id TEXT,
    roll_number TEXT,
    student_name TEXT,
    branch TEXT,
    role TEXT,
    total_marks DOUBLE PRECISION,
    max_marks DOUBLE PRECISION,
    percentage DOUBLE PRECISION,
    placement_tier TEXT,
    tier_band TEXT,
    strongest_topic TEXT,
    weakest_topic TEXT,
    total_questions INTEGER,
    attempted INTEGER,
    correct_count INTEGER,
    wrong_count INTEGER,
    unanswered_count INTEGER,
    violations_count INTEGER,
    status TEXT,
    sections JSONB,
    topic_mastery JSONB,
    difficulty_breakdown JSONB,
    pacing_telemetry JSONB,
    question_answers JSONB,
    submitted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_bulk_test_submissions_date ON bulk_test_submissions (test_date, batch_id);
CREATE INDEX IF NOT EXISTS idx_bulk_test_submissions_roll ON bulk_test_submissions (roll_number);

-- LV2-019: exit feedback moves from a JSON file (lost under concurrent writes) to a table.
CREATE TABLE IF NOT EXISTS candidate_feedback (
    feedback_id TEXT PRIMARY KEY,
    attempt_id TEXT,
    roll_number TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    tags TEXT NOT NULL DEFAULT '[]',
    comments TEXT,
    submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_candidate_feedback_roll ON candidate_feedback (roll_number);
