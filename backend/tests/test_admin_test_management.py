"""Edit, re-conduct and share scheduled tests between admins."""
from datetime import datetime, timedelta, timezone
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import question_bank_admin
from modules.assessment.scheduled_tests import KOLKATA
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db


BANK = "/api/admin/question-bank"
ASSESSMENT = "/api/assessment"
PROCTOR_TOKEN = str(uuid4())
COHORTS = [
    ("MGMT00001", "3rd Year", "CSE", "A"),
    ("MGMT00002", "3rd Year", "CSE", "B"),
    ("MGMT00003", "3rd Year", "ECE", "A"),
]


def client(user_id, role="student"):
    return TestClient(app, headers={"Authorization": f"Bearer {create_access_token(user_id, role=role)}"})


@pytest.fixture
def env(tmp_path, monkeypatch):
    path = tmp_path / "assessment.db"
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(path))
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", True)
    monkeypatch.setattr(question_bank_admin, "_schema_ready", False)
    monkeypatch.setattr(assessment_candidates, "_get_roster", lambda: [])
    assessment_db._init_sqlite_db()
    with sqlite3.connect(path) as db:
        db.executemany("INSERT INTO student_cohort_memberships VALUES (?, ?, ?, ?)", COHORTS)
    return client("admin-one", "admin"), client("admin-two", "admin"), path


def tomorrow():
    return (datetime.now(KOLKATA).date() + timedelta(days=1)).isoformat()


def mcq_rows(admin):
    template = admin.get(f"{BANK}/custom-tests/template").content
    rows = admin.post(f"{BANK}/custom-tests/preview?filename=q.xlsx", content=template).json()["rows"]
    return [row for row in rows if row["type"] == "MCQ"]


def upload(admin, rows, **extra):
    payload = {
        "request_id": str(uuid4()), "title": "Shared test", "description": "First run",
        "academic_year": "3rd Year", "groups": [{"department": "CSE", "section": "A"}],
        "scheduled_date": tomorrow(), "start_time": "10:00", "end_time": "11:00",
        "duration_minutes": 15, "marks_per_question": "2", "questions": rows, **extra,
    }
    response = admin.post(f"{BANK}/custom-tests", json=payload)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def listed(admin, test_id):
    items = admin.get(f"{BANK}/tests").json()["items"]
    return next((item for item in items if item["id"] == test_id), None)


def make_live(path, test_id):
    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=2)).isoformat(), (now + timedelta(minutes=30)).isoformat(), test_id))


def start(student, test_id, roll):
    return student.post(f"{ASSESSMENT}/start", json={
        "trainer_test_id": test_id, "roll_number": roll, "attempt_id": str(uuid4()), "proctor_token": PROCTOR_TOKEN,
    })


def test_every_admin_sees_and_manages_every_test(env):
    one, two, _ = env
    test_id = upload(one, mcq_rows(one))
    seen = listed(two, test_id)
    assert seen and seen["createdByMe"] is False and listed(one, test_id)["createdByMe"] is True
    assert seen["attemptCount"] == 0 and seen["description"] == "First run"
    # A draft saved by one admin can be edited and deleted by another.
    draft = {"id": "draft-shared", "title": "Draft by one", "status": "Draft", "sections": []}
    assert one.put(f"{BANK}/tests/draft-shared", json=draft).status_code == 200
    assert two.put(f"{BANK}/tests/draft-shared", json={**draft, "title": "Renamed by two"}).status_code == 200
    assert listed(one, "draft-shared")["title"] == "Renamed by two"
    assert listed(one, "draft-shared")["createdByMe"] is True
    assert two.delete(f"{BANK}/tests/draft-shared").status_code == 200
    assert two.patch(f"{BANK}/tests/{test_id}/archive").status_code == 200
    # Students can't use any of it.
    student = client("MGMT00001")
    assert student.get(f"{BANK}/tests").status_code == 403
    assert student.get(f"{BANK}/tests/{test_id}/questions").status_code == 403


def test_edit_details_and_questions_before_anyone_starts(env):
    one, two, path = env
    test_id = upload(one, mcq_rows(one))
    edit = {"title": "Renamed", "description": "New rules", "scheduled_date": tomorrow(),
            "start_time": "09:00", "end_time": "12:00", "shuffle_questions": True, "shuffle_options": False,
            "audience": {"mode": "replace", "academic_year": "3rd Year",
                         "groups": [{"department": "CSE", "section": "B"}], "roll_numbers": ["MGMT00003"]}}
    response = two.patch(f"{BANK}/tests/{test_id}/schedule", json=edit)
    assert response.status_code == 200, response.text
    assert response.json()["assigned_count"] == 2
    item = listed(one, test_id)
    assert item["title"] == "Renamed" and item["description"] == "New rules" and item["shuffleQuestions"] is True
    assert item["startTime"].endswith("09:00 AM IST")
    with sqlite3.connect(path) as db:
        rolls = {row[0] for row in db.execute("SELECT roll_number FROM trainer_test_assignments WHERE test_id=?",
                                              (test_id,))}
    assert rolls == {"MGMT00002", "MGMT00003"}

    view = two.get(f"{BANK}/tests/{test_id}/questions").json()
    assert view["attempts"] == 0 and len(view["questions"]) == 2
    first, second = view["questions"]
    changed = {"id": first["id"], "question": "Changed text?", "options": ["w", "x", "y", "z"],
               "correct_option": "C", "marks": "3"}
    added = {"section": first["section"], "question": "Brand new?", "options": ["p", "q"], "correct_option": "B",
             "marks": "1.5"}
    response = two.put(f"{BANK}/tests/{test_id}/questions", json={"questions": [changed, added]})
    assert response.status_code == 200, response.text
    assert response.json() == {"id": test_id, "question_count": 2, "total_score": 4.5}
    view = one.get(f"{BANK}/tests/{test_id}/questions").json()
    assert [q["question"] for q in view["questions"]] == ["Changed text?", "Brand new?"]
    assert view["questions"][0]["correct_option"] == "C"
    assert second["id"] not in {q["id"] for q in view["questions"]}
    assert listed(one, test_id)["totalScore"] == 4.5
    bad = {**changed, "correct_option": "E"}
    assert two.put(f"{BANK}/tests/{test_id}/questions", json={"questions": [bad]}).status_code == 422


def test_started_test_keeps_attempts_safe(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))
    make_live(path, test_id)
    student = client("MGMT00001")
    attempt = start(student, test_id, "MGMT00001")
    assert attempt.status_code == 200, attempt.text
    dealt = attempt.json()["questions"]

    view = one.get(f"{BANK}/tests/{test_id}/questions").json()
    assert view["attempts"] == 1
    edit = [{"id": q["id"], "question": "Changed", "options": q["options"], "correct_option": "A", "marks": "2"}
            for q in view["questions"]]
    assert one.put(f"{BANK}/tests/{test_id}/questions", json={"questions": edit}).status_code == 409

    with sqlite3.connect(path) as db:
        starts_at, ends_at = db.execute("SELECT starts_at, ends_at FROM trainer_test_schedules WHERE test_id=?",
                                        (test_id,)).fetchone()
    opens = datetime.fromisoformat(starts_at).astimezone(KOLKATA)
    closes = datetime.fromisoformat(ends_at).astimezone(KOLKATA)
    later = (closes + timedelta(minutes=30))
    base = {"title": "Extended", "description": "", "scheduled_date": opens.date().isoformat(),
            "start_time": opens.strftime("%H:%M:%S.%f"), "end_time": later.strftime("%H:%M:%S.%f"),
            "shuffle_questions": False, "shuffle_options": False}
    if later.date() != opens.date():
        pytest.skip("The window crosses midnight in Asia/Kolkata.")
    # Moving the opening time, shortening, or replacing students is refused; extending and adding is fine.
    moved = (opens - timedelta(minutes=5)).strftime("%H:%M:%S.%f")
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json={**base, "start_time": moved}).status_code == 409
    shorter = (closes - timedelta(minutes=10)).strftime("%H:%M:%S.%f")
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json={**base, "end_time": shorter}).status_code == 409
    replace = {"mode": "replace", "roll_numbers": ["MGMT00002"]}
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json={**base, "audience": replace}).status_code == 409
    add = {"mode": "add", "roll_numbers": ["MGMT00002"]}
    response = one.patch(f"{BANK}/tests/{test_id}/schedule", json={**base, "audience": add})
    assert response.status_code == 200, response.text
    assert response.json()["assigned_count"] == 2
    # The student's attempt still has the questions it was dealt.
    assert start(student, test_id, "MGMT00001").json()["questions"] == dealt


def test_reconduct_copies_questions_into_a_new_window(env):
    one, two, path = env
    test_id = upload(one, mcq_rows(one))
    make_live(path, test_id)
    assert start(client("MGMT00001"), test_id, "MGMT00001").status_code == 200
    request_id = str(uuid4())
    payload = {"request_id": request_id, "title": "Shared test (re-run)", "description": "Second run",
               "scheduled_date": tomorrow(), "start_time": "14:00", "end_time": "15:00", "same_students": True}
    response = two.post(f"{BANK}/tests/{test_id}/reconduct", json=payload)
    assert response.status_code == 201, response.text
    rerun = response.json()
    assert rerun["id"] == f"scheduled-{request_id}" and rerun["assigned_count"] == 1
    assert two.post(f"{BANK}/tests/{test_id}/reconduct", json=payload).json() == rerun
    item = listed(one, rerun["id"])
    assert item["attemptCount"] == 0 and item["reconductOf"] == test_id and item["createdByMe"] is False
    original = one.get(f"{BANK}/tests/{test_id}/questions").json()["questions"]
    copied = one.get(f"{BANK}/tests/{rerun['id']}/questions").json()["questions"]
    assert [q["question"] for q in copied] == [q["question"] for q in original]
    assert all(q["id"].startswith(rerun["id"]) for q in copied)
    # The re-run is a separate test: its questions can still change.
    edit = [{"id": q["id"], "question": q["question"], "options": q["options"], "correct_option": "A",
             "marks": "1"} for q in copied]
    assert one.put(f"{BANK}/tests/{rerun['id']}/questions", json={"questions": edit}).status_code == 200

    other = {**payload, "request_id": str(uuid4()), "same_students": False, "academic_year": "3rd Year",
             "groups": [{"department": "ECE", "section": "A"}]}
    response = one.post(f"{BANK}/tests/{test_id}/reconduct", json=other)
    assert response.status_code == 201 and response.json()["assigned_count"] == 1
    link = {**payload, "request_id": str(uuid4()), "same_students": False, "open_registration": True}
    assert one.post(f"{BANK}/tests/{test_id}/reconduct", json=link).json()["open_registration"] is True
    past = {**payload, "request_id": str(uuid4()), "scheduled_date": "2020-01-01"}
    assert one.post(f"{BANK}/tests/{test_id}/reconduct", json=past).status_code == 422


def test_restart_gives_chosen_students_a_fresh_attempt(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one), groups=[{"department": "CSE", "section": "A"},
                                                 {"department": "CSE", "section": "B"}])
    make_live(path, test_id)
    first, second = client("MGMT00001"), client("MGMT00002")
    old = start(first, test_id, "MGMT00001").json()["attempt_id"]
    assert start(second, test_id, "MGMT00002").status_code == 200
    assert listed(one, test_id)["attemptCount"] == 2

    assert one.post(f"{BANK}/tests/{test_id}/restart", json={}).status_code == 422
    nobody = one.post(f"{BANK}/tests/{test_id}/restart", json={"roll_numbers": ["MGMT00003"]})
    assert nobody.status_code == 409
    response = one.post(f"{BANK}/tests/{test_id}/restart", json={"roll_numbers": ["mgmt00001"]})
    assert response.status_code == 200, response.text
    assert response.json()["restarted"] == 1 and response.json()["in_progress_closed"] == 1
    assert listed(one, test_id)["attemptCount"] == 1
    # The old attempt is kept aside; the student's open page is told to reopen the link.
    with sqlite3.connect(path) as db:
        moved, status = db.execute("SELECT test_id, status FROM test_sessions WHERE session_id=?", (old,)).fetchone()
    assert moved.startswith("restarted-") and moved.endswith(test_id) and status == "disqualified"
    # The browser still remembers the old attempt id; starting with it gives a fresh attempt.
    remembered = {"trainer_test_id": test_id, "roll_number": "MGMT00001", "attempt_id": old,
                  "proctor_token": PROCTOR_TOKEN}
    fresh = first.post(f"{ASSESSMENT}/start", json=remembered)
    assert fresh.status_code == 200, fresh.text
    assert fresh.json()["attempt_id"] != old and not fresh.json().get("result")
    again = first.post(f"{ASSESSMENT}/start", json=remembered)
    assert again.json()["attempt_id"] == fresh.json()["attempt_id"]
    # Another student can't use someone else's restarted attempt id.
    assert second.post(f"{ASSESSMENT}/start", json={**remembered, "roll_number": "MGMT00002"}).status_code in (403, 404, 409)

    everyone = one.post(f"{BANK}/tests/{test_id}/restart", json={"everyone": True})
    assert everyone.json()["restarted"] == 2
    assert listed(one, test_id)["attemptCount"] == 0
    # With nobody started, every detail can change again.
    view = one.get(f"{BANK}/tests/{test_id}/questions").json()
    assert view["attempts"] == 0
