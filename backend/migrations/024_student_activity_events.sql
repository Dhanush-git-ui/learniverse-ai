-- Student activity log: one row per student action that has no table of its own,
-- so every student activity is kept in the database for analysis.
-- event_type names the action (tutor_debate, code_run, assessment_sample_run,
-- interview_focus_lost, wrong_answer_genealogy, study_goal_set, page_view, ...);
-- details holds the action's own fields.

CREATE TABLE IF NOT EXISTS student_activity_events (
    id          BIGSERIAL PRIMARY KEY,
    user_id     TEXT NOT NULL,
    role        TEXT NOT NULL DEFAULT 'student',
    event_type  TEXT NOT NULL,
    topic_slug  TEXT NOT NULL DEFAULT '',
    details     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_user_time ON student_activity_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_type_time ON student_activity_events (event_type, created_at DESC);
