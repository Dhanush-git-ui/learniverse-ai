import sys
from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi import HTTPException, Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import analytics_api
import analytics_service
import execution_receipts


@pytest.mark.parametrize("save_fails", [False, True])
def test_progress_and_source_share_one_transaction(monkeypatch, tmp_path, save_fails):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setattr(execution_receipts, "DEVELOPMENT_DB", tmp_path / "receipts.db")

    code = 'n = int(input("Enter the number: "))\nprint("Even" if n % 2 == 0 else "Odd")'
    receipt = execution_receipts.record_execution_attempt(
        principal_id="test-student",
        problem_id="2",
        language="python",
        code=code,
        verification_scope="practice_examples",
        verdict="examples_passed",
        passed=2,
        total=2,
    )

    connection = Mock()
    cursor = connection.cursor.return_value
    if save_fails:
        cursor.execute.side_effect = [None, RuntimeError("Could not insert coding submission")]

    monkeypatch.setattr(analytics_api, "_require_student", lambda request: {"sub": "test-student"})
    monkeypatch.setattr(analytics_api, "_ensure_user", Mock())
    monkeypatch.setattr(analytics_service, "_conn", lambda: connection)
    monkeypatch.setattr(analytics_service, "_release", Mock())

    request = Request({"type": "http", "headers": []})
    event = analytics_api.Top100Event(
        problem_id="2",
        problem_title="Even or Odd Number",
        language="python",
        code=code,
        execution_attempt_id=receipt["execution_attempt_id"],
    )
    if save_fails:
        with pytest.raises(HTTPException) as failure:
            analytics_api.post_top100_progress(request, event)
        assert failure.value.status_code == 503
        connection.commit.assert_not_called()
        connection.rollback.assert_called_once()
    else:
        res = analytics_api.post_top100_progress(request, event)
        assert res["status"] == "ok"
        assert res["best_verdict"] == "examples_passed"
        connection.commit.assert_called_once()
        connection.rollback.assert_not_called()

    progress, submission = cursor.execute.call_args_list
    assert "INSERT INTO top100_progress" in progress.args[0]
    assert progress.args[1] == ("test-student", "2", "Even or Odd Number", "Easy", "solved", "examples_passed")
    assert "INSERT INTO coding_submissions" in submission.args[0]
    assert submission.args[1] == (
        "test-student", "2", "Even or Odd Number", "top-100-codes", "python", code, "run", "examples_passed", 2, 2, 0, 0,
    )
