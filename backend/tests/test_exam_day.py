"""Guards for running one exam with many students arriving together."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import sqlite3
import time
from random import Random
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
import pytest
from starlette.requests import Request

import code_runner_policy
import db_pool
import session_store
from config import settings
from placement_assessment_system import coding_grader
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
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"]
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
    # One attempt only: starting again returns the finished attempt, not a new paper.
    assert start(student, test_id).json().get("attempt_id") == attempt["attempt_id"]


def test_creation_is_refused_when_coding_is_wanted_but_cannot_run(clients, monkeypatch):
    admin, _, _ = clients
    monkeypatch.setattr(settings, "SCHEDULED_TEST_CODING_QUESTIONS", 1)
    monkeypatch.setattr(code_runner_policy, "current_env", lambda: "production")
    monkeypatch.setattr(code_runner_policy, "validate_runner_configuration", lambda **_: (False, "Disabled."))
    template = admin.get(f"{BANK}/template")
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"]
    refused = admin.post(BANK, json=as_payload(rows))
    assert refused.status_code == 422 and "code execution is not ready" in refused.json()["detail"]
