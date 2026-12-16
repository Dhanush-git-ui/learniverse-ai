"""The tutor quality check's questions, scoring and runner, without any API calls."""
import json

import pytest

import config  # noqa: F401  load backend/.env now, so the tests below control the environment
from services.ai_tutor import client  # noqa: F401
from services.ai_tutor.eval import run_eval
from services.ai_tutor.eval.scoring import compare, covered_points, load_questions, score_result, summarise


def test_question_set_is_complete_and_well_formed():
    questions = load_questions()
    assert len(questions) == 40
    assert len({q["id"] for q in questions}) == 40
    topics = {q["topic"] for q in questions}
    for needed in ("Stack", "Queue", "Binary Tree", "Binary Search Tree", "Graph", "Dynamic Programming", "Hash Table", "Heap"):
        assert needed in topics
    assert all(len(q["key_points"]) >= 2 for q in questions)


def test_key_points_accept_any_phrasing_case_insensitively():
    points = [["lifo", "last in, first out"], ["push"], ["pop"]]
    assert covered_points("A stack is Last In, First Out. You PUSH items.", points) == [True, True, False]
    assert covered_points("", points) == [False, False, False]


def test_score_and_summary():
    question = {"id": "q", "topic": "Stack", "key_points": [["lifo"], ["push"]]}
    result = score_result(question, "LIFO order", [{"book": "ODS"}], 1.234)
    assert result["points_covered"] == 1 and result["missing_points"] == ["push"]
    assert result["has_sources"] is True and result["seconds"] == 1.23
    failed = score_result(question, "", [], 0.5, error="TutorUnavailable")
    summary = summarise([result, failed])
    assert summary["points_covered"] == 1 and summary["points_total"] == 4
    assert summary["errors"] == 1 and summary["with_sources"] == 1


def test_never_runs_in_ci_or_without_a_key(monkeypatch):
    monkeypatch.setenv("CI", "true")
    monkeypatch.setenv("OPENROUTER_API_KEY", "synthetic-key")
    monkeypatch.delenv("TUTOR_EVAL_ALLOW_CI", raising=False)
    assert run_eval.can_run()[0] is False
    monkeypatch.delenv("CI")
    monkeypatch.delenv("OPENROUTER_API_KEY")
    monkeypatch.delenv("AI_TUTOR_URL", raising=False)
    assert run_eval.can_run()[0] is False


def test_skipped_run_makes_no_calls(monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("AI_TUTOR_URL", raising=False)
    monkeypatch.delenv("CI", raising=False)

    async def forbidden(*_args, **_kwargs):
        raise AssertionError("the tutor must not be called")

    from services.ai_tutor import client
    monkeypatch.setattr(client, "chat", forbidden)
    assert run_eval.main(["--out", str(tmp_path / "r.json")]) == 0
    assert "Skipped" in capsys.readouterr().out
    assert not (tmp_path / "r.json").exists()


def test_run_writes_a_comparable_report(monkeypatch, tmp_path):
    monkeypatch.delenv("CI", raising=False)
    monkeypatch.setenv("OPENROUTER_API_KEY", "synthetic-key")
    monkeypatch.setenv("GEMINI_API_KEY", "synthetic-key")
    from services.ai_tutor import client

    async def fake_chat(message, topic, category, history, mode):
        if "circular queue" in message:
            raise TimeoutError
        return {"answer": "A stack is LIFO: push adds and pop removes, both O(1).", "sources": [{"book": "ODS"}]}

    monkeypatch.setattr(client, "chat", fake_chat)
    out = tmp_path / "report.json"
    assert run_eval.main(["--limit", "6", "--pause", "0", "--out", str(out)]) == 0
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["summary"]["questions"] == 6
    by_id = {r["id"]: r for r in report["results"]}
    assert by_id["stack-01"]["points_covered"] == 3 and by_id["stack-01"]["has_sources"]
    assert by_id["queue-02"]["error"] == "TimeoutError"

    changed = json.loads(json.dumps(report))
    changed["results"][0]["points_covered"] = 0
    assert any(line.startswith("stack-01: points 3/3 -> 0/3") for line in compare(report, changed))


@pytest.mark.parametrize("path", ["services/ai_tutor/eval/run_eval.py", "services/ai_tutor/eval/scoring.py"])
def test_eval_code_respects_the_service_boundary(path):
    from pathlib import Path

    text = (Path(__file__).resolve().parents[1] / path).read_text(encoding="utf-8")
    assert "from modules" not in text and "import db_pool" not in text and "psycopg2" not in text
