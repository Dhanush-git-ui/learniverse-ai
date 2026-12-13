"""Regression tests for Company-Based assessment patterns, combined pool assembly, and SQL/Written sections."""
from __future__ import annotations

import json
import sqlite3
import sys
import unittest
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from modules.assessment import company_patterns, question_bank_admin
from modules.assessment.api import SQLiteCursorAdapter
from modules.identity.auth import User


class TestCompanyPatterns(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = sqlite3.connect(":memory:", check_same_thread=False)
        cls.conn.row_factory = sqlite3.Row
        cls.conn.execute("CREATE TABLE test_sessions (session_id TEXT PRIMARY KEY, test_id TEXT)")
        cls.conn.execute("CREATE TABLE test_candidate_sessions (session_id TEXT PRIMARY KEY, test_id TEXT)")
        cls.conn.execute("""CREATE TABLE questions (
            id TEXT PRIMARY KEY, category TEXT NOT NULL, question_type TEXT DEFAULT 'mcq', topic TEXT NOT NULL,
            subtopic TEXT, difficulty TEXT NOT NULL, question TEXT NOT NULL,
            options TEXT, correct_option TEXT, answer TEXT, explanation TEXT,
            marks INTEGER DEFAULT 1, negative_marks REAL DEFAULT 0,
            estimated_time INTEGER DEFAULT 90, tags TEXT DEFAULT '[]',
            generator_version TEXT DEFAULT 'test', examples TEXT
        )""")
        cls.db = SQLiteCursorAdapter(cls.conn)
        question_bank_admin._schema_ready = False
        question_bank_admin.ensure_question_bank_schema(cls.db)

        for slug, name in (
            ("tcs", "TCS"), ("deloitte", "Deloitte"), ("jman-group", "JMAN Group"),
            ("wipro", "Wipro"), ("cognizant", "CTS (Cognizant)"), ("infosys", "Infosys"),
        ):
            cls.db.execute("INSERT OR IGNORE INTO question_companies (slug, name) VALUES (%s,%s)", (slug, name))
        cls.db.execute("INSERT OR IGNORE INTO question_roles (slug, name) VALUES (%s,%s)", ("software-engineer", "Software Engineer"))

        def add_q(qid, cat, qtype, topic, prompt, *, status="Approved", correct="A", tags=None, company=None, cases=None, answer="Opt1"):
            cls.db.execute(
                "INSERT INTO questions (id, category, question_type, topic, subtopic, difficulty, question, options, correct_option, answer, explanation, review_status, tags, test_cases) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    qid, cat, qtype, topic, topic, "Medium", prompt,
                    json.dumps(["Opt1", "Opt2", "Opt3", "Opt4"]) if qtype == "mcq" else "[]",
                    correct if qtype == "mcq" else None,
                    answer,
                    "Explanation text.",
                    status,
                    json.dumps(tags or []),
                    json.dumps(cases) if cases else None,
                ),
            )
            if company:
                cls.db.execute(
                    "INSERT INTO question_company_roles (question_id, company_slug, role_slug, recruitment_stage, provenance) VALUES (%s,%s,%s,%s,%s)",
                    (qid, company, "software-engineer", "OA", "Company-Style Practice Question"),
                )

        # Combined pool: verbal (including fill-in-the-blanks), quant, logical, tech, coding, sql, written
        for i in range(15):
            add_q(f"v-mcq-{i}", "Verbal Ability", "mcq", "Grammar", f"Verbal question {i}", tags=["grammar"])
        for i in range(5):
            add_q(f"v-blank-{i}", "Verbal Ability", "mcq", "Sentence Completion", f"Fill blank question {i}", tags=["fill-in-the-blanks"])
        for i in range(25):
            add_q(f"q-num-{i}", "Quantitative Aptitude", "mcq", "Arithmetic", f"Quant question {i}")
        for i in range(25):
            add_q(f"q-log-{i}", "Logical Reasoning", "mcq", "Series", f"Logic question {i}")
        for i in range(15):
            add_q(f"q-tech-{i}", "Programming and Coding", "mcq", "Programming Fundamentals", f"Pseudocode output {i}")
        for i in range(15):
            add_q(f"q-dbms-{i}", "DBMS and SQL", "mcq", "Aggregate Filters", f"SQL MCQ {i}")
        for i in range(5):
            add_q(
                f"c-dsa-{i}", "Programming and Coding", "coding", "Strings", f"Coding DSA {i}",
                company="jman-group" if i < 2 else "tcs",
                cases=[{"stdin": "1\n", "expected": "1"}],
            )
        for i in range(4):
            add_q(
                f"sql-q-{i}", "DBMS and SQL", "sql", "SQL Joins", f"SQL query task {i}",
                company="jman-group",
                answer=json.dumps({"rubrics": [{"criterion": "SQL", "marks": 10, "signals": ["SELECT", "JOIN"]}]}),
            )
        add_q(
            "written-essay-1", "Written Communication", "scenario", "Wipro Written Communication (Essay)",
            "Write an essay on team engineering practices.",
            company="wipro",
            answer=json.dumps({"rubrics": [{"criterion": "Clarity", "marks": 10, "signals": ["engineering", "team"]}]}),
        )
        add_q("unkeyed-tcs-v1", "Verbal Ability", "mcq", "Grammar", "Unkeyed question from TCS docx", status="Pending Review", correct=None)
        cls.conn.commit()

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()

    def test_all_eight_company_patterns_and_pool_summary(self):
        summary = company_patterns.list_company_patterns_summary(self.db)
        slugs = [item["slug"] for item in summary["patterns"]]
        self.assertEqual(
            slugs,
            ["tcs", "hcltech", "deloitte", "birlasoft", "jman-group", "cognizant", "wipro", "infosys"],
        )
        tcs = next(item for item in summary["patterns"] if item["slug"] == "tcs")
        self.assertEqual([s["target_count"] for s in tcs["sections"]], [25, 20, 20, 3])
        self.assertEqual(tcs["total_target_questions"], 68)

        cts = next(item for item in summary["patterns"] if item["slug"] == "cognizant")
        self.assertTrue(any("Communication Assessment" in stage["stage"] for stage in cts["advisory_stages"]))

    def test_deloitte_subquotas_and_jman_multi_type_assembly(self):
        deloitte = company_patterns.assemble_company_pattern(self.db, "deloitte")
        eng = next(s for s in deloitte["sections"] if s["name"] == "English / Language Skills")
        apt = next(s for s in deloitte["sections"] if s["name"] == "General Aptitude")
        self.assertEqual(eng["questionsCount"], 13)
        self.assertEqual(apt["questionsCount"], 22)
        blanks_selected = sum(1 for qid in eng["selectedQuestionIds"] if qid.startswith("v-blank-"))
        self.assertEqual(blanks_selected, 3)

        all_ids = [qid for s in deloitte["sections"] for qid in s["selectedQuestionIds"]]
        self.assertEqual(len(all_ids), len(set(all_ids)))

        jman = company_patterns.assemble_company_pattern(self.db, "jman-group")
        types = {s["name"]: s["type"] for s in jman["sections"]}
        self.assertEqual(types["Coding"], "Coding")
        self.assertEqual(types["SQL"], "SQL")
        # Company-tagged coding items prioritized first
        coding_sec = next(s for s in jman["sections"] if s["name"] == "Coding")
        self.assertEqual(coding_sec["questionsCount"], 4)
        self.assertIn("c-dsa-0", coding_sec["selectedQuestionIds"])
        self.assertIn("c-dsa-1", coding_sec["selectedQuestionIds"])

    def test_compile_sections_preserves_distinct_names_timers_sql_and_written(self):
        wipro = company_patterns.assemble_company_pattern(self.db, "wipro")
        jman = company_patterns.assemble_company_pattern(self.db, "jman-group")
        written_sec = next(s for s in wipro["sections"] if s["type"] == "Written")
        sql_sec = next(s for s in jman["sections"] if s["type"] == "SQL")
        quant_sec = next(s for s in wipro["sections"] if s["name"] == "Quantitative Ability")
        logical_sec = next(s for s in wipro["sections"] if s["name"] == "Logical Ability")

        compiled, snapshots = question_bank_admin._compile_trainer_sections(
            self.db, [quant_sec, logical_sec, written_sec, sql_sec], "test-compile"
        )
        self.assertEqual(len(compiled), 4)
        categories = {snap["category"] for snap in snapshots}
        self.assertIn("Quantitative Ability", categories)
        self.assertIn("Logical Ability", categories)
        self.assertIn("Written Communication (Essay)", categories)
        self.assertIn("SQL", categories)
        # Wipro uses per-section timer while JMAN SQL section does not
        quant_snaps = [s for s in snapshots if s["category"] == "Quantitative Ability"]
        sql_snaps = [s for s in snapshots if s["category"] == "SQL"]
        self.assertEqual(quant_snaps[0].get("section_minutes"), 16)
        self.assertNotIn("section_minutes", sql_snaps[0])

    def test_review_unkeyed_mcq_requires_and_persists_correct_option(self):
        admin = User(id="admin-1", role="admin")
        with self.assertRaises(HTTPException) as exc:
            question_bank_admin.review_question(
                "unkeyed-tcs-v1",
                question_bank_admin.QuestionReviewRequest(
                    status="Approved",
                    note="Reviewed question and checked grammar rules.",
                    answer_status="Answer Verified",
                    expert_review_status="Expert Reviewed",
                    evidence="Checked against grammar workbook and verified option B.",
                ),
                admin,
                self.db,
            )
        self.assertEqual(exc.exception.status_code, 422)

        approved = question_bank_admin.review_question(
            "unkeyed-tcs-v1",
            question_bank_admin.QuestionReviewRequest(
                status="Approved",
                note="Reviewed question and assigned verified option B.",
                answer_status="Answer Verified",
                expert_review_status="Expert Reviewed",
                evidence="Checked against grammar workbook and verified option B.",
                correct_option="B",
            ),
            admin,
            self.db,
        )
        self.assertEqual(approved["review_status"], "Approved")
        row = self.conn.execute("SELECT correct_option, answer FROM questions WHERE id='unkeyed-tcs-v1'").fetchone()
        self.assertEqual(tuple(row), ("B", "Opt2"))

    def test_legacy_placement_categories_map_to_pattern_categories(self):
        def cats(category, topic):
            return company_patterns._row_categories({"category": category, "topic": topic})

        self.assertIn("quantitative aptitude", cats("Aptitude", "Time and Work"))
        self.assertIn("logical reasoning", cats("Aptitude", "Syllogisms"))
        self.assertNotIn("quantitative aptitude", cats("Aptitude", "Syllogisms"))
        self.assertIn("verbal ability", cats("Verbal", "Synonyms"))
        self.assertIn("dbms and sql", cats("Computer_Fundamentals", "DBMS"))
        self.assertIn("computer fundamentals", cats("Computer_Fundamentals", "DBMS"))
        self.assertIn("data structures and algorithms", cats("Coding", "Binary Tree"))
        self.assertEqual(cats("Quantitative Aptitude", "Percentages"), {"quantitative aptitude"})

        rows = [{
            "id": "legacy-1", "category": "Verbal", "topic": "Synonyms", "question_type": "mcq",
            "review_status": "Approved", "correct_option": "A", "_tags": set(), "_companies": set(),
        }]
        rows[0]["_publishable"] = company_patterns._publishable(rows[0])
        rows[0]["_categories"] = company_patterns._row_categories(rows[0])
        matched = company_patterns._matching_candidates(rows, "mcq", ("Verbal Ability",), status="Approved")
        self.assertEqual([r["id"] for r in matched], ["legacy-1"])

    def test_only_publishable_questions_count_as_approved(self):
        base = {"category": "Coding", "topic": "Arrays", "question_type": "coding", "review_status": "Approved",
                "_tags": set(), "_companies": set()}
        no_cases = {**base, "id": "coding-no-cases", "test_cases": None}
        with_cases = {**base, "id": "coding-with-cases",
                      "test_cases": json.dumps([{"input": "1 2\n", "output": "3\n"}])}
        unkeyed_mcq = {**base, "id": "mcq-unkeyed", "question_type": "mcq", "category": "Verbal",
                       "topic": "Synonyms", "correct_option": None}
        self.assertFalse(company_patterns._publishable(no_cases))
        self.assertTrue(company_patterns._publishable(with_cases))
        self.assertFalse(company_patterns._publishable(unkeyed_mcq))

        rows = [no_cases, with_cases]
        for row in rows:
            row["_categories"] = company_patterns._row_categories(row)
            row["_publishable"] = company_patterns._publishable(row)
        matched = company_patterns._matching_candidates(
            rows, "coding", ("Programming and Coding", "Data Structures and Algorithms"), status="Approved")
        self.assertEqual([r["id"] for r in matched], ["coding-with-cases"])

    def test_company_based_bundle_integrity(self):
        bundle_path = ROOT / "backend" / "data" / "company_based_question_bank.json"
        self.assertTrue(bundle_path.is_file())
        bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
        meta = bundle["metadata"]
        self.assertEqual(meta["coding_verified_executed"], 31)
        self.assertEqual(meta["sql_verified_executed"], 8)
        self.assertGreaterEqual(meta["docx_mcq_count"], 250)


if __name__ == "__main__":
    unittest.main()
