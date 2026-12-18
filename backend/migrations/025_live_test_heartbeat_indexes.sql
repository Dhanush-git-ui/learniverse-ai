-- Indexes for the live-test heartbeat (every 15 s per student). Without them each
-- heartbeat scanned the whole of test_candidate_sessions and test_rosters.
-- Both tables are created on first use by multi_tenant_service, so skip any that
-- do not exist yet. On a live database these can be created first with
-- CREATE INDEX CONCURRENTLY; IF NOT EXISTS then makes this file a no-op.
DO $$
BEGIN
    IF to_regclass('public.test_candidate_sessions') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_candidate_sessions_test_roll
                 ON test_candidate_sessions (test_id, roll_number)';
    END IF;
    IF to_regclass('public.test_rosters') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_test_rosters_test_roll
                 ON test_rosters (test_id, roll_number)';
    END IF;
END $$;
