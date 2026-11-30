-- Run against the assessment database. This script never changes rows or schema.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '20s';

WITH latest_review AS (
    SELECT DISTINCT ON (question_id) question_id, status
    FROM question_review_events
    ORDER BY question_id, reviewed_at DESC, review_id DESC
),
question_flags AS (
    SELECT q.id,
           COALESCE(
               q.question LIKE 'Question custom-q-%'
               AND q.options::jsonb = '["A", "B", "C", "D"]'::jsonb
               AND q.answer = 'A',
               false
           ) AS custom_placeholder,
           COALESCE(
               (q.id LIKE 'custom-%' OR q.id LIKE 'my-q-%')
               AND q.question = 'Question ' || q.id
               AND q.options::jsonb = '["A", "B", "C", "D"]'::jsonb
               AND q.answer = 'A',
               false
           ) AS legacy_placeholder,
           q.review_status = 'Approved' AND r.question_id IS NULL AS no_review_event,
           q.review_status = 'Approved' AND r.status IS DISTINCT FROM 'Approved' AS approval_mismatch,
           q.id LIKE 'custom-%' OR q.id LIKE 'my-q-%'
               OR q.id IN ('q-101', 'q-102', 'q-103', 'q-104', 'q-105',
                           'q-106', 'q-107', 'q-108', 'q-109', 'q-110') AS legacy_save_id
    FROM questions q
    LEFT JOIN latest_review r ON r.question_id = q.id
),
affected AS (
    SELECT id, custom_placeholder OR legacy_placeholder AS placeholder,
           approval_mismatch, legacy_save_id AND approval_mismatch AS legacy_approval_candidate
    FROM question_flags
    WHERE custom_placeholder OR legacy_placeholder OR approval_mismatch
),
affected_tests AS (
    SELECT t.test_id, t.status, count(DISTINCT a.id) AS flagged_questions,
           jsonb_agg(DISTINCT a.id ORDER BY a.id) AS flagged_question_ids,
           count(DISTINCT a.id) FILTER (WHERE a.placeholder) AS placeholders,
           count(DISTINCT a.id) FILTER (WHERE a.legacy_approval_candidate) AS legacy_approval_candidates
    FROM trainer_test_questions tq
    JOIN affected a ON a.id = tq.question_id
    JOIN trainer_tests t ON t.test_id = tq.test_id
    GROUP BY t.test_id, t.status
),
session_question_refs AS (
    SELECT s.session_id, a.id AS question_id
    FROM test_sessions s
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(s.questions::jsonb) = 'array' THEN s.questions::jsonb ELSE '[]'::jsonb END
    ) AS item(question)
    JOIN affected a ON a.id = item.question->>'id'
    UNION
    SELECT qr.session_id, a.id
    FROM question_responses qr
    JOIN affected a ON a.id = qr.question_id
),
session_flags AS (
    SELECT s.test_id, s.session_id, bool_or(a.placeholder) AS placeholder,
           bool_or(a.legacy_approval_candidate) AS legacy_approval_candidate
    FROM session_question_refs ref
    JOIN test_sessions s ON s.session_id = ref.session_id
    JOIN affected a ON a.id = ref.question_id
    GROUP BY s.test_id, s.session_id
),
affected_sessions AS (
    SELECT test_id, count(*) AS sessions_with_flagged_questions,
           count(*) FILTER (WHERE placeholder) AS sessions_with_placeholders,
           count(*) FILTER (WHERE legacy_approval_candidate) AS sessions_with_legacy_approval_candidates
    FROM session_flags
    GROUP BY test_id
)
SELECT jsonb_build_object(
    'question_counts', (SELECT to_jsonb(counts) FROM (
        SELECT count(*) AS questions_scanned,
               count(*) FILTER (WHERE custom_placeholder) AS custom_question_placeholders,
               count(*) FILTER (WHERE custom_placeholder OR legacy_placeholder) AS total_placeholders,
               count(*) FILTER (WHERE no_review_event) AS approved_with_no_review_event,
               count(*) FILTER (WHERE approval_mismatch) AS approved_without_latest_approval,
               count(*) FILTER (WHERE approval_mismatch AND legacy_save_id) AS legacy_save_approval_candidates
        FROM question_flags
    ) counts),
    'placeholder_question_ids', (SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]') FROM affected WHERE placeholder),
    'legacy_save_approval_candidate_ids', (SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]') FROM affected WHERE legacy_approval_candidate),
    'trainer_tests', (SELECT COALESCE(jsonb_agg(to_jsonb(t) || jsonb_build_object(
        'total_sessions', (SELECT count(*) FROM test_sessions s WHERE s.test_id = t.test_id)
    ) ORDER BY t.test_id), '[]') FROM affected_tests t),
    'test_sessions_by_test_id', (SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.test_id), '[]') FROM affected_sessions s)
) AS question_bank_damage;

ROLLBACK;
