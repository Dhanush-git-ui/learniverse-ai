-- Keep the learning history written by analytics and read by the dashboards.
ALTER TABLE mcq_attempts
    ADD COLUMN IF NOT EXISTS selected_answer TEXT,
    ADD COLUMN IF NOT EXISTS correct_answer TEXT,
    ADD COLUMN IF NOT EXISTS question_text TEXT,
    ADD COLUMN IF NOT EXISTS explanation TEXT;
