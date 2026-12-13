-- Allow SQL query-writing questions. Company patterns (JMAN SQL, Cognizant SQL Queries)
-- select question_type = 'sql', and grading already scores them against reference SQL
-- and rubrics, but 001's CHECK constraint rejected the type, so none could be stored.
ALTER TABLE questions DROP CONSTRAINT IF EXISTS valid_question_type;
ALTER TABLE questions
ADD CONSTRAINT valid_question_type
CHECK (question_type IN ('mcq', 'reading_comprehension', 'code_prediction', 'coding', 'scenario', 'sql')) NOT VALID;
