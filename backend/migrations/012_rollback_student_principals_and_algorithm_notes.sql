-- Rollback additive principal identity and algorithm note tables.
-- Review any newly created student_principals and algorithm_notes records before dropping.
DROP TABLE IF EXISTS algorithm_notes;
DROP TABLE IF EXISTS student_principals;
