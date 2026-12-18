"""Guards for running one exam with many students arriving together."""
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import datetime, timedelta, timezone
import sqlite3
import time
from random import Random
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
import pytest
from starlette.requests import Request

from services.code_runner import policy as code_runner_policy
import db_pool
from modules.identity import sessions as session_store
from config import settings
from modules.assessment import coding_grader, scheduled_tests
from rate_limiter import get_auth_rate_limit_key
from test_scheduled_trainer_tests import (  # noqa: F401 - pytest fixture
    ASSESSMENT, BANK, PROCTOR_TOKEN, as_payload, clients, published, start,
)


def _fake_connect(*_args, **_kwargs):
    connection = MagicMock(closed=0)
    connection.info.transaction_status = 0
    return connection


def test_more_callers_than_connections_all_get_served():
    with patch("psycopg2.connect", side_effect=_fake_connect), \
         patch.object(settings, "DB_POOL_ACQUIRE_TIMEOUT", 5):
        pool = db_pool.ThreadedConnectionPool(1, 3, dsn="synthetic")

        def work(_):
            connection = pool.getconn()
            time.sleep(0.01)
            pool.putconn(connection)
            return True

        with ThreadPoolExecutor(max_workers=60) as workers:
            assert all(workers.map(work, range(300)))


def test_a_full_pool_still_gives_up_after_the_timeout_and_recovers():
    with patch("psycopg2.connect", side_effect=_fake_connect), \
         patch.object(settings, "DB_POOL_ACQUIRE_TIMEOUT", 0.05):
        pool = db_pool.ThreadedConnectionPool(1, 1, dsn="synthetic")
        held = pool.getconn()
        with pytest.raises(db_pool.PoolError):
            pool.getconn()
        pool.putconn(held)
        pool.putconn(pool.getconn())


@pytest.mark.parametrize("check", [
    lambda: session_store.is_session_active("sid", "jti"),
    lambda: session_store.is_jti_revoked("jti"),
])
def test_database_trouble_is_not_reported_as_signed_out(check):
    with patch.object(session_store, "_transaction", side_effect=HTTPException(503, "busy")):
        with pytest.raises(HTTPException) as raised:
            check()
    assert raised.value.status_code == 503


@pytest.mark.parametrize("path", ["/api/auth/admin-login", "/api/auth/google-login", "/api/auth/hitam-login"])
def test_a_made_up_cookie_does_not_open_a_new_login_bucket(path):
    request = Request({
        "type": "http", "method": "POST", "path": path, "client": ("198.51.100.4", 1),
        "headers": [(b"cookie", b"learniverse_refresh=random.value")],
    })
    assert get_auth_rate_limit_key(request) == "auth-ip:198.51.100.4"


def test_one_constant_answer_cannot_pass_two_hidden_cases():
    generators = (coding_grader._rise_cases, coding_grader._handoff_cases, coding_grader._overlap_cases)
    for seed in range(15):
        for generator in generators:
            cases = coding_grader._distinct_cases(generator, Random(seed))
            assert len({case["expected"] for case in cases}) == len(cases)


def _open_now(path, test_id):
    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(minutes=10)).isoformat(), test_id))


def test_uploaded_test_with_a_coding_question_is_graded_and_totalled(clients, monkeypatch):
    admin, student, path = clients
    monkeypatch.setattr(settings, "SCHEDULED_TEST_CODING_QUESTIONS", 1)
    monkeypatch.setattr(coding_grader, "grade_code", lambda *_args: (5, 5))
    template = admin.get(f"{BANK}/template")
    # The first two template rows are its MCQ examples.
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"][:2]
    created = admin.post(BANK, json=as_payload(rows))
    assert created.status_code == 201, created.text
    test_id = created.json()["id"]
    assert created.json()["question_count"] == 3
    assert published(student)[0]["total_score"] == 15
    _open_now(path, test_id)

    attempt = start(student, test_id).json()
    questions = attempt["questions"]
    assert [q["category"] for q in questions] == ["Aptitude", "Aptitude", "Coding"]
    coding = questions[-1]
    assert coding["server_graded"] is True and coding["examples"]
    assert "test_cases" not in coding
    assert start(student, test_id).json()["questions"] == questions

    graded = student.post(f"{ASSESSMENT}/grade-code", json={
        "attempt_id": attempt["attempt_id"], "question_id": coding["id"], "code": "print(1)",
        "language": "python", "proctor_token": PROCTOR_TOKEN,
    })
    assert graded.status_code == 200, graded.text
    correct = {row["question"]: row["options"]["ABCD".index(row["correct_option"])] for row in rows}
    answers = {q["id"]: "ABCD"[q["options"].index(correct[q["question"]])] for q in questions[:2]}
    submitted = student.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt["attempt_id"], "answers": answers, "proctor_token": PROCTOR_TOKEN,
    })
    assert submitted.status_code == 200, submitted.text
    score = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()["completed"][0]
    assert (score["total_marks"], score["max_marks"], score["percentage"]) == (15, 15, 100)
    # The results file can be limited to one test, and needs the admin's sign-in.
    one_test = admin.get(f"{ASSESSMENT}/admin/export", params={"test_id": test_id})
    assert one_test.status_code == 200, one_test.text
    row, *others = csv.DictReader(one_test.text.lstrip("\ufeff").splitlines())
    assert others and {other["Result"] for other in others} == {"Absent"}
    assert (row["Rank"], row["Result"], row["Section"] != "") == ("1", "Submitted", True)
    assert [float(row[c]) for c in ("MCQ Marks", "Coding Marks", "Total Marks", "Max Marks")] == [5, 10, 15, 15]
    assert row["Submitted (IST)"]
    missing = admin.get(f"{ASSESSMENT}/admin/export", params={"test_id": "scheduled-none"})
    assert missing.status_code == 404
    assert (score["mcq_marks"], score["coding_marks"]) == (5, 10)
    assert student.get(f"{ASSESSMENT}/admin/export").status_code in (401, 403)
    # One attempt only: starting again returns the finished attempt, not a new paper.
    assert start(student, test_id).json().get("attempt_id") == attempt["attempt_id"]


def test_result_sheet_ranks_ties_and_lists_everyone():
    def student(roll, status, total=None):
        entry = {"roll_number": roll, "full_name": roll, "branch": "CSE", "section": "A", "status": status}
        return entry if total is None else {**entry, "total_marks": total}

    monitor = {
        "completed": [student("R3", "COMPLETED", 5), student("R1", "AUTO_SUBMITTED", 9),
                      student("R2", "COMPLETED", 9), student("R4", "DISQUALIFIED", 20)],
        "in_progress": [student("R5", "IN_PROGRESS")],
        "not_started": [student("R0", "NOT_STARTED")],
    }
    header, *rows = scheduled_tests.result_sheet(monitor, {"R0": "=cmd"})
    assert header[0] == "Rank"
    assert [(row[0], row[1], row[7]) for row in rows] == [
        (1, "R1", "Auto-submitted"), (1, "R2", "Submitted"), (3, "R3", "Submitted"),
        ("", "R0", "Absent"), ("", "R4", "Disqualified"), ("", "R5", "In progress"),
    ]
    assert rows[3][2] == "'=cmd"


def test_result_sheet_lists_each_violation_with_its_reason_and_time():
    from modules.assessment import rules

    log = rules.violation_log([
        {"type": "no_camera", "details": "Took the test without a camera.", "timestamp": "2026-12-18T05:00:00+00:00"},
        {"type": "fullscreen_exit", "details": "Left fullscreen.", "timestamp": "2026-12-18T05:12:05+00:00"},
        {"type": "viewport_shrunk", "details": "Panel open.", "timestamp": "2026-12-18T05:14:31+00:00"},
        {"type": "new_signal", "timestamp": "2026-12-18T05:15:00+00:00"},
        {"type": "copy_paste_attempt", "timestamp": "2026-12-18T05:16:00+00:00", "counted": False},
    ])
    assert [v["label"] for v in log] == ["Exited fullscreen",
                                         "Exam view shrank (side panel such as Gemini/Copilot)", "New signal",
                                         "Tried to copy or paste"]
    assert log[0]["details"] == "Left fullscreen."
    student = {"roll_number": "R1", "full_name": "R1", "branch": "CSE", "section": "A", "status": "COMPLETED",
               "total_marks": 9, "violations": 3, "violation_log": log}
    header, row = scheduled_tests.result_sheet({"completed": [student], "in_progress": [], "not_started": []}, {})
    assert row[header.index("Violation Reasons (IST)")] == (
        "10:42:05 Exited fullscreen; 10:44:31 Exam view shrank (side panel such as Gemini/Copilot); 10:45:00 New signal; "
        "10:46:00 Tried to copy or paste (not counted)")


def test_creation_is_refused_when_coding_is_wanted_but_cannot_run(clients, monkeypatch):
    admin, _, _ = clients
    monkeypatch.setattr(settings, "SCHEDULED_TEST_CODING_QUESTIONS", 1)
    monkeypatch.setattr(code_runner_policy, "current_env", lambda: "production")
    monkeypatch.setattr(code_runner_policy, "validate_runner_configuration", lambda **_: (False, "Disabled."))
    template = admin.get(f"{BANK}/template")
    # The first two template rows are its MCQ examples.
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"][:2]
    refused = admin.post(BANK, json=as_payload(rows))
    assert refused.status_code == 422 and "code execution is not ready" in refused.json()["detail"]
