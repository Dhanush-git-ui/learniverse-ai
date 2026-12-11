-- A student may finish a timed section early; the next section then opens with its full time.
-- {section name: ISO time it was finished}
ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS section_finished JSONB NOT NULL DEFAULT '{}'::jsonb;
