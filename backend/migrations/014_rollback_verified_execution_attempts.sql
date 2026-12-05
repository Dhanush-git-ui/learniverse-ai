-- Rollback for 014_verified_execution_attempts.sql
DROP TABLE IF EXISTS analytics_idempotency;
DROP INDEX IF EXISTS idx_verified_attempts_principal;
DROP TABLE IF EXISTS verified_execution_attempts;
