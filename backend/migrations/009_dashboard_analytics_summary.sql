-- Aggregate each activity source separately before combining the totals.
CREATE OR REPLACE VIEW v_student_dashboard AS
SELECT
    u.id AS user_id,
    u.roll_number,
    u.name,
    u.branch,
    tv.topics_viewed,
    tv.total_study_seconds,
    ma.mcq_topics_attempted,
    COALESCE(100.0 * ma.correct_attempts / NULLIF(ma.mcq_attempts, 0), 0)::numeric(5,1) AS mcq_accuracy_pct,
    cs.coding_solved,
    cs.coding_submissions,
    tp.top100_solved,
    tv.last_active_at,
    ma.mcq_attempts
FROM users u
CROSS JOIN LATERAL (
    SELECT COUNT(DISTINCT topic_slug) AS topics_viewed,
           COALESCE(SUM(duration_seconds), 0) AS total_study_seconds,
           MAX(started_at) AS last_active_at
    FROM topic_views
    WHERE user_id = u.id OR UPPER(TRIM(user_id)) = UPPER(TRIM(u.roll_number))
) tv
CROSS JOIN LATERAL (
    SELECT COUNT(DISTINCT topic_slug) FILTER (WHERE is_correct IS NOT NULL) AS mcq_topics_attempted,
           COUNT(is_correct) AS mcq_attempts,
           COUNT(*) FILTER (WHERE is_correct) AS correct_attempts
    FROM mcq_attempts
    WHERE user_id = u.id OR UPPER(TRIM(user_id)) = UPPER(TRIM(u.roll_number))
) ma
CROSS JOIN LATERAL (
    SELECT COUNT(DISTINCT problem_id) FILTER (WHERE LOWER(verdict) = 'accepted') AS coding_solved,
           COUNT(*) AS coding_submissions
    FROM coding_submissions
    WHERE (user_id = u.id OR UPPER(TRIM(user_id)) = UPPER(TRIM(u.roll_number)))
      AND (LOWER(action) = 'submit' OR action IS NULL)
) cs
CROSS JOIN LATERAL (
    SELECT COUNT(DISTINCT problem_id) FILTER (WHERE LOWER(status) = 'solved') AS top100_solved
    FROM top100_progress
    WHERE user_id = u.id OR UPPER(TRIM(user_id)) = UPPER(TRIM(u.roll_number))
) tp;
