import sys
from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi import HTTPException, Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import analytics_api
import analytics_service


@pytest.mark.parametrize("save_fails", [False, True])
def test_progress_and_source_share_one_transaction(monkeypatch, save_fails):
    connection = Mock()
    cursor = connection.cursor.return_value
    if save_fails:
        cursor.execute.side_effect = [None, RuntimeError("Could not insert coding submission")]

    monkeypatch.setattr(analytics_api, "_require_student", lambda request: {"sub": "test-student"})
    monkeypatch.setattr(analytics_api, "_ensure_user", Mock())
    monkeypatch.setattr(analytics_service, "_conn", lambda: connection)
    monkeypatch.setattr(analytics_service, "_release", Mock())

    code = 'n = int(input("Enter the number: "))\nprint("Even" if n % 2 == 0 else "Odd")'
    request = Request({"type": "http", "headers": []})
    event = analytics_api.Top100Event(
        problem_id="2", problem_title="Even or Odd Number", status="attempted",
        best_verdict="examples_passed", language="python", code=code, passed=2, total=2,
    )
    if save_fails:
        with pytest.raises(HTTPException) as failure:
            analytics_api.post_top100_progress(request, event)
        assert failure.value.status_code == 503
        connection.commit.assert_not_called()
        connection.rollback.assert_called_once()
    else:
        assert analytics_api.post_top100_progress(request, event) == {"status": "ok"}
        connection.commit.assert_called_once()
        connection.rollback.assert_not_called()

    progress, submission = cursor.execute.call_args_list
    assert "INSERT INTO top100_progress" in progress.args[0]
    assert progress.args[1] == ("test-student", "2", "Even or Odd Number", "Easy", "solved", "examples_passed")
    assert "INSERT INTO coding_submissions" in submission.args[0]
    assert submission.args[1] == (
        "test-student", "2", "Even or Odd Number", "top-100-codes", "python", code, "run", "examples_passed", 2, 2, 0, 0,
    )
