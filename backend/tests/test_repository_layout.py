import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("check_repository_layout", Path(__file__).resolve().parents[2] / "scripts" / "ci" / "check_repository_layout.py")
layout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(layout)


def test_clean_layout_passes():
    files = ["README.md", "src/main.tsx", "backend/app.py", "backend/.env.example", ".env.example", "docs/README.md", "questions.json"]
    assert layout.check(files) == []


def test_new_root_file_and_unknown_folder_are_rejected():
    problems = layout.check(["notes.txt", "stuff/data.txt"])
    assert any(p.startswith("notes.txt") for p in problems)
    assert any(p.startswith("stuff/data.txt") for p in problems)


def test_databases_secrets_and_student_data_are_rejected():
    files = ["backend/local.db", "backend/.env", "exam-data/roster.csv", "backend/data/students_roster.json", "reports/Responses_2026.xlsx"]
    problems = layout.check(files)
    assert len(problems) >= len(files)
    for name in files:
        assert any(p.startswith(name) for p in problems), name


def test_the_actual_repository_passes():
    assert layout.check(layout.tracked_files()) == []
