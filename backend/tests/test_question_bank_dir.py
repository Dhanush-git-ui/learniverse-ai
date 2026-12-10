"""The answer-bearing question banks are read only from QUESTION_BANK_DIR."""
import os

import pytest
from fastapi.testclient import TestClient

from modules.assessment import bank_files, coding_grader, missing_question_bank_files
from modules.assessment import questions as assessment_questions


def test_unset_dir_gives_a_clear_error(monkeypatch):
    monkeypatch.delenv("QUESTION_BANK_DIR", raising=False)
    with pytest.raises(bank_files.QuestionBankMissing, match="QUESTION_BANK_DIR is not set"):
        bank_files.bank_file("questions.json")
    assert missing_question_bank_files() == list(bank_files.RUNTIME_FILES)


def test_missing_folder_and_missing_file_are_named(monkeypatch, tmp_path):
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path / "nowhere"))
    with pytest.raises(bank_files.QuestionBankMissing, match="does not name a folder"):
        bank_files.bank_dir()

    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    with pytest.raises(bank_files.QuestionBankMissing, match="assessment_coding_suite.json"):
        bank_files.bank_file("assessment_coding_suite.json")
    assert set(missing_question_bank_files()) == set(bank_files.RUNTIME_FILES)


@pytest.mark.skipif(bool(os.environ.get("TEST_QUESTION_BANK_DIR")), reason="checks the synthetic bank only")
def test_fixture_bank_is_complete_and_synthetic():
    assert missing_question_bank_files() == []
    assert bank_files.bank_dir().name == "question_bank"
    rows = assessment_questions._load_local_json_fallback_questions()
    assert {q["category"] for q in rows} >= {"Aptitude", "Verbal", "Computer_Fundamentals", "Coding"}
    # Topic practice problems (backend/data/topics) are added as Coding; every MCQ is synthetic.
    assert all(str(q["id"]).startswith("synthetic-") for q in rows if q["category"] != "Coding")


def test_fallback_pool_is_empty_without_the_bank(monkeypatch):
    monkeypatch.delenv("QUESTION_BANK_DIR", raising=False)
    assert assessment_questions._load_local_json_fallback_questions() == []


def test_coding_suite_without_bank_raises_a_clear_error(monkeypatch):
    monkeypatch.delenv("QUESTION_BANK_DIR", raising=False)
    coding_grader.assessment_coding_questions.cache_clear()
    try:
        with pytest.raises(bank_files.QuestionBankMissing):
            coding_grader.assessment_coding_questions()
    finally:
        coding_grader.assessment_coding_questions.cache_clear()


def test_readiness_fails_when_the_bank_is_missing(monkeypatch):
    import app as backend_app

    client = TestClient(backend_app.app)
    assert client.get("/readiness").status_code == 200

    monkeypatch.delenv("QUESTION_BANK_DIR", raising=False)
    response = client.get("/readiness")
    assert response.status_code == 503
    assert response.json()["checks"] == {"question_bank": "missing"}


def test_seed_script_stops_with_a_clear_message(monkeypatch):
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(bank_files.__file__).parent))
    try:
        import seed_questions
    finally:
        sys.path.pop(0)
    monkeypatch.setattr(seed_questions, "DB_URL", "postgresql://synthetic.invalid/none")
    monkeypatch.delenv("QUESTION_BANK_DIR", raising=False)
    with pytest.raises(SystemExit, match="QUESTION_BANK_DIR is not set"):
        seed_questions.seed_database()
