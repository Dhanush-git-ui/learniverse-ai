"""Teacher dashboard (modules/analytics/teacher.py): admin-only routes and the numbers they show."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import app
from modules.analytics import teacher
from auth_fixtures import create_test_access_token

NOW = datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc)
client = TestClient(app)

ROUTES = [
    "/api/analytics/admin/teacher/filters",
    "/api/analytics/admin/teacher/overview",
    "/api/analytics/admin/teacher/students",
    "/api/analytics/admin/teacher/top100",
    "/api/analytics/admin/teacher/top100/1",
    "/api/analytics/admin/teacher/quizzes",
    "/api/analytics/admin/teacher/student/22E51A0501",
]


@pytest.mark.parametrize("path", ROUTES)
def test_every_route_refuses_anonymous_and_students(path):
    assert client.get(path).status_code == 401
    student = create_test_access_token("22E51A0501", "s@hitam.org", "student")
    assert client.get(path, headers={"Authorization": f"Bearer {student}"}).status_code == 403


def test_admin_gets_503_not_a_crash_without_the_analytics_database():
    admin = create_test_access_token("admin-1", "admin@hitam.org", "admin")
    response = client.get("/api/analytics/admin/teacher/overview", headers={"Authorization": f"Bearer {admin}"})
    assert response.status_code == 503


def test_topic_key_accepts_slugs_titles_and_old_names():
    assert teacher.topic_key("binary-trees") == "binary-trees"
    assert teacher.topic_key("Stack & Queue") == "stack-queue"
    assert teacher.topic_key("Linked List") == "linked-lists"
    assert teacher.topic_key("SQL Queries") == "sql-queries"
    assert teacher.topic_key("top-100-codes") is None
    assert len(teacher.TOPICS) == 18


def _cell(answered=0, correct=0, viewed=0):
    return {"answered": answered, "correct": correct, "viewed_seconds": viewed, "time_taken_s": answered * 30,
            "hints": 0, "last_at": None}


def test_student_row_counts_topics_and_flags_risk():
    base = {"uid": "u1", "roll_number": "22E51A0501", "name": "Asha", "branch": "CSE"}
    stats = {"top100_solved": 2, "top100_attempted": 5, "tests_taken": 1, "avg_test_pct": 31.5,
             "tutor_messages": 4, "study_seconds": 1800, "last_active_at": NOW - timedelta(days=2)}
    topics = {"binary-trees": _cell(10, 3), "hash-tables": _cell(viewed=120)}
    row = teacher.build_student_row(base, stats, topics, {"taken": 2, "average_score": 62.0}, NOW)
    assert row["topics_covered"] == 2
    assert row["quiz_accuracy"] == 30.0
    assert row["study_minutes"] == 30
    assert row["interviews_taken"] == 2
    assert row["risk"]["level"] == "high"
    assert "Average test score 31.5%" in row["risk"]["reasons"]
    assert "Quiz accuracy 30%" in row["risk"]["reasons"]


def test_risk_levels():
    assert teacher.risk_for({"last_active_at": None}, NOW)["reasons"] == ["Never active"]
    idle = teacher.risk_for({"last_active_at": NOW - timedelta(days=9), "topics_covered": 6, "top100_solved": 9}, NOW)
    assert idle["level"] == "watch"
    fine = teacher.risk_for({"last_active_at": NOW, "topics_covered": 6, "top100_solved": 9,
                             "quiz_accuracy": 80.0, "quiz_answered": 40}, NOW)
    assert fine == {"level": "ok", "reasons": []}


def test_topic_summary_and_weakest_topics():
    cells = {
        "a": {"binary-trees": _cell(10, 2), "hash-tables": _cell(10, 9)},
        "b": {"binary-trees": _cell(6, 3), "graph-algorithms": _cell(viewed=60)},
    }
    summary = {t["slug"]: t for t in teacher.build_topic_summary(cells)}
    assert summary["binary-trees"]["answered"] == 16
    assert summary["binary-trees"]["accuracy"] == 31.2
    assert summary["binary-trees"]["students_struggling"] == 1
    assert summary["graph-algorithms"]["students_started"] == 1
    assert summary["graph-algorithms"]["accuracy"] is None
    weakest = teacher.weakest_topics(cells)
    assert [t["slug"] for t in weakest] == ["binary-trees", "hash-tables"]


def test_test_summary_pass_rate_and_spread():
    rows = [
        {"test_id": "t1", "title": "DSA week 1", "percentage": 90, "status": "completed", "end_time": NOW},
        {"test_id": "t1", "title": "DSA week 1", "percentage": 35, "status": "completed", "end_time": NOW,
         "tab_switch_count": 2, "fullscreen_exit_count": 1},
        {"test_id": "t1", "title": "DSA week 1", "percentage": 40, "status": "disqualified", "end_time": NOW},
    ]
    [test] = teacher.build_test_summary(rows)
    assert test["taken"] == 3
    assert test["avg_pct"] == 55.0
    assert test["median_pct"] == 40.0
    assert test["pass_rate"] == 66.7
    assert test["violations"] == 3
    assert test["disqualified"] == 1
    assert [b["students"] for b in test["distribution"]] == [0, 1, 1, 0, 1]


def test_top100_rates_and_hardest():
    catalog = {"1": {"title": "A", "difficulty": "Easy", "category": "Arrays"},
               "2": {"title": "B", "difficulty": "Hard", "category": "Recursion"},
               "3": {"title": "C", "difficulty": "Easy", "category": "Arrays"}}
    rows = [{"problem_id": "1", "attempted_students": 4, "solved_students": 4, "total_attempts": 6},
            {"problem_id": "2", "attempted_students": 5, "solved_students": 1, "total_attempts": 20}]
    data = teacher.build_top100(catalog, rows, cohort_size=10)
    by_id = {p["problem_id"]: p for p in data["problems"]}
    assert by_id["2"]["solve_rate"] == 20.0
    assert by_id["1"]["reach"] == 40.0
    assert data["untouched"] == 1
    assert data["hardest"][0]["problem_id"] == "2"
    assert [g["name"] for g in data["by_difficulty"]] == ["Easy", "Hard"]


def test_student_report_shapes_topics_top100_and_weak_spots():
    summary = {"roll_number": "22E51A0501"}
    cells = {"binary-trees": _cell(5, 1, 300), "hash-tables": _cell(6, 6)}
    catalog = {"1": {"title": "A", "difficulty": "Easy", "category": "Arrays"},
               "2": {"title": "B", "difficulty": "Medium", "category": "Strings"}}
    top100 = [{"problem_id": "1", "status": "solved", "attempts": 2, "best_verdict": "examples_passed", "last_ts": NOW},
              {"problem_id": "2", "status": "attempted", "attempts": 4, "best_verdict": "wrong", "last_ts": NOW}]
    tests = [{"session_id": "s1", "test_id": "t1", "title": "Mock", "status": "completed", "percentage": 72}]
    report = teacher.build_student_report(
        summary, cells, catalog, top100, [], [{"topic_slug": "binary-trees", "mode": "teacher", "messages": 3}],
        [], tests, [{"session_id": "s1", "section_name": "Aptitude", "questions": 10, "attempted": 9,
                     "correct": 7, "marks": 7, "percentage": 70}],
        [{"topic": "Percentages", "questions": 4, "correct": 1}], [])
    topics = {t["slug"]: t for t in report["topics"]}
    assert topics["binary-trees"]["status"] == "weak"
    assert topics["hash-tables"]["status"] == "strong"
    assert topics["oop-concepts"]["status"] == "not_started"
    assert report["top100"]["solved"] == 1 and report["top100"]["attempted"] == 2
    assert report["tests"][0]["passed"] is True
    assert report["tests"][0]["sections"][0]["name"] == "Aptitude"
    assert report["tutor"]["by_topic"] == [{"topic": "Binary Trees", "messages": 3}]
    assert [w["topic"] for w in report["weakest_topics"]] == ["Binary Trees", "Percentages"]
