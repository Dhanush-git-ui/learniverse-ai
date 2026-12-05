-- Rollback for 013_session_lifecycle.sql
DROP INDEX IF EXISTS idx_auth_sessions_family;
DROP INDEX IF EXISTS idx_auth_sessions_user;
DROP TABLE IF EXISTS revoked_tokens;
DROP TABLE IF EXISTS auth_sessions;
