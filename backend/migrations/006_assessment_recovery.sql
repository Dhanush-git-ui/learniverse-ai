-- Preserve legacy sessions, grades and violation timestamps during upgrade.
DO $$
DECLARE
    legacy_fk record;
BEGIN
    FOR legacy_fk IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'violations'::regclass AND contype = 'f'
          AND confrelid = 'attempts'::regclass
    LOOP
        EXECUTE format('ALTER TABLE violations DROP CONSTRAINT %I', legacy_fk.conname);
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'violations'::regclass
               AND attname = 'attempt_id' AND atttypid = 'uuid'::regtype AND NOT attisdropped) THEN
        ALTER TABLE violations ALTER COLUMN attempt_id TYPE TEXT USING attempt_id::text;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'violations'::regclass
               AND attname = 'timestamp' AND NOT attisdropped) THEN
        IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'violations'::regclass
                       AND attname = 'created_at' AND NOT attisdropped) THEN
            ALTER TABLE violations RENAME COLUMN "timestamp" TO created_at;
        ELSE
            UPDATE violations SET created_at = "timestamp" WHERE created_at IS NULL;
        END IF;
    END IF;
END;
$$;

ALTER TABLE violations ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS idx_violations_attempt_created ON violations(attempt_id, created_at);

ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ;
ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS draft_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE test_sessions ALTER COLUMN browser TYPE TEXT;
ALTER TABLE test_sessions DROP CONSTRAINT IF EXISTS valid_session_status;
ALTER TABLE test_sessions ADD CONSTRAINT valid_session_status
    CHECK (status IN ('started', 'submitting', 'completed', 'auto_submitted', 'disqualified')) NOT VALID;

-- Start operations serialize by student and test. Legacy duplicate attempts remain available.
DROP INDEX IF EXISTS idx_one_active_session;
CREATE INDEX IF NOT EXISTS idx_test_sessions_placement_active
    ON test_sessions(student_roll_number, test_id, start_time DESC) WHERE status = 'started';

ALTER TABLE question_responses ALTER COLUMN selected_option TYPE TEXT;
ALTER TABLE question_responses ALTER COLUMN correct_option TYPE TEXT;
ALTER TABLE fixly_test_submissions ADD COLUMN IF NOT EXISTS response_payload JSONB;
