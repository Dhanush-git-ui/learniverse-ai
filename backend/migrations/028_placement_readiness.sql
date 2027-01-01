-- Placement Readiness Index (modules/readiness). Scores are worked out from existing tables;
-- only settings, history, and what staff or students add are stored here.

-- Overall weights, companies and their benchmarks. A saved version is never changed, so an old
-- score can always be read against the benchmarks it was measured with.
CREATE TABLE IF NOT EXISTS pri_settings_versions (
    version_id SERIAL PRIMARY KEY,
    settings JSONB NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per student per day (the day's latest calculation).
CREATE TABLE IF NOT EXISTS pri_snapshots (
    student_key TEXT NOT NULL,
    day DATE NOT NULL,
    version_id INTEGER NOT NULL REFERENCES pri_settings_versions(version_id),
    overall INTEGER,
    coverage INTEGER NOT NULL,
    skills JSONB NOT NULL,
    companies JSONB NOT NULL,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (student_key, day)
);

CREATE TABLE IF NOT EXISTS pri_targets (
    student_key TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Projects, experience and resumes a student adds. They count only once staff have scored them.
CREATE TABLE IF NOT EXISTS pri_evidence (
    evidence_id TEXT PRIMARY KEY,
    student_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('project', 'experience', 'resume')),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
    score INTEGER CHECK (score BETWEEN 0 AND 100),
    feedback TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pri_evidence_student ON pri_evidence (student_key, created_at);
CREATE INDEX IF NOT EXISTS idx_pri_evidence_pending ON pri_evidence (created_at) WHERE status = 'pending';

-- Interviews held and marked by a person, kept apart from AI interview reports.
CREATE TABLE IF NOT EXISTS pri_interview_reviews (
    review_id TEXT PRIMARY KEY,
    student_key TEXT NOT NULL,
    criteria JSONB NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pri_interview_reviews_student ON pri_interview_reviews (student_key, created_at);
