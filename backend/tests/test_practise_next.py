"""GET /api/practice/next: ownership, ranking, prerequisites and suggestions (synthetic data only)."""
import sqlite3
import uuid
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import db as assessment_db
from modules.practice import practise_next, weakness

OWNER = "SYNPN0001"
OTHER = "SYNPN0002"
CATALOG = {
    "1": {"id": "1", "title": "Synthetic Count Digits", "difficulty": "Easy", "category": "Working with Numbers"},
    "2": {"id": "2", "title": "Synthetic Fib", "difficulty": "Medium", "category": "Recursion"},
    "3": {"id": "3", "title": "Synthetic Factorial", "difficulty": "Easy", "category": "Recursion"},
    "4": {"id": "4", "title": "Synthetic Max", "difficulty": "Easy", "category": "Arrays"},
    "5": {"id": "5", "title": "Synthetic Grid", "difficulty": "Hard", "category": "Matrix"},
}


def _bearer(user: str, role: str = "student") -> dict:
    return {"Authorization": f"Bearer {create_access_token(user, role=role)}"}


def _add_attempt(roll: str, answers: list[tuple[str, str, bool]], test_id: str = "placement_assessment_v1") -> None:
    """answers: (section, topic, is_correct) per question of one submitted attempt."""
    session_id = str(uuid.uuid4())
    with sqlite3.connect(assessment_db.SQLITE_DB_PATH) as conn:
        conn.execute("INSERT INTO test_sessions (session_id, test_id, student_roll_number, status) VALUES (?, ?, ?, 'completed')",
                     (session_id, test_id, roll))
        for n, (section, topic, correct) in enumerate(answers):
            conn.execute(
                "INSERT INTO question_responses (response_id, session_id, section, question_id, topic, is_correct) VALUES (?, ?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), session_id, section, f"q{n}", topic, 1 if correct else 0),
            )


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(tmp_path / "assessment.db"))
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", False)
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    monkeypatch.setattr(weakness, "_DB_PATH", str(tmp_path / "weakness.sqlite3"))
    monkeypatch.setattr("modules.practice.test_cases._load_top100_catalog", lambda: CATALOG)
    with contextmanager(assessment_db.get_db_cursor)() as cur:  # creates the dev-store tables
        cur.execute("SELECT 1")
    return TestClient(app)


# --- ownership -------------------------------------------------------------------------------

def test_requires_sign_in(api):
    assert api.get("/api/practice/next").status_code == 401


def test_student_sees_only_their_own_plan(api):
    _add_attempt(OWNER, [("Coding", "Dynamic Programming", False)])
    _add_attempt(OTHER, [("Coding", "Graphs", False)])
    mine = api.get("/api/practice/next", headers=_bearer(OWNER))
    assert mine.status_code == 200
    body = mine.json()
    assert body["roll_number"] == OWNER
    assert [t["topic"] for t in body["weak_topics"]] == ["Dynamic Programming"]
    # Asking for someone else is refused, in any letter case.
    for roll in (OTHER, OTHER.lower()):
        assert api.get("/api/practice/next", params={"roll_number": roll}, headers=_bearer(OWNER)).status_code == 403
    # Naming yourself is fine.
    assert api.get("/api/practice/next", params={"roll_number": OWNER.lower()}, headers=_bearer(OWNER)).status_code == 200


def test_admin_can_see_any_student_and_must_name_one(api):
    _add_attempt(OTHER, [("Coding", "Graphs", False)])
    admin = _bearer("synthetic-admin", role="admin")
    assert api.get("/api/practice/next", headers=admin).status_code == 422
    response = api.get("/api/practice/next", params={"roll_number": OTHER}, headers=admin)
    assert response.status_code == 200
    assert response.json()["weak_topics"][0]["topic"] == "Graphs"


def test_withheld_scheduled_results_are_hidden_from_students_only(api):
    _add_attempt(OWNER, [("Coding", "Graphs", False)], test_id="scheduled-synthetic")
    assert api.get("/api/practice/next", headers=_bearer(OWNER)).json()["weak_topics"] == []
    admin = api.get("/api/practice/next", params={"roll_number": OWNER}, headers=_bearer("synthetic-admin", role="admin"))
    assert [t["topic"] for t in admin.json()["weak_topics"]] == ["Graphs"]


def test_practice_failures_count_for_the_signed_in_student(api, monkeypatch):
    weakness.record_failure(OWNER, "Hash Table")
    weakness.record_failure(OTHER, "Graphs")
    body = api.get("/api/practice/next", headers=_bearer(OWNER)).json()
    assert [t["topic"] for t in body["weak_topics"]] == ["Hash Table"]
    assert body["weak_topics"][0]["practice_failures"] == 1


def test_genealogy_records_under_the_signed_in_student_not_the_sent_id(api, monkeypatch):
    from services.ai_tutor import client

    async def fake_genealogy(topic, expected, actual):
        return {"core_concept": "Dijkstra", "missing_prereq": "Priority Queue"}

    monkeypatch.setattr(client, "genealogy", fake_genealogy)
    response = api.post("/api/genealogy", headers=_bearer(OWNER),
                        json={"topic": "Graphs", "expected": "a", "actual": "b", "student_id": OTHER})
    assert response.status_code == 200
    assert weakness.get_concept_failures(OWNER) == [("Dijkstra", 1)]
    assert weakness.get_concept_failures(OTHER) == []


# --- ranking and suggestions -----------------------------------------------------------------

def test_weakest_topics_come_first_with_documented_tie_breaks():
    exam = [
        {"topic": "Percentages", "section": "Aptitude", "total": 4, "correct": 3},    # miss rate 0.25
        {"topic": "Dynamic Programming", "section": "Coding", "total": 2, "correct": 0},  # 1.0
        {"topic": "Graphs", "section": "Coding", "total": 4, "correct": 2},            # 0.5
        {"topic": "Sorting", "section": "Coding", "total": 2, "correct": 1},           # 0.5, fewer misses
        {"topic": "Strings", "section": "Coding", "total": 3, "correct": 3},           # not weak
    ]
    failures = [("Graphs", 1), ("Hash Table", 1)]  # Graphs 0.5 + 0.25; Hash Table 0.25 with 1 miss
    ranked = practise_next.rank_weak_topics(exam, failures)
    assert [r["topic"] for r in ranked] == ["Dynamic Programming", "Graphs", "Sorting", "Hash Table", "Percentages"]
    assert ranked[1]["weakness"] == 0.75 and ranked[1]["practice_failures"] == 1
    # Hash Table and Percentages tie at 0.25 with one miss each: alphabetical.


def test_failures_are_capped():
    ranked = practise_next.rank_weak_topics([], [("Graphs", 50), ("Hash Table", 4)])
    assert ranked[0]["weakness"] == ranked[1]["weakness"] == 1.0
    assert ranked[0]["topic"] == "Graphs"  # more failures break the tie


def test_prerequisite_prefers_one_the_student_is_also_weak_on():
    assert practise_next.prerequisite_chain("Dijkstra") == [
        "Graph Representation", "Queue", "Graph BFS", "Priority Queue", "Greedy Strategy",
    ]
    plain = practise_next.prerequisite_to_fix("Dijkstra", set())
    assert plain["name"] == "Graph Representation"
    weak = practise_next.prerequisite_to_fix("Dijkstra", {"priority queue"})
    assert weak["name"] == "Priority Queue" and "also weak" in weak["reason"]
    assert practise_next.prerequisite_to_fix("Percentages", set()) is None


def test_plan_suggests_practice_pages_and_easiest_problems_first():
    exam = [{"topic": "Dynamic Programming", "section": "Coding", "total": 2, "correct": 0},
            {"topic": "Percentages", "section": "Aptitude", "total": 2, "correct": 1}]
    plan = practise_next.build_practise_next(exam, [("Recursion", 2)], CATALOG, limit=3)
    first = plan["weak_topics"][0]
    assert first["topic"] == "Dynamic Programming"
    assert first["practice_path"] == "/topics/dynamic-programming"
    assert first["prerequisite"]["name"] == "Recursion"  # weak on it too
    assert [p["id"] for p in first["problems"]] == ["3", "2"]  # Recursion problems, easy first
    assert first["problems"][0]["path"] == "/top-100-codes?problem=3"
    aptitude = next(t for t in plan["weak_topics"] if t["topic"] == "Percentages")
    assert aptitude["practice_path"] is None and [p["id"] for p in aptitude["problems"]] == ["1"]


def test_no_evidence_means_an_empty_plan():
    assert practise_next.build_practise_next([], [], CATALOG) == {"weak_topics": [], "has_evidence": False}
