-- Rollback 023. Weekly and practice tests already published stay as trainer tests.
DELETE FROM _migrations WHERE filename = '023_weekly_cumulative_tests.sql';
DROP TABLE IF EXISTS practice_tests;
DROP TABLE IF EXISTS learning_plan_students;
DROP TABLE IF EXISTS learning_plans;
DROP TABLE IF EXISTS academic_calendars;
