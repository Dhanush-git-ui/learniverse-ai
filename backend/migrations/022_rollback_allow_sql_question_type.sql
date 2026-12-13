-- Rollback 022. Fails if any 'sql' questions remain; remove or retype them first.
DELETE FROM _migrations WHERE filename = '022_allow_sql_question_type.sql';
ALTER TABLE questions DROP CONSTRAINT IF EXISTS valid_question_type;
ALTER TABLE questions
ADD CONSTRAINT valid_question_type
CHECK (question_type IN ('mcq', 'reading_comprehension', 'code_prediction', 'coding', 'scenario'));
