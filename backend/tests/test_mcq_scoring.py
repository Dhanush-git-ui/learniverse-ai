"""LV2-010: multiple-choice marks must be checked against known answer keys."""
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import api, coding_grader
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import questions as assessment_questions
from modules.assessment import results as assessment_results

ROLL = "SCORING001"
PROCTOR_TOKEN = str(uuid4())
BANK = [
    {
        "id": f"score-q{n}",
        "category": "Aptitude",
        "question_type": "mcq",
        "difficulty": "Easy",
        "question": f"Synthetic question {n}?",
        "options": [f"right-{n}", f"wrong-{n}-a", f"wrong-{n}-b", f"wrong-{n}-c"],
        "correct_option": "A",
        "marks": 1,
        "negative_marks": 0.25,
        "penalty": 0.25,
    }
    for n in range(1, 5)
]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(tmp_path / "scoring.db"))
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", False)
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    monkeypatch.setattr(assessment_candidates, "_get_roster", lambda: [])
    monkeypatch.setattr(assessment_questions, "_get_all_questions_cached", lambda _: [dict(q) for q in BANK])
    monkeypatch.setattr(coding_grader, "sample_assessment_coding_questions", lambda: [])
    monkeypatch.setattr(assessment_results, "_save_submission_file_backup", lambda _: None)
    monkeypatch.setattr("modules.college_sync.cdc.save_to_bulk_test_table", lambda *args, **kwargs: True)
    monkeypatch.setattr("modules.college_sync.cdc.dispatch_to_cdc_hitam_sync", lambda _: None)
    return TestClient(app, headers={"Authorization": f"Bearer {create_access_token(ROLL)}"})


def _post(client, route, **payload):
    return client.post(f"/api/assessment/{route}", json={"proctor_token": PROCTOR_TOKEN, **payload})


def _start_and_answer(client, choose):
    """Start an attempt, answer each served question with choose(question, right_text) and submit."""
    started = _post(client, "start", roll_number=ROLL, attempt_id=str(uuid4()))
    assert started.status_code == 200, started.text
    attempt = started.json()
    answers = {}
    for served in attempt["questions"]:
        right = next(q for q in BANK if q["id"] == served["id"])["options"][0]
        letter = choose(served, right)
        if letter is not None:
            answers[served["id"]] = letter
    submitted = _post(client, "submit", attempt_id=attempt["attempt_id"], draft_revision=0, answers=answers)
    assert submitted.status_code == 200, submitted.text
    return attempt, submitted.json()


def _letter(served, text):
    return chr(ord("A") + served["options"].index(text))


def test_every_correct_answer_earns_full_marks(client):
    attempt, result = _start_and_answer(client, lambda s, right: _letter(s, right))
    served = len(attempt["questions"])
    assert served >= 1
    assert result["score"]["total"] == pytest.approx(float(served))


def test_every_wrong_answer_loses_the_penalty(client):
    def wrong(served, right):
        return _letter(served, next(o for o in served["options"] if o != right))

    attempt, result = _start_and_answer(client, wrong)
    assert result["score"]["total"] == pytest.approx(-0.25 * len(attempt["questions"]))


def test_unanswered_questions_score_zero(client):
    _attempt, result = _start_and_answer(client, lambda s, right: None)
    assert result["score"]["total"] == 0


def test_mixed_answers_add_up(client):
    seen = {"n": 0}

    def alternate(served, right):
        seen["n"] += 1
        if seen["n"] % 3 == 1:
            return _letter(served, right)           # +1
        if seen["n"] % 3 == 2:
            return _letter(served, next(o for o in served["options"] if o != right))  # -0.25
        return None                                  # 0

    attempt, result = _start_and_answer(client, alternate)
    count = len(attempt["questions"])
    expected = sum(1.0 if i % 3 == 1 else -0.25 if i % 3 == 2 else 0.0 for i in range(1, count + 1))
    assert result["score"]["total"] == pytest.approx(expected)
