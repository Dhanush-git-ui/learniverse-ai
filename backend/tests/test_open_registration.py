"""Candidates from another college register through a link and never see marks."""
import csv
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import app
from modules.assessment.open_registration import GUEST_KEY
from test_exam_day import _open_now
from test_scheduled_trainer_tests import (  # noqa: F401 - pytest fixture
    ASSESSMENT, BANK, PROCTOR_TOKEN, as_payload, clients, published, start,
)

FORM = {"name": "Asha  Rao", "email": "Asha@Example.edu", "roll_number": "21 bce-1001",
        "branch": "CSE", "section": "B", "year": "4th Year"}


def _create(admin, **changes):
    template = admin.get(f"{BANK}/template")
    # The first two template rows are its MCQ examples.
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"][:2]
    payload = {**as_payload(rows), "open_registration": True, "academic_year": "", "groups": [], **changes}
    return admin.post(BANK, json=payload), rows


def _join(test_id, **changes):
    visitor = TestClient(app)
    response = visitor.post(f"/api/join/{test_id}", json={**FORM, **changes})
    if response.status_code == 200:
        visitor.headers["Authorization"] = f"Bearer {response.json()['token']}"
    return visitor, response


def test_a_class_is_still_required_without_open_registration(clients):
    admin, _, _ = clients
    refused, _rows = _create(admin, open_registration=False)
    assert refused.status_code == 422


def test_link_registration_from_form_to_admin_only_results(clients):
    admin, enrolled, path = clients
    created, rows = _create(admin)
    assert created.status_code == 201, created.text
    test_id = created.json()["id"]
    assert created.json()["open_registration"] is True and created.json()["assigned_count"] == 0

    assert TestClient(app).get(f"/api/join/{test_id}").json()["status"] == "Upcoming"
    assert _join(test_id)[1].status_code == 409
    _open_now(path, test_id)
    assert _join(test_id, email="not-an-email")[1].status_code == 422
    assert _join(test_id, name="   ")[1].status_code == 422
    assert _join(test_id, name="=HYPERLINK(1)")[1].status_code == 422
    assert _join("scheduled-unknown")[1].status_code == 404

    candidate, joined = _join(test_id)
    assert joined.status_code == 200, joined.text
    student = joined.json()["student"]
    key = student["roll_number"]
    assert GUEST_KEY.fullmatch(key) and student["display_roll"] == "21BCE-1001"
    assert [item["test_id"] for item in published(candidate)] == [test_id]
    assert published(enrolled) == []

    # Nothing outside the assessment accepts this sign-in.
    for url in (f"{ASSESSMENT}/student-lookup?roll_number={key}", f"{ASSESSMENT}/catalog",
                f"{ASSESSMENT}/admin/export", "/api/analytics/admin/students"):
        assert candidate.get(url).status_code == 403, url
    refreshed = candidate.post("/api/auth/refresh", headers={"X-CSRF-Token": joined.json()["csrf_token"]})
    assert refreshed.status_code == 200, refreshed.text
    candidate.headers["Authorization"] = f"Bearer {refreshed.json()['token']}"
    assert candidate.get(f"{ASSESSMENT}/catalog").status_code == 403

    # Neither the placement paper nor any other test opens with a link sign-in.
    placement = candidate.post(f"{ASSESSMENT}/start", json={"roll_number": key, "proctor_token": PROCTOR_TOKEN})
    assert placement.status_code == 404, placement.text
    attempt = start(candidate, test_id, key).json()
    assert attempt["student_name"] == "Asha Rao"
    # Someone else cannot take over a started roll number with another email.
    assert _join(test_id, email="other@example.edu")[1].status_code == 409
    assert _join(test_id)[1].json()["student"]["roll_number"] == key

    correct = {row["question"]: row["options"]["ABCD".index(row["correct_option"])] for row in rows}
    answers = {q["id"]: "ABCD"[q["options"].index(correct[q["question"]])] for q in attempt["questions"]}
    submitted = candidate.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt["attempt_id"], "answers": answers, "proctor_token": PROCTOR_TOKEN,
    })
    assert submitted.status_code == 200, submitted.text
    for result in (submitted.json(), start(candidate, test_id, key).json()["result"]):
        assert result["score"] == {"attempted": 2, "question_count": 2} and result["report"] == []
    assert candidate.get(f"{ASSESSMENT}/analytics/{attempt['attempt_id']}").status_code == 403
    assert _join(test_id)[1].status_code == 409

    monitor = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    assert monitor["test"]["open_registration"] is True
    assert monitor["completed"][0]["roll_number"] == "21BCE-1001"
    export = admin.get(f"{ASSESSMENT}/admin/export", params={"test_id": test_id})
    [row] = csv.DictReader(export.text.lstrip("﻿").splitlines())
    assert [row[c] for c in ("Roll Number", "Student Name", "Email", "Department", "Section", "Year", "Result")] == [
        "21BCE-1001", "Asha Rao", "asha@example.edu", "CSE", "B", "4th Year", "Submitted"]
    assert float(row["Total Marks"]) == float(row["Max Marks"]) == 5


def test_a_typed_roll_number_does_not_reach_an_enrolled_account(clients):
    admin, enrolled, path = clients
    created, _rows = _create(admin)
    test_id = created.json()["id"]
    _open_now(path, test_id)
    candidate, joined = _join(test_id, roll_number="SCHED0001")
    key = joined.json()["student"]["roll_number"]
    assert key != "SCHED0001"
    assert start(candidate, test_id, "SCHED0001").status_code == 403
    assert start(candidate, test_id, key).status_code == 200
    assert start(enrolled, test_id).status_code == 404


def test_a_link_only_works_for_open_registration_tests(clients):
    admin, _, path = clients
    template = admin.get(f"{BANK}/template")
    # The first two template rows are its MCQ examples.
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"][:2]
    test_id = admin.post(BANK, json=as_payload(rows)).json()["id"]
    _open_now(path, test_id)
    assert TestClient(app).get(f"/api/join/{test_id}").status_code == 404
    assert _join(test_id)[1].status_code == 404


def test_same_registration_cannot_start_again_with_a_different_roll(clients):
    admin, _, path = clients
    created, _ = _create(admin)
    test_id = created.json()["id"]
    _open_now(path, test_id)
    candidate, joined = _join(test_id)
    key = joined.json()["student"]["roll_number"]
    attempt = start(candidate, test_id, key).json()
    finished = candidate.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt["attempt_id"], "answers": {}, "proctor_token": PROCTOR_TOKEN,
    })
    assert finished.status_code == 200, finished.text
    assert _join(test_id, roll_number="21BCE-1002", email=" ASHA@example.edu ")[1].status_code == 409
    assert _join(test_id, email="other@example.edu")[1].status_code == 409
    assert start(candidate, test_id, key).json()["attempt_id"] == attempt["attempt_id"]

    other_key = "GU" + uuid4().hex.upper()
    with sqlite3.connect(path) as db:
        # Emulate a registration alias created before the email check existed.
        db.execute("""
            INSERT INTO test_registrations
                (test_id, roll_number, record_key, principal_id, full_name, email, department, section, academic_year)
            VALUES (?, '21BCE-1002', ?, ?, 'Asha Rao', 'ASHA@example.edu', 'CSE', 'B', '4th Year')
        """, (test_id, other_key, str(uuid4())))
    other, alias = _join(test_id, roll_number="21BCE-1002")
    assert alias.status_code == 200, alias.text
    assert start(other, test_id, other_key).status_code == 409
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT COUNT(*) FROM test_sessions WHERE test_id=?", (test_id,)).fetchone() == (1,)


def test_admin_can_grant_one_retake_to_a_link_registered_candidate(clients):
    admin, _, path = clients
    created, _ = _create(admin)
    test_id = created.json()["id"]
    _open_now(path, test_id)
    candidate, joined = _join(test_id)
    key = joined.json()["student"]["roll_number"]
    first = start(candidate, test_id, key).json()
    assert candidate.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": first["attempt_id"], "answers": {}, "proctor_token": PROCTOR_TOKEN,
    }).status_code == 200
    assert _join(test_id)[1].status_code == 409

    grant = admin.post(f"{ASSESSMENT}/admin/tests/{test_id}/retake-grants", json={
        "roll_number": "21BCE-1001", "reason": "Approved after an interruption",
    })
    assert grant.status_code == 200, grant.text
    candidate, joined_again = _join(test_id)
    assert joined_again.status_code == 200, joined_again.text
    assert published(candidate)[0]["submitted"] is False
    second = start(candidate, test_id, key).json()
    assert second["has_active_session"] and second["attempt_id"] != first["attempt_id"]
    assert start(candidate, test_id, key).json()["attempt_id"] == second["attempt_id"]
    assert candidate.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": second["attempt_id"], "answers": {}, "proctor_token": PROCTOR_TOKEN,
    }).status_code == 200
    assert start(candidate, test_id, key).json()["attempt_id"] == second["attempt_id"]
    assert _join(test_id)[1].status_code == 409

    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET total_marks=5 WHERE session_id=?", (first["attempt_id"],))
    export = admin.get(f"{ASSESSMENT}/admin/export", params={"test_id": test_id})
    assert export.status_code == 200, export.text
    [row] = csv.DictReader(export.text.lstrip("\ufeff").splitlines())
    assert row["Roll Number"] == "21BCE-1001"
    assert float(row["Total Marks"]) == 5
