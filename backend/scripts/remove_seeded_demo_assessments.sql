-- Manual PostgreSQL cleanup for the catalog seeded by seed_default_multi_tenant_data.
-- Run as a single transaction. Legacy results are matched only by session ID.
BEGIN;

CREATE TEMP TABLE demo_assessment_ids ON COMMIT DROP AS
SELECT id
FROM assessment_tests
WHERE company_id IN ('comp_techhash_01', 'comp_fixly_02');

CREATE TEMP TABLE demo_session_ids ON COMMIT DROP AS
SELECT session_id::text AS id
FROM test_sessions
WHERE test_id IN (SELECT id FROM demo_assessment_ids)
UNION
SELECT session_id::text
FROM test_candidate_sessions
WHERE test_id IN (SELECT id FROM demo_assessment_ids);

-- Some linked tables are present only after later migrations.
DO $$
DECLARE
    entry record;
BEGIN
    FOR entry IN SELECT * FROM (VALUES
        ('question_responses', 'session_id'),
        ('section_results', 'session_id'),
        ('fixly_test_submissions', 'session_id'),
        ('trainer_test_results', 'session_id'),
        ('violations', 'attempt_id'),
        ('bulk_test_submissions', 'session_id'),
        ('submission_outbox', 'session_id'),
        ('candidate_feedback', 'attempt_id')
    ) AS linked(table_name, session_column)
    LOOP
        IF to_regclass(entry.table_name) IS NOT NULL THEN
            EXECUTE format(
                'DELETE FROM %I WHERE %I::text IN (SELECT id FROM demo_session_ids)',
                entry.table_name, entry.session_column
            );
        END IF;
    END LOOP;
    IF to_regclass('assessment_retake_grants') IS NOT NULL THEN
        DELETE FROM assessment_retake_grants WHERE test_id IN (SELECT id FROM demo_assessment_ids)
           OR used_by_session_id IN (SELECT id FROM demo_session_ids);
    END IF;
END $$;

DELETE FROM test_candidate_sessions
WHERE test_id IN (SELECT id FROM demo_assessment_ids)
   OR session_id::text IN (SELECT id FROM demo_session_ids);
DELETE FROM test_sessions WHERE session_id::text IN (SELECT id FROM demo_session_ids);
DELETE FROM test_rosters WHERE test_id IN (SELECT id FROM demo_assessment_ids);
DELETE FROM test_questions WHERE test_id IN (SELECT id FROM demo_assessment_ids);
DELETE FROM assessment_tests WHERE id IN (SELECT id FROM demo_assessment_ids);
DELETE FROM startup_companies WHERE id IN ('comp_techhash_01', 'comp_fixly_02');

COMMIT;
