CREATE TABLE IF NOT EXISTS student_cohort_memberships (
    roll_number TEXT PRIMARY KEY,
    academic_year TEXT NOT NULL,
    department TEXT NOT NULL,
    section TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_cohort_selection
    ON student_cohort_memberships (academic_year, department, section);

CREATE TABLE IF NOT EXISTS trainer_test_schedules (
    test_id TEXT PRIMARY KEY REFERENCES trainer_tests(test_id) ON DELETE CASCADE,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    shuffle_questions INTEGER NOT NULL DEFAULT 0,
    shuffle_options INTEGER NOT NULL DEFAULT 0,
    question_count INTEGER NOT NULL CHECK (question_count > 0),
    questions TEXT NOT NULL,
    CHECK (starts_at < ends_at)
);

CREATE TABLE IF NOT EXISTS trainer_test_assignments (
    test_id TEXT NOT NULL REFERENCES trainer_test_schedules(test_id) ON DELETE CASCADE,
    roll_number TEXT NOT NULL,
    academic_year TEXT NOT NULL,
    department TEXT NOT NULL,
    section TEXT NOT NULL,
    PRIMARY KEY (test_id, roll_number)
);

CREATE INDEX IF NOT EXISTS idx_trainer_assignments_roll
    ON trainer_test_assignments (roll_number, test_id);

CREATE INDEX IF NOT EXISTS idx_test_sessions_scheduled_deadline
    ON test_sessions (deadline_at, test_id) WHERE status = 'started';

CREATE TABLE IF NOT EXISTS trainer_test_results (
    session_id UUID PRIMARY KEY REFERENCES test_sessions(session_id) ON DELETE CASCADE,
    result_data TEXT NOT NULL
);
