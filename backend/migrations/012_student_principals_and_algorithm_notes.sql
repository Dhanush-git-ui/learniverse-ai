CREATE TABLE IF NOT EXISTS student_principals (
    principal_id TEXT NOT NULL PRIMARY KEY,
    provider_issuer TEXT NOT NULL,
    provider_subject TEXT NOT NULL,
    record_key TEXT NOT NULL UNIQUE,
    roster_roll TEXT UNIQUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (provider_issuer, provider_subject),
    CHECK (roster_roll IS NULL OR roster_roll = record_key)
);

CREATE TABLE IF NOT EXISTS algorithm_notes (
    owner_role TEXT NOT NULL CHECK (owner_role IN ('student', 'admin')),
    owner_principal TEXT NOT NULL,
    problem_id TEXT NOT NULL,
    context_type TEXT NOT NULL,
    context_id TEXT NOT NULL,
    algorithm TEXT NOT NULL,
    time_complexity TEXT NOT NULL,
    space_complexity TEXT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (owner_role, owner_principal, problem_id, context_type, context_id)
);
