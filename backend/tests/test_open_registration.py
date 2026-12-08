"""Candidates from another college register through a link and never see marks."""
import csv
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import app
from placement_assessment_system.open_registration import GUEST_KEY
from test_exam_day import _open_now
from test_scheduled_trainer_tests import (  # noqa: F401 - pytest fixture
    ASSESSMENT, BANK, PROCTOR_TOKEN, as_payload, clients, published, start,
)

FORM = {"name": "Asha  Rao", "email": "Asha@Example.edu", "roll_number": "21 bce-1001",
        "branch": "CSE", "section": "B", "year": "4th Year"}


def _create(admin, **changes):
    template = admin.get(f"{BANK}/template")
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"]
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
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"]
    test_id = admin.post(BANK, json=as_payload(rows)).json()["id"]
    _open_now(path, test_id)
    assert TestClient(app).get(f"/api/join/{test_id}").status_code == 404
    assert _join(test_id)[1].status_code == 404
