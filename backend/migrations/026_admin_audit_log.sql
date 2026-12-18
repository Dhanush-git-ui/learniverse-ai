-- Who opened, closed, edited, duplicated or deleted a scheduled test, changed its students,
-- granted a retake or released its results (test_management.record). Admin changes go straight
-- to the database, so this is the record of who did what.
CREATE TABLE IF NOT EXISTS admin_audit_log (
    event_id TEXT PRIMARY KEY,
    test_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '{}',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_log_test ON admin_audit_log (test_id, created_at);
