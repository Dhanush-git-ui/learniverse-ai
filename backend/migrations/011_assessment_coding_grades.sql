ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS coding_grading JSONB NOT NULL DEFAULT '{}'::jsonb;
