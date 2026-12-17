"""Result-based grading of SQL answers (modules/assessment/sql_grading.py)."""
import json
import pathlib
import unittest
from decimal import Decimal

from modules.assessment import grading, sql_grading
from modules.assessment.question_bank_admin import _question_snapshot
from modules.assessment.questions import _sanitize_questions_for_candidate

BANK = pathlib.Path(__file__).resolve().parents[1] / "data" / "company_based_question_bank.json"


def _bank_sql_questions():
    data = json.loads(BANK.read_text(encoding="utf-8"))
    rows = data if isinstance(data, list) else data["questions"]
    return {row["id"]: row for row in rows if row.get("questionType") == "sql"}


SQL_ROWS = _bank_sql_questions()
SECTION = {"id": "sql-1", "name": "SQL", "type": "SQL", "timeLimit": 40}


def snapshot(question_id, marks=10):
    """The question exactly as a published test stores it."""
    row = SQL_ROWS[question_id]
    db_row = {"id": row["id"], "question": row["prompt"], "question_type": "sql",
              "answer": row["answer"], "topic": row["topic"], "difficulty": row["difficulty"]}
    return _question_snapshot(db_row, SECTION, Decimal(marks))


def score(question_id, answer):
    return grading._score_scenario_submission(answer, snapshot(question_id))


class CorrectAlternativesGetFullMarks(unittest.TestCase):
    def assert_full(self, question_id, answer):
        attempted, marks, correct, review = score(question_id, answer)
        self.assertEqual((attempted, marks, correct, review), (True, 10.0, True, False), answer)

    def test_not_exists_instead_of_left_join(self):
        self.assert_full("comp-sql-jman-04", """
            SELECT dept_name FROM Departments d
            WHERE NOT EXISTS (SELECT 1 FROM Employees e WHERE e.dept_id = d.dept_id)""")

    def test_correlated_subquery_instead_of_window_function(self):
        # Ties on salary come back in a different order than the reference; still correct.
        self.assert_full("comp-sql-jman-02", """
            SELECT e.dept_id, e.emp_name, e.salary FROM Employees e
            WHERE e.dept_id IS NOT NULL
              AND (SELECT COUNT(DISTINCT x.salary) FROM Employees x
                   WHERE x.dept_id = e.dept_id AND x.salary > e.salary) < 2
            ORDER BY e.dept_id, e.salary DESC, e.emp_name DESC;""")

    def test_limit_offset_second_highest(self):
        self.assert_full("comp-sql-birlasoft-01", """
            SELECT (SELECT DISTINCT salary FROM Employee ORDER BY salary DESC LIMIT 1 OFFSET 1)
                   AS second_highest""")

    def test_null_accepted_where_prompt_allows_it(self):
        self.assert_full("comp-sql-jman-01", """
            select e.emp_name, d.dept_name from Employees e
            left join Departments d on d.dept_id = e.dept_id""")

    def test_fenced_answer_with_comments_and_where_join(self):
        self.assert_full("comp-sql-birlasoft-03", """```sql
-- old-style join; column aliases differ from the reference
SELECT Employee.emp_name AS name, Department.dept_name AS department /* ; */
FROM Employee, Department WHERE Employee.dept_id = Department.dept_id
ORDER BY 2, 1;
```""")

    def test_self_join_with_in_subquery(self):
        self.assert_full("comp-sql-jman-03", """
            SELECT emp_name FROM Employees e
            WHERE salary > (SELECT m.salary FROM Employees m WHERE m.emp_id = e.manager_id)""")


class WrongQueriesDoNotGetFullMarks(unittest.TestCase):
    def assert_not_full(self, question_id, answer):
        attempted, marks, correct, _ = score(question_id, answer)
        self.assertTrue(attempted)
        self.assertFalse(correct, answer)
        self.assertLessEqual(marks, 10 * grading.SQL_MISMATCH_RUBRIC_CAP, answer)

    def test_not_in_with_null_dept_id_returns_nothing(self):
        self.assert_not_full("comp-sql-jman-04",
                             "SELECT dept_name FROM Departments WHERE dept_id NOT IN (SELECT dept_id FROM Employees)")

    def test_non_distinct_offset_misses_tied_top_salary(self):
        self.assert_not_full("comp-sql-birlasoft-01",
                             "SELECT salary AS second_highest FROM Employee ORDER BY salary DESC LIMIT 1 OFFSET 1")

    def test_inclusive_boundary_and_keywords_present(self):
        # Every rubric signal is present, so keywords alone would have given 10/10.
        answer = "SELECT dept_id, COUNT(*) FROM Employee GROUP BY dept_id HAVING COUNT(*) >= 3 ORDER BY dept_id"
        self.assertEqual(grading._score_rubric_signals(answer.casefold(), snapshot("comp-sql-birlasoft-02"))[1], 10.0)
        self.assert_not_full("comp-sql-birlasoft-02", answer)

    def test_required_order_is_enforced(self):
        self.assert_not_full("comp-sql-birlasoft-03", """
            SELECT e.emp_name, d.dept_name FROM Employee e JOIN Department d ON e.dept_id = d.dept_id
            ORDER BY e.emp_name""")

    def test_syntax_error_gets_capped_partial_credit(self):
        attempted, marks, correct, _ = score("comp-sql-birlasoft-04", "SELECT emp_name, COUNT( FROM Employee GROUP BY")
        self.assertTrue(attempted)
        self.assertFalse(correct)
        self.assertGreater(marks, 0)
        self.assertLessEqual(marks, 5.0)


class UnsafeStatementsAreRejected(unittest.TestCase):
    UNSAFE = [
        "DROP TABLE Employee",
        "DELETE FROM Employee",
        "INSERT INTO Employee VALUES (99, 'x', 1, 1, NULL)",
        "UPDATE Employees SET salary = 0",
        "SELECT 1; DROP TABLE Employee",
        "SELECT emp_name FROM Employee; SELECT 1",
        "WITH t AS (SELECT 1) DELETE FROM Employee",
        "PRAGMA table_info(Employee)",
        "ATTACH DATABASE 'x.db' AS other",
        "CREATE TABLE t (a)",
        "SELECT load_extension('evil')",
        "SELECT name FROM sqlite_master",
        "SELECT length(zeroblob(1000000000))",
    ]

    def test_rejected_and_scored_zero(self):
        question = snapshot("comp-sql-birlasoft-02")
        for statement in self.UNSAFE:
            with self.subTest(statement=statement):
                grade = sql_grading.grade_sql_answer(statement, question)
                self.assertEqual(grade.status, "rejected", grade.detail)
        # Keyword signals never rescue a rejected statement.
        hostile = "SELECT dept_id, COUNT(*) FROM Employee GROUP BY dept_id HAVING COUNT(*) > 3; DROP TABLE Employee"
        self.assertEqual(grading._score_scenario_submission(hostile, question), (True, 0.0, False, False))

    def test_runaway_query_hits_time_limit(self):
        with self.assertRaises(sql_grading.SqlExecutionError) as ctx:
            sql_grading.run_select(
                "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT COUNT(*) FROM n",
                time_limit=0.2)
        self.assertIn("time limit", str(ctx.exception))

    def test_row_cap(self):
        with self.assertRaises(sql_grading.SqlExecutionError) as ctx:
            sql_grading.run_select("SELECT * FROM Employees a, Employees b, Employees c, Employees d")
        self.assertIn("more than", str(ctx.exception))

    def test_sandbox_is_fresh_each_run(self):
        sql_grading.grade_sql_answer("DELETE FROM Employee", snapshot("comp-sql-birlasoft-01"))
        self.assertEqual(len(sql_grading.run_select("SELECT * FROM Employee").rows), 9)


class ReferenceQueriesAndPlumbing(unittest.TestCase):
    def test_every_bank_reference_matches_itself(self):
        self.assertEqual(len(SQL_ROWS), 8)
        for question_id, row in SQL_ROWS.items():
            with self.subTest(question_id=question_id):
                reference = json.loads(row["answer"])["reference_sql"]
                self.assertEqual(score(question_id, reference), (True, 10.0, True, False))

    def test_reference_sql_is_kept_for_grading_but_hidden_from_candidates(self):
        question = snapshot("comp-sql-jman-04")
        self.assertIn("LEFT JOIN", question["reference_sql"])
        public = _sanitize_questions_for_candidate([question])[0]
        self.assertNotIn("reference_sql", public)
        self.assertNotIn("rubrics", public)

    def test_questions_without_reference_keep_keyword_rubric(self):
        question = {"marks": 10, "rubrics": [{"criterion": "c", "marks": 10, "signals": ["select", "join"]}]}
        self.assertEqual(grading._score_scenario_submission("SELECT * FROM a JOIN b", question), (True, 10.0, True, False))
        self.assertEqual(grading._score_scenario_submission("", question), (False, 0.0, False, False))



COURSES = ("CREATE TABLE courses(course_id INT, title TEXT); CREATE TABLE enrollments(student_id INT, course_id INT);"
           "INSERT INTO courses VALUES (1, 'Python Basics'), (2, 'SQL Fundamentals'), (3, 'Power BI');"
           "INSERT INTO enrollments VALUES (101, 1), (102, 1), (103, 1), (101, 2), (104, 2), (102, 3);")
COURSES_REFERENCE = ("SELECT c.title, COUNT(*) AS total_students FROM courses c JOIN enrollments e "
                     "ON e.course_id = c.course_id GROUP BY c.title HAVING COUNT(*) >= 2 ORDER BY total_students DESC")


class QuestionSchemaTests(unittest.TestCase):
    def question(self):
        answer = json.dumps({"reference_sql": COURSES_REFERENCE, "schema_sql": COURSES, "rubrics": []})
        db_row = {"id": "own-schema", "question": "List popular courses, highest count first.", "question_type": "sql",
                  "answer": answer, "topic": "SQL", "difficulty": "Easy"}
        return _question_snapshot(db_row, SECTION, Decimal(10))

    def test_question_tables_replace_the_sample_tables(self):
        question = self.question()
        self.assertEqual(question["schema_sql"], COURSES)
        self.assertNotIn("schema_sql", _sanitize_questions_for_candidate([question])[0])
        good = "select title, count(student_id) n from enrollments join courses using (course_id) " \
               "group by title having n > 1 order by n desc"
        self.assertTrue(sql_grading.grade_sql_answer(good, question).matched)
        self.assertEqual(sql_grading.grade_sql_answer("SELECT * FROM Employee", question).status, "error")
        # The sample tables are untouched for questions without their own schema.
        self.assertEqual(len(sql_grading.run_select("SELECT * FROM Employee").rows), 9)

    def test_schema_scripts_cannot_leave_the_sandbox(self):
        for script in ("ATTACH DATABASE 'escape.db' AS x", "PRAGMA writable_schema = 1",
                       "CREATE TABLE t(a); SELECT load_extension('x')",
                       "CREATE TABLE t(a); WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) "
                       "INSERT INTO t SELECT x FROM c"):
            with self.subTest(script=script):
                self.assertIn("does not run", sql_grading.check_question_schema(script, "SELECT 1"))
        self.assertIsNone(sql_grading.check_question_schema(COURSES, COURSES_REFERENCE))

    def test_reference_without_schema_must_run_on_sample_tables(self):
        self.assertIsNone(sql_grading.check_question_schema(None, "SELECT * FROM Employee"))
        problem = sql_grading.check_question_schema(None, "SELECT * FROM orders")
        self.assertIn("built-in sample tables", problem)


if __name__ == "__main__":
    unittest.main()
