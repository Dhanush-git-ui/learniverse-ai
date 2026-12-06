-- Rollback for 015_outbox_and_governance.sql
DROP INDEX IF EXISTS idx_auth_sessions_active;
DROP INDEX IF EXISTS idx_verified_attempts_attempt_owner;
DROP INDEX IF EXISTS idx_submission_outbox_pending;
DROP TABLE IF EXISTS submission_outbox;
