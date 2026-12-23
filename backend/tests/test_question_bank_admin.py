"""Integration checks for persistent admin question-bank workflows."""
import os
import sqlite3
import sys
import unittest
from pathlib import Path

from fastapi import HTTPException
from pydantic import ValidationError

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from modules.identity.auth import User, require_admin
from modules.assessment.api import SQLiteCursorAdapter
from modules.assessment import question_bank_admin
from modules.assessment.question_bank_admin import (
    BulkApproveRequest, BulkApproveSelection, TrainerTestRequest, QuestionReviewRequest, CreateQuestionRequest,
    bulk_approve_questions, list_questions, preview_bulk_approve, review_question,
    create_question, save_trainer_test, delete_trainer_test, archive_trainer_test,
    get_question_bank_facets, router as question_bank_router,
)


class TestAdminQuestionBank(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.setdefault("API_SECRET_KEY", "question-bank-tests-secret")
        cls.connection = sqlite3.connect(":memory:", check_same_thread=False)
        cls.connection.row_factory = sqlite3.Row
        cls.connection.execute("CREATE TABLE test_sessions (session_id TEXT PRIMARY KEY, test_id TEXT)")
        cls.connection.execute("CREATE TABLE test_candidate_sessions (session_id TEXT PRIMARY KEY, test_id TEXT)")
        cls.connection.execute("""CREATE TABLE questions (
            id TEXT PRIMARY KEY, category TEXT NOT NULL, question_type TEXT DEFAULT 'mcq', topic TEXT NOT NULL,
            subtopic TEXT, difficulty TEXT NOT NULL, question TEXT NOT NULL,
            options TEXT, correct_option TEXT, answer TEXT, explanation TEXT,
            marks INTEGER DEFAULT 1, negative_marks REAL DEFAULT 0,
            estimated_time INTEGER DEFAULT 90, tags TEXT DEFAULT '[]',
            generator_version TEXT DEFAULT 'test', examples TEXT
        )""")
        cls.db = SQLiteCursorAdapter(cls.connection)
        question_bank_admin._schema_ready = False
        question_bank_admin.ensure_question_bank_schema(cls.db)
        cls.db.execute("INSERT INTO questions (id, category, topic, difficulty, question, options, correct_option, answer, explanation, review_status, tags) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                       ("approved-1", "Programming", "Python", "Easy", "Which is immutable?", ["list", "tuple", "dict", "set"], "B", "tuple", "Tuple is immutable.", "Approved", ["python"]))
        cls.db.execute("INSERT INTO questions (id, category, topic, difficulty, question, options, correct_option, answer, explanation, review_status, tags) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                       ("pending-1", "Programming", "Python", "Medium", "Pending example?", ["A", "B", "C", "D"], "A", "A", "Pending review.", "Pending Review", ["python"]))
        cls.db.execute("INSERT INTO question_companies (slug, name) VALUES (%s,%s)", ("tcs", "TCS"))
        cls.db.execute("INSERT INTO question_roles (slug, name) VALUES (%s,%s)", ("software-engineer", "Software Engineer"))
        cls.db.execute("INSERT INTO question_company_roles (question_id, company_slug, role_slug, recruitment_stage, provenance) VALUES (%s,%s,%s,%s,%s)",
                       ("approved-1", "tcs", "software-engineer", "Technical", "Company-Style Practice Question"))
        cls.db.execute("INSERT INTO question_role_links (question_id, role_slug, provenance) VALUES (%s,%s,%s)",
                       ("pending-1", "software-engineer", "Source-Verified Practice Question"))
        cls.connection.commit()

    @classmethod
    def tearDownClass(cls):
        cls.connection.close()

    def setUp(self):
        self.connection.execute("DELETE FROM questions WHERE id NOT IN ('approved-1', 'pending-1')")
        self.connection.execute("UPDATE questions SET review_status='Pending Review' WHERE id='pending-1'")
        self.connection.execute("DELETE FROM trainer_tests")
        self.connection.execute("DELETE FROM test_sessions")
        self.connection.execute("DELETE FROM test_candidate_sessions")
        self.connection.execute("DELETE FROM question_review_events")
        self.connection.commit()

    def test_question_answers_require_admin_auth(self):
        self.assertTrue(any(dependency.dependency is require_admin for dependency in question_bank_router.dependencies))

    def test_server_filters_and_default_approved_status(self):
        response = list_questions(search="", category="", topic="", difficulty="", question_type="", company="", role="", status="Approved", page=1, page_size=1, db=self.db)
        self.assertEqual(response["total"], 1)
        self.assertEqual(response["items"][0]["id"], "approved-1")
        filtered = list_questions(search="", category="", topic="", difficulty="", question_type="", company="tcs", role="software-engineer", status="Approved", page=1, page_size=20, db=self.db)
        self.assertEqual(filtered["total"], 1)
        role_only = list_questions(search="", category="", topic="", difficulty="", question_type="", company="", role="software-engineer", status="all", page=1, page_size=20, db=self.db)
        self.assertEqual(role_only["total"], 2)
        all_status = list_questions(search="", category="", topic="", difficulty="", question_type="", company="", role="", status="all", page=1, page_size=1, db=self.db)
        self.assertEqual(all_status["total"], 2)
        self.assertEqual(all_status["pages"], 2)

    def test_facets_backfill_from_legacy_question_rows(self):
        facets = get_question_bank_facets(db=self.db)
        self.assertIn({"value": "Programming"}, facets["categories"])
        self.assertIn({"value": "Python"}, facets["topics"])

    def test_approval_audit_and_test_requires_approved_questions(self):
        with self.assertRaises(ValidationError):
            QuestionReviewRequest(status="Rejected", note=" " * 20)
        pending_test = TrainerTestRequest(id="test-1", title="Test", roleName="Software Engineer", status="Draft", sections=[{"id": "s1", "type": "MCQ", "selectedQuestionIds": ["pending-1"]}])
        with self.assertRaises(HTTPException) as denied:
            save_trainer_test("test-1", pending_test, User(id="admin-1", role="admin"), self.db)
        self.assertEqual(denied.exception.status_code, 400)
        with self.assertRaises(HTTPException) as approval_without_evidence:
            review_question("pending-1", QuestionReviewRequest(status="Approved", note="Verified answer and explanations."), User(id="admin-1", role="admin"), self.db)
        self.assertEqual(approval_without_evidence.exception.status_code, 422)
        reviewed = review_question("pending-1", QuestionReviewRequest(status="Approved", note="Verified answer and explanations.", structural_status="Structurally Validated", answer_status="Answer Verified", expert_review_status="Expert Reviewed", evidence="Compared with authoritative Python documentation and recalculated independently."), User(id="admin-1", role="admin"), self.db)
        self.assertEqual(reviewed["review_status"], "Approved")
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM question_review_events WHERE question_id='pending-1'").fetchone()[0], 1)
        request = TrainerTestRequest(id="test-1", title="Test", roleName="Software Engineer", status="Draft", totalTime=10, totalScore=1,
            sections=[{"id": "s1", "name": "Python", "type": "MCQ", "timeLimit": 10, "questionsCount": 1, "score": 1, "selectedQuestionIds": ["pending-1"]}])
        saved = save_trainer_test("test-1", request, User(id="admin-1", role="admin"), self.db)
        self.assertEqual(saved["id"], "test-1")
        self.db.execute("SELECT section_data FROM trainer_test_sections WHERE test_id=%s", ("test-1",))
        self.assertEqual(self.db.fetchone()["section_data"]["selectedQuestionIds"], ["pending-1"])

    def test_rejected_references_list_every_bad_id_without_writes(self):
        for question_id in ("custom-q-legacy", "my-q-legacy", "q-101"):
            self.connection.execute(
                "INSERT INTO questions (id, category, topic, difficulty, question, review_status) "
                "VALUES (?, 'Programming', 'Python', 'Easy', 'Legacy question', 'Approved')",
                (question_id,),
            )
        before = self.connection.execute("SELECT id, review_status FROM questions ORDER BY id").fetchall()
        bad_ids = [
            "missing", "custom-q-legacy", "custom-q-missing", "my-q-legacy", "my-q-missing",
            "q-101", "q-102", "pending-1",
        ]
        with self.assertRaises(HTTPException) as denied:
            question_bank_admin._assert_approved_questions(self.db, bad_ids)
        self.assertEqual(denied.exception.status_code, 400)
        problems = denied.exception.detail["invalid_questions"]
        self.assertEqual([problem["id"] for problem in problems], bad_ids)
        self.assertEqual(len(problems), sum(bool(problem["reason"]) for problem in problems))
        self.assertEqual(self.connection.execute("SELECT id, review_status FROM questions ORDER BY id").fetchall(), before)

    def test_custom_question_is_pending_until_explicit_review(self):
        request_data = {
            "question": "  What is the capital of France?  ",
            "topic": "  General Knowledge  ",
            "difficulty": "Easy",
            "options": [" Paris ", "London"],
            "correct_option": "a",
            "explanation": "Paris is the capital.",
        }
        for invalid_change in (
            {"question": "   "}, {"topic": " "}, {"difficulty": "Unknown"},
            {"options": ["Only option"]}, {"options": ["Paris", " "]},
            {"options": ["Paris", "paris"]}, {"correct_option": "C"},
            {"correct_option": "AB"}, {"id": "approved-1"}, {"review_status": "Approved"},
        ):
            with self.subTest(invalid_change=invalid_change), self.assertRaises(ValidationError):
                CreateQuestionRequest(**{**request_data, **invalid_change})

        admin = User(id="admin-1", role="admin")
        created = create_question(CreateQuestionRequest(**request_data), admin, self.db)
        self.assertTrue(created["id"].startswith("question-"))
        self.assertEqual(created["status"], "Pending Review")
        self.assertEqual(
            tuple(self.connection.execute(
                "SELECT question, topic, options, correct_option, answer FROM questions WHERE id=?",
                (created["id"],),
            ).fetchone()),
            ("What is the capital of France?", "General Knowledge", '["Paris", "London"]', "A", "Paris"),
        )
        test_request = TrainerTestRequest(
            id="authored-test", title="Authored test",
            sections=[{"id": "authored-section", "selectedQuestionIds": [created["id"]]}],
        )
        with self.assertRaises(HTTPException) as denied:
            save_trainer_test("authored-test", test_request, admin, self.db)
        self.assertEqual(denied.exception.status_code, 400)
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM question_review_events").fetchone()[0], 0)

        review_question(
            created["id"],
            QuestionReviewRequest(
                status="Approved", note="Verified answer and options.",
                answer_status="Answer Verified", expert_review_status="Expert Reviewed",
                evidence="Verified the answer using an authoritative reference.",
            ),
            admin, self.db,
        )
        self.assertEqual(save_trainer_test("authored-test", test_request, admin, self.db)["question_count"], 1)
        event = self.connection.execute("SELECT question_id, status, reviewer_id FROM question_review_events").fetchone()
        self.assertEqual(tuple(event), (created["id"], "Approved", admin.id))

    def _add_bulk_questions(self):
        rows = [
            ("bulk-keyed", "mcq", "Arrays", ["A", "B"], "B", None),
            ("bulk-unkeyed", "mcq", "Arrays", ["A", "B"], None, None),
            ("bulk-bad-key", "mcq", "Arrays", ["A", "B"], "D", None),
            ("bulk-coding", "coding", "Arrays", None, None, [{"stdin": "1", "expected": "1"}]),
            ("bulk-coding-untested", "coding", "Arrays", None, None, []),
            ("bulk-other-topic", "mcq", "Graphs", ["A", "B"], "A", None),
        ]
        for question_id, kind, topic, options, key, cases in rows:
            self.db.execute(
                "INSERT INTO questions (id, category, question_type, topic, difficulty, question, options, correct_option, test_cases, review_status) "
                "VALUES (%s, 'Bulk', %s, %s, 'Easy', 'Bulk question?', %s, %s, %s, 'Pending Review')",
                (question_id, kind, topic, options, key, cases),
            )
        self.connection.commit()

    def _status(self, question_id):
        return self.connection.execute("SELECT review_status FROM questions WHERE id=?", (question_id,)).fetchone()[0]

    def test_bulk_approve_by_filter_leaves_unusable_questions_pending(self):
        self._add_bulk_questions()
        admin = User(id="admin-1", role="admin")
        filters = {"category": "Bulk", "topic": "Arrays"}
        preview = preview_bulk_approve(BulkApproveSelection(filters=filters), admin, self.db)
        self.assertEqual(preview, {"approvable": 2, "skipped": {"missing_answer_key": 2, "missing_test_cases": 1}})
        self.assertEqual(self._status("bulk-keyed"), "Pending Review")

        evidence = "Answer keys checked against the source workbook."
        with self.assertRaises(HTTPException) as stale:
            bulk_approve_questions(BulkApproveRequest(filters=filters, evidence=evidence, expected_count=5), admin, self.db)
        self.assertEqual(stale.exception.status_code, 409)
        self.assertEqual(self._status("bulk-keyed"), "Pending Review")

        result = bulk_approve_questions(BulkApproveRequest(filters=filters, evidence=evidence, expected_count=2), admin, self.db)
        self.assertEqual(result["approved"], 2)
        for question_id, status in (("bulk-keyed", "Approved"), ("bulk-coding", "Approved"), ("bulk-unkeyed", "Pending Review"),
                                    ("bulk-bad-key", "Pending Review"), ("bulk-coding-untested", "Pending Review"),
                                    ("bulk-other-topic", "Pending Review"), ("pending-1", "Pending Review")):
            self.assertEqual(self._status(question_id), status, question_id)
        events = self.connection.execute(
            "SELECT question_id, status, reviewer_id, answer_status, evidence FROM question_review_events ORDER BY question_id").fetchall()
        self.assertEqual([tuple(event) for event in events], [
            (question_id, "Approved", "admin-1", "Answer Verified", evidence) for question_id in ("bulk-coding", "bulk-keyed")])

    def test_bulk_approve_ticked_questions_only_touches_pending_ones(self):
        self._add_bulk_questions()
        admin = User(id="admin-1", role="admin")
        ids = ["bulk-keyed", "bulk-keyed", "approved-1", "missing"]
        self.assertEqual(preview_bulk_approve(BulkApproveSelection(question_ids=ids), admin, self.db),
                         {"approvable": 1, "skipped": {"not_pending": 2}})
        bulk_approve_questions(BulkApproveRequest(question_ids=ids, evidence="Checked each answer by hand.", expected_count=1), admin, self.db)
        self.assertEqual(self._status("bulk-keyed"), "Approved")
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM question_review_events").fetchone()[0], 1)
        for invalid in ({}, {"question_ids": []}, {"question_ids": ["a"], "filters": {}}, {"filters": {"status": "Rejected"}}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                BulkApproveSelection(**invalid)
        with self.assertRaises(ValidationError):
            BulkApproveRequest(question_ids=["a"], evidence=" " * 30, expected_count=1)

    def test_attempts_and_monitor_sessions_block_delete_but_allow_archive(self):
        admin = User(id="admin-1", role="admin")
        for test_id in ("with-attempt", "with-monitor", "unused"):
            save_trainer_test(test_id, TrainerTestRequest(id=test_id, title="Test draft"), admin, self.db)
        self.connection.execute("INSERT INTO test_sessions VALUES ('session-1', 'with-attempt')")
        self.connection.execute("INSERT INTO test_candidate_sessions VALUES ('monitor-1', 'with-monitor')")
        for test_id in ("with-attempt", "with-monitor"):
            with self.assertRaises(HTTPException) as denied:
                delete_trainer_test(test_id, admin, self.db)
            self.assertEqual(denied.exception.status_code, 409)
            self.assertEqual(archive_trainer_test(test_id, admin, self.db)["status"], "Archived")

        self.assertTrue(delete_trainer_test("unused", admin, self.db)["deleted"])
        self.assertEqual(
            [tuple(row) for row in self.connection.execute("SELECT test_id, status FROM trainer_tests ORDER BY test_id")],
            [("with-attempt", "Archived"), ("with-monitor", "Archived")],
        )
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM test_sessions").fetchone()[0], 1)
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM test_candidate_sessions").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
