"""LV2-007: a finished test cannot be started again without an audited admin grant."""
import csv
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient

from app import app
from auth_fixtures import create_test_access_token
from test_assessment_recovery import ROLL, assessment, post  # noqa: F401  (fixture)


def _start_new(client):
    response = post(client, "start", roll_number=ROLL, attempt_id=str(uuid4()))
    assert response.status_code == 200, response.text
    return response.json()


def _finish(client):
    attempt = _start_new(client)
    assert attempt.get("has_active_session") is not False, attempt
    submitted = post(client, "submit", attempt_id=attempt["attempt_id"], draft_revision=0, answers={})
    assert submitted.status_code == 200, submitted.text
    return attempt["attempt_id"]


def _admin():
    return TestClient(app, headers={"Authorization": f"Bearer {create_test_access_token('ADMIN-1', role='admin')}"})


def test_finished_attempt_returns_saved_result_instead_of_a_new_paper(assessment):
    client, path = assessment
    first = _finish(client)
    again = _start_new(client)
    assert again["has_active_session"] is False
    assert again["attempt_id"] == first and "result" in again
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM test_sessions").fetchone() == (1,)


def test_admin_grant_allows_exactly_one_more_attempt(assessment):
    client, path = assessment
    _finish(client)
    admin = _admin()
    from modules.assessment.api import PLACEMENT_TEST_ID
    route = f"/api/assessment/admin/tests/{PLACEMENT_TEST_ID}/retake-grants"
    assert client.post(route, json={"roll_number": ROLL, "reason": "Power cut in lab"}).status_code == 403
    granted = admin.post(route, json={"roll_number": ROLL, "reason": "Power cut in lab"})
    assert granted.status_code == 200, granted.text
    assert admin.post(route, json={"roll_number": ROLL, "reason": "Power cut in lab"}).status_code == 409

    retake = _start_new(client)
    assert retake.get("has_active_session") is True
    post(client, "submit", attempt_id=retake["attempt_id"], draft_revision=0, answers={})
    assert _start_new(client)["has_active_session"] is False
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM test_sessions").fetchone() == (2,)
        used = conn.execute("SELECT used_by_session_id, granted_by, reason FROM assessment_retake_grants").fetchall()
        assert used == [(retake["attempt_id"], "ADMIN-1", "Power cut in lab")]


def test_admin_csv_keeps_the_best_valid_result_for_each_test(assessment):
    client, path = assessment
    first = _finish(client)
    with sqlite3.connect(path) as db:
        legacy = str(uuid4())
        db.execute("UPDATE test_sessions SET total_marks=7, percentage=70 WHERE session_id=?", (first,))
        db.executemany("""
            INSERT INTO test_sessions (session_id, test_id, student_roll_number, status, total_marks)
            VALUES (?, ?, ?, ?, ?)
        """, [
            (legacy, "placement_assessment_v1", ROLL.lower(), "completed", 2),
            (str(uuid4()), "placement_assessment_v1", ROLL, "disqualified", 10),
            (str(uuid4()), "second-test", ROLL, "completed", 3),
        ])

    export = _admin().get("/api/assessment/admin/export")
    assert export.status_code == 200, export.text
    assert sorted(float(row["Total Marks"]) for row in csv.DictReader(export.text.splitlines())) == [3, 7]
