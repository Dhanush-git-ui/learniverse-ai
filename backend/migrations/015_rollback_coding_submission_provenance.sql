ALTER TABLE coding_submissions
    DROP COLUMN IF EXISTS assessment_graded,
    DROP COLUMN IF EXISTS execution_attempt_id;
