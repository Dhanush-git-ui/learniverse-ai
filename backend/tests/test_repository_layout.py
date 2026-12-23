import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("check_repository_layout", Path(__file__).resolve().parents[2] / "scripts" / "ci" / "check_repository_layout.py")
layout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(layout)


def test_clean_layout_passes():
    files = ["README.md", "src/main.tsx", "backend/app.py", "backend/.env.example", ".env.example", "docs/README.md",
             "backend/tests/fixtures/question_bank/questions.json"]
    assert layout.check(files) == []


def test_answer_bearing_question_banks_are_rejected():
    files = ["questions.json", "questions.csv", "questions.xlsx", "backend/data/admin_question_bank.json",
             "backend/data/admin_generated_batch_001.json", "backend/data/assessment_question_templates.json",
             "backend/data/placement_coding_questions.json", "backend/modules/assessment/assessment_coding_suite.json",
             "backend/data/DevOps_Questions.xlsx", "backend/cdc_training_banks.json", "docs/cdc_training_banks_year3.json",
             "backend/cdc_aptitude_bank.json"]
    problems = layout.check(files)
    for name in files:
        assert any(p.startswith(name) and "question bank" in p for p in problems), name


def test_training_rosters_are_rejected():
    for name in ("backend/cdc_training_rosters.json", "docs/cdc_training_rosters_year3.json"):
        assert layout.check([name]) == [f"{name}: student data must not be committed"]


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
