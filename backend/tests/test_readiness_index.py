"""Placement readiness index (modules/analytics/readiness.py), synthetic data only."""
import json
import os
import sqlite3
import uuid
from contextlib import closing, contextmanager

import pytest
from fastapi.testclient import TestClient

from app import app
from auth_fixtures import create_test_access_token
from modules.analytics import readiness
from modules.assessment import db as assessment_db, student_test_marks
from modules.assessment.question_bank_admin import ensure_question_bank_schema

ROLL = "SYNRI0001"
URL = "/api/analytics/readiness"
client = TestClient(app)


def _build(**changes):
    evidence = {"marks": [], "withheld_tests": 0, "solved": {}, "quizzes": {}, "interview_scores": [], "active_days": 0}
    return readiness.build_readiness(**{**evidence, **changes})


def _part(result, key):
    return next(c for c in result["components"] if c["key"] == key)


def _full_quizzes(accuracy=100.0, topics=12):
    return {slug: {"answered": 5, "accuracy": accuracy} for slug in list(readiness.TOPIC_BY_SLUG)[:topics]}


def test_weights_add_up_to_100():
    assert sum(readiness.WEIGHTS.values()) == sum(readiness.WEIGHTS_NO_TESTS.values()) == 100


def test_new_student_scores_zero_and_is_told_where_to_start():
    result = _build()
    assert (result["index"], result["band"]) == (0, "starting")
    assert [s["key"] for s in result["next_steps"]] == ["tests", "coding", "quizzes"]
    assert result["next_steps"][0]["up_to_points"] == 35


def test_full_marks_everywhere_is_100_with_nothing_left_to_do():
    result = _build(marks=[100] * 5, solved={"easy": 20, "medium": 14, "hard": 4}, quizzes=_full_quizzes(),
                    interview_scores=[100] * 3, active_days=20)
    assert (result["index"], result["band"], result["next_steps"]) == (100, "ready", [])


def test_index_is_the_sum_of_the_points_shown():
    result = _build(marks=[61, 47], solved={"easy": 9, "medium": 4}, quizzes=_full_quizzes(73, 5),
                    interview_scores=[58], active_days=7)
    assert result["index"] == sum(c["points"] for c in result["components"])
    assert _part(result, "tests")["score"] == 54
    assert _part(result, "coding")["detail"] == "13 problems solved"


def test_only_the_latest_tests_and_interviews_count():
    result = _build(marks=[80] * 5 + [0], interview_scores=[70] * 3 + [0])
    assert _part(result, "tests")["score"] == 80
    assert _part(result, "interviews")["score"] == 70


def test_unreleased_marks_leave_tests_out_instead_of_counting_as_zero():
    result = _build(withheld_tests=2, solved={"hard": 20}, quizzes=_full_quizzes(), interview_scores=[100], active_days=12)
    assert result["tests_pending"] is True
    assert _part(result, "tests")["points"] is None
    assert result["index"] == 100
    assert result["band"] == "nearly"  # never "ready" without a test mark
    assert _build(marks=[50], withheld_tests=2)["tests_pending"] is False


def test_quizzes_need_three_questions_and_point_to_the_weakest_topic():
    topics = readiness.quiz_topics([
        {"topic_slug": "Linked List", "answered": 2, "correct": 1}, {"topic_slug": "linked-lists", "answered": 2, "correct": 0},
        {"topic_slug": "hash-tables", "answered": 4, "correct": 4}, {"topic_slug": "greedy", "answered": 2, "correct": 2},
        {"topic_slug": "not-a-topic", "answered": 9, "correct": 9}])
    assert topics == {"linked-lists": {"answered": 4, "accuracy": 25.0}, "hash-tables": {"answered": 4, "accuracy": 100.0}}
    assert readiness._quizzes_part(topics)[2:] == ("Revise Linked Lists", "/topics/linked-lists")


# --- which test marks count ------------------------------------------------------------------

@pytest.fixture
def marks_db(tmp_path, monkeypatch):
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(tmp_path / "assessment.db"))
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", False)
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    with contextmanager(assessment_db.get_db_cursor)() as db:
        ensure_question_bank_schema(db)

    def add(test_id, percentage, day, status="completed", roll=ROLL, published=None):
        with closing(sqlite3.connect(assessment_db.SQLITE_DB_PATH)) as conn, conn:
            conn.execute("INSERT INTO test_sessions (session_id, test_id, student_roll_number, status, percentage, end_time) "
                         "VALUES (?,?,?,?,?,?)", (str(uuid.uuid4()), test_id, roll, status, percentage, f"2026-12-{day:02d}"))
            if published is not None:
                conn.execute("INSERT INTO trainer_tests (test_id, title, role_name, total_time, total_score, test_data, status, owner_id) "
                             "VALUES (?,?,?,?,?,?,?,?)",
                             (test_id, "Synthetic", "Synthetic", 10, 10, json.dumps({"resultsPublished": published}), "Published", "synthetic"))
    return add


def test_marks_follow_what_the_student_may_see(marks_db):
    marks_db("placement_assessment_v1", 40, 1)
    marks_db("placement_assessment_v1", 55, 2)  # a retake replaces the earlier attempt
    marks_db("scheduled-hidden", 99, 3, published=False)
    marks_db("scheduled-released", 70, 4, published=True)
    marks_db("scheduled-weekly-1", 65, 5)
    marks_db("scheduled-practice-1", 100, 6)
    marks_db("restarted-scheduled-x", 100, 7)
    marks_db("other-test", 100, 8, status="disqualified")
    marks_db("unfinished", 100, 9, status="started")
    marks_db("placement_assessment_v1", 1, 10, roll="SYNRI0002")
    assert student_test_marks(ROLL.lower()) == {"marks": [65.0, 70.0, 55.0], "withheld": 1}
    assert student_test_marks(ROLL, limit=1)["marks"] == [65.0]
    assert student_test_marks("") == {"marks": [], "withheld": 0}


# --- route -----------------------------------------------------------------------------------

def test_route_needs_a_student_and_uses_only_their_token(monkeypatch):
    asked = []
    monkeypatch.setattr(readiness, "readiness_for", lambda student, principal: asked.append(student) or _build())
    assert client.get(URL).status_code == 401
    admin = create_test_access_token("admin-1", "admin@hitam.org", "admin")
    assert client.get(URL, headers={"Authorization": f"Bearer {admin}"}).status_code == 403
    token = create_test_access_token(ROLL, role="student")
    response = client.get(URL, params={"roll_number": "SYNRI0002"}, headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json()["data"]["index"] == 0
    assert asked == [ROLL]


def test_route_says_try_again_when_the_database_is_down():
    token = create_test_access_token(ROLL, role="student")
    assert client.get(URL, headers={"Authorization": f"Bearer {token}"}).status_code == 503


@pytest.mark.skipif(os.environ.get("RUN_POSTGRES_INTEGRATION") != "1" or not os.environ.get("TEST_POSTGRES_URL"),
                    reason="Requires native PostgreSQL")
def test_practice_evidence_on_postgres(monkeypatch):
    import psycopg2

    from config import settings
    from db_pool import close_pool
    from migrations.run_migration import apply_migrations

    url = os.environ["TEST_POSTGRES_URL"]
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    monkeypatch.setattr("db_pool.DB_URL", url)
    close_pool()
    student = f"SYNRI{uuid.uuid4().hex[:8].upper()}"
    try:
        with closing(psycopg2.connect(url)) as conn:
            apply_migrations(conn)
            with conn, conn.cursor() as cur:
                cur.execute("INSERT INTO users (id, roll_number) VALUES (%s, %s)", (student, student))
                for problem, level, status, verdict in (("1", "Easy", "solved", "examples_passed"),
                                                        ("2", "Hard", "solved", "accepted"),
                                                        ("3", "Easy", "attempted", "self_reported")):
                    cur.execute("INSERT INTO top100_progress (user_id, problem_id, problem_title, difficulty, status, best_verdict) "
                                "VALUES (%s,%s,'Synthetic',%s,%s,%s)", (student, problem, level, status, verdict))
                # q1 was wrong 40 days ago and right today: only the latest answer counts.
                for question, correct, age in (("q1", False, 40), ("q1", True, 0), ("q2", True, 1), ("q3", False, 1)):
                    cur.execute("INSERT INTO mcq_attempts (user_id, topic_slug, question_id, is_correct, ts) "
                                "VALUES (%s,'hash-tables',%s,%s,NOW() - %s * INTERVAL '1 day')", (student, question, correct, age))
                cur.execute("INSERT INTO topic_views (user_id, topic_slug, started_at) VALUES (%s,'hash-tables',NOW() - INTERVAL '5 days')",
                            (student,))
        evidence = readiness._practice_evidence(student)
        assert evidence["solved"] == {"easy": 1, "hard": 1}
        assert evidence["quizzes"]["hash-tables"]["answered"] == 3
        assert round(evidence["quizzes"]["hash-tables"]["accuracy"]) == 67
        assert evidence["active_days"] == 3
    finally:
        close_pool()
