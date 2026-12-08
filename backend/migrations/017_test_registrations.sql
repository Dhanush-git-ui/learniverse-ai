CREATE TABLE IF NOT EXISTS test_registrations (
    test_id TEXT NOT NULL REFERENCES trainer_test_schedules(test_id) ON DELETE CASCADE,
    roll_number TEXT NOT NULL,
    record_key TEXT NOT NULL UNIQUE,
    principal_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    department TEXT NOT NULL,
    section TEXT NOT NULL,
    academic_year TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (test_id, roll_number)
);
