-- Weekly cumulative tests and student-built practice tests (modules/assessment/weekly_tests.py).
-- An academic calendar gives week 1, the timezone and the weekend test window; a learning plan
-- lists each week's topics; each student follows one plan. The tests themselves are ordinary
-- scheduled trainer tests. ensure_question_bank_schema creates the same tables when missing.
CREATE TABLE IF NOT EXISTS academic_calendars (
    calendar_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    timezone TEXT NOT NULL,
    week1_starts_on TEXT NOT NULL,
    window_opens TEXT NOT NULL,
    window_closes TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS learning_plans (
    plan_id TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL REFERENCES academic_calendars(calendar_id),
    title TEXT NOT NULL,
    weeks TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS learning_plan_students (
    roll_number TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL REFERENCES learning_plans(plan_id) ON DELETE CASCADE,
    assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_learning_plan_students_plan ON learning_plan_students (plan_id, roll_number);

CREATE TABLE IF NOT EXISTS practice_tests (
    test_id TEXT PRIMARY KEY REFERENCES trainer_tests(test_id) ON DELETE CASCADE,
    roll_number TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    weeks TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_practice_tests_roll ON practice_tests (roll_number, created_at);
