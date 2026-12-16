"""The index builder runs the scraper steps in order and checks its inputs first (no network)."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("build_rag_index", Path(__file__).resolve().parents[1] / "scripts" / "build_rag_index.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


def test_steps_exist_and_run_in_order():
    assert builder.NAMES == ["download", "parse", "chunk", "embed", "store", "check"]
    assert all(path.is_file() for _, path in builder.STEPS)
    assert [name for name, _ in builder.plan("embed", False)] == ["embed", "store", "check"]
    assert "download" not in [name for name, _ in builder.plan("download", True)]


def test_embedding_needs_a_gemini_key(monkeypatch):
    from config import settings

    monkeypatch.setattr(settings, "GEMINI_API_KEY", None)
    problems = builder.preflight(builder.plan("embed", False))
    assert any("GEMINI_API_KEY" in problem for problem in problems)


def test_dry_run_runs_nothing(monkeypatch, capsys):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("no step may run in a dry run")

    monkeypatch.setattr(builder.subprocess, "run", forbidden)
    assert builder.main(["--dry-run"]) == 0
    assert "1. download" in capsys.readouterr().out
