-- Indexes for the live-test heartbeat (every 15 s per student). Without them each
-- heartbeat scanned the whole of test_candidate_sessions and test_rosters.
-- Both tables are created on first use by multi_tenant_service (which also adds these
-- indexes), so skip any that do not exist yet. CREATE INDEX needs a table lock: if it
-- cannot get one within a second (for example during a live test) it is skipped
-- rather than queueing every heartbeat behind it. On a live database create them with
-- CREATE INDEX CONCURRENTLY instead.
DO $$
BEGIN
    SET LOCAL lock_timeout = '1s';
    IF to_regclass('public.test_candidate_sessions') IS NOT NULL THEN
        BEGIN
            EXECUTE 'CREATE INDEX IF NOT EXISTS idx_candidate_sessions_test_roll
                     ON test_candidate_sessions (test_id, roll_number)';
        EXCEPTION WHEN lock_not_available THEN
            RAISE NOTICE 'idx_candidate_sessions_test_roll skipped: table busy';
        END;
    END IF;
    IF to_regclass('public.test_rosters') IS NOT NULL THEN
        BEGIN
            EXECUTE 'CREATE INDEX IF NOT EXISTS idx_test_rosters_test_roll
                     ON test_rosters (test_id, roll_number)';
        EXCEPTION WHEN lock_not_available THEN
            RAISE NOTICE 'idx_test_rosters_test_roll skipped: table busy';
        END;
    END IF;
    SET LOCAL lock_timeout = 0;
END $$;
