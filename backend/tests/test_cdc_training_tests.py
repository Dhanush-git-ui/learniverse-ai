"""CDC training tests: a group's bank becomes a 60-minute, 50-mark test with a random draw per student."""
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import sqlite3
from uuid import uuid4

import csv
import io

import pytest

from modules.assessment import cdc_aptitude, cdc_training
from modules.assessment.grading import _score_coding_submission
from modules.assessment.scheduled_tests import KOLKATA, balanced_sample, draw_quotas
from test_scheduled_trainer_tests import ASSESSMENT, PROCTOR_TOKEN, clients, published, start  # noqa: F401

GROUPS = "/api/admin/question-bank/cdc-training/groups"
TESTS = "/api/admin/question-bank/cdc-training/tests"


def mcq(number: int, sheet: str = "MCQ") -> dict:
    # Two topics in the bank, three to one, so a fair draw keeps that mix.
    return {"row_number": number + 1, "sheet": sheet, "type": "MCQ",
            "section": "Linked Lists" if number % 4 else "Hashing",
            "question": f"Synthetic MCQ {number}?", "options": ["a", "b", "c", "d"], "correct_option": "A",
            "marks": "3"}


def coding(number: int) -> dict:
    return {"row_number": number + 1, "sheet": "Coding", "type": "Coding", "question": f"Echo input {number}.",
            "tests": [{"stdin": str(n), "expected": str(n)} for n in range(4)]}


@pytest.fixture
def bank(tmp_path, monkeypatch):
    groups = [
        {"name": "SW 1", "track": "Software Engineering", "questions": [mcq(n) for n in range(1, 31)]
         + [coding(n) for n in range(1, 4)]},
        {"name": "DES", "track": "Design & CAE", "year": 2, "questions": [mcq(n) for n in range(1, 61)]},
        {"name": "VLSI", "track": "VLSI & Semiconductor", "questions": [mcq(n) for n in range(1, 41)]},
    ]
    (tmp_path / cdc_training.BANK_FILE).write_text(json.dumps({"groups": groups}), encoding="utf-8")
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    return groups


def payload(group: str, rolls: list[str]) -> dict:
    return {"request_id": str(uuid4()), "group": group, "roll_numbers": rolls,
            "scheduled_date": (datetime.now(KOLKATA).date() + timedelta(days=1)).isoformat(),
            "start_time": "10:00", "end_time": "12:00"}


def open_now(path, test_id):
    with sqlite3.connect(path) as db:
        now = datetime.now(timezone.utc)
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(minutes=90)).isoformat(), test_id))


def test_groups_list_counts_and_pattern_without_questions(clients, bank):
    admin, student, _ = clients
    assert student.get(GROUPS).status_code == 403
    response = admin.get(GROUPS)
    assert response.status_code == 200, response.text
    groups = {group["name"]: group for group in response.json()["groups"]}
    assert "Synthetic" not in response.text
    assert (groups["SW 1"]["year"], groups["DES"]["year"]) == (None, 2)
    assert groups["SW 1"]["question_counts"] == {"mcq": 30, "coding": 3, "sql": 0}
    assert groups["SW 1"]["pattern"] == {"mcq_questions": 20, "mcq_marks": 20, "practical_type": "Coding",
                                         "practical_questions": 2, "practical_marks": 30, "total_marks": 50,
                                         "aptitude_questions": 0, "aptitude_marks": 0,
                                         "minutes": 60}
    assert groups["DES"]["pattern"]["mcq_questions"] == 50 and groups["DES"]["pattern"]["total_marks"] == 50


def test_a_year_bank_file_adds_its_groups(clients, bank, tmp_path):
    admin, _, _ = clients
    path = tmp_path / cdc_training.YEAR_BANK_FILES[3]
    path.write_text(json.dumps({"groups": [{"name": "CST-M", "questions": [mcq(n) for n in range(1, 31)]}]}), encoding="utf-8")
    groups = {group["name"]: group["year"] for group in admin.get(GROUPS).json()["groups"]}
    assert groups == {"SW 1": None, "DES": 2, "VLSI": None, "CST-M": 3}
    created = admin.post(TESTS, json=payload("CST-M", ["SCHED0001"]))
    assert created.status_code == 201 and created.json()["question_count"] == 30
    path.write_text(json.dumps({"groups": [{"name": "SW 1", "questions": [mcq(1)]}]}), encoding="utf-8")
    response = admin.get(GROUPS)
    assert response.status_code == 503 and "twice: SW 1" in response.text
    path.write_text(json.dumps({"groups": [{"name": "CST-M", "year": 5, "questions": [mcq(1)]}]}), encoding="utf-8")
    response = admin.get(GROUPS)
    assert response.status_code == 503 and path.name in response.text


def test_every_year_can_have_its_own_bank_file(clients, bank, tmp_path):
    admin, _, _ = clients
    for year, name in cdc_training.YEAR_BANK_FILES.items():
        assert name == f"cdc_training_banks_year{year}.json"
        # The file decides the year, whatever the group itself says.
        (tmp_path / name).write_text(json.dumps({"groups": [{"name": f"Y{year}", "year": 1, "questions": [mcq(1)]}]}), encoding="utf-8")
    years = {group["name"]: group["year"] for group in admin.get(GROUPS).json()["groups"]}
    assert {name: years[name] for name in ("Y1", "Y2", "Y3", "Y4")} == {"Y1": 1, "Y2": 2, "Y3": 3, "Y4": 4}


def test_a_group_can_mix_in_aptitude_questions(clients, bank, tmp_path):
    admin, student, path = clients
    (tmp_path / cdc_training.YEAR_BANK_FILES[3]).write_text(json.dumps({"groups": [
        {"name": "CST-M", "aptitude_percent": 40, "questions": [mcq(n) for n in range(1, 101)]},
        {"name": "CST-X", "aptitude_percent": 40, "questions": [mcq(n) for n in range(1, 16)]}]}), encoding="utf-8")
    patterns = {group["name"]: group["pattern"] for group in admin.get(GROUPS).json()["groups"]}
    assert [patterns["CST-M"][key] for key in ("mcq_questions", "aptitude_questions", "total_marks")] == [30, 20, 50]
    assert [patterns["CST-X"][key] for key in ("mcq_questions", "aptitude_questions", "total_marks")] == [15, 10, 25]
    assert admin.post(TESTS, json=payload("CST-M", ["SCHED0001"])).status_code == 503  # no aptitude bank yet

    rows = [{**mcq(n), "section": "Aptitude", "topic": f"Topic {n % 12}", "question": f"Synthetic aptitude {n}?"}
            for n in range(1, 481)]
    (tmp_path / cdc_aptitude.BANK_FILE).write_text(json.dumps({"extra": 0, "questions": rows}), encoding="utf-8")
    created = admin.post(TESTS, json=payload("CST-M", ["SCHED0001"]))
    assert created.status_code == 201, created.text
    assert (created.json()["question_count"], created.json()["total_marks"]) == (50, 50)
    open_now(path, created.json()["id"])
    started = start(student, created.json()["id"])
    assert started.status_code == 200, started.text
    questions = started.json()["questions"]
    texts = [question["question"] for question in questions]
    assert len(set(texts)) == 50 and sum("aptitude" in text for text in texts) == 20
    assert {question["marks"] for question in questions} == {1}
    with sqlite3.connect(path) as db:
        saved, *shuffle = db.execute("SELECT questions, shuffle_questions, shuffle_options FROM trainer_test_schedules "
                                     "WHERE test_id=?", (created.json()["id"],)).fetchone()
        minutes = db.execute("SELECT total_time FROM trainer_tests WHERE test_id=?", (created.json()["id"],)).fetchone()[0]
    assert shuffle == [1, 1] and minutes == 60
    # The whole domain bank is in the pool; aptitude fills the rest with the same number from every topic.
    pool = json.loads(saved)
    topics = Counter(question["topic"] for question in pool if "aptitude" in question["question"])
    assert len(pool) - sum(topics.values()) == 100
    assert len(topics) == 12 and set(topics.values()) == {33}
    # A bank under 30 MCQs keeps the 60/40 split with a smaller total.
    other = admin.post(TESTS, json=payload("CST-X", ["SCHED0001"]))
    assert other.status_code == 201 and (other.json()["question_count"], other.json()["total_marks"]) == (25, 25)


def test_an_aptitude_bank_that_is_too_small_is_reported(clients, bank, tmp_path):
    admin, _, _ = clients
    (tmp_path / cdc_training.YEAR_BANK_FILES[3]).write_text(json.dumps({"groups": [
        {"name": "CST-M", "aptitude_percent": 40, "questions": [mcq(n) for n in range(1, 101)]}]}), encoding="utf-8")
    rows = [{**mcq(n), "topic": f"Topic {n % 4}", "section": "Aptitude"} for n in range(1, 17)]
    (tmp_path / cdc_aptitude.BANK_FILE).write_text(json.dumps({"extra": 0, "questions": rows}), encoding="utf-8")
    response = admin.post(TESTS, json=payload("CST-M", ["SCHED0001"]))
    assert response.status_code == 422 and "aptitude question bank has too few questions" in response.text


@pytest.mark.parametrize("mcqs, codes, percent, expected", [
    (100, 0, 0, (50, 0, 0, 50)),   # Year 2, MCQs only: unchanged
    (100, 3, 0, (20, 0, 2, 50)),   # Year 2 with coding: unchanged
    (40, 0, 0, (40, 0, 0, 40)),    # Year 2 VLSI, a small bank: unchanged
    (100, 3, 40, (20, 0, 2, 50)),  # only a group of MCQs mixes in aptitude
    (100, 0, 40, (30, 20, 0, 50)),
    (30, 0, 40, (30, 20, 0, 50)),  # CST-VLSI has exactly 30
    (18, 0, 40, (18, 12, 0, 30)),
])
def test_patterns(mcqs, codes, percent, expected):
    group = cdc_training.TrainingGroup.model_validate({"name": "G", "aptitude_percent": percent, "questions": [
        *(mcq(n) for n in range(1, mcqs + 1)), *(coding(n) for n in range(1, codes + 1))]})
    pattern = group.pattern()
    assert tuple(pattern[key] for key in ("mcq_questions", "aptitude_questions", "practical_questions", "total_marks")) == expected


def test_missing_bank_is_reported(clients, tmp_path, monkeypatch):
    admin, _, _ = clients
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    response = admin.get(GROUPS)
    assert response.status_code == 503 and "not installed" in response.text


def test_mcq_only_group_gets_fifty_random_mcqs_and_no_marks_shown(clients, bank, monkeypatch):
    admin, student, path = clients
    # Ordinary uploads get pool coding questions added; a CDC test keeps exactly its own pattern.
    from config import settings
    monkeypatch.setattr(settings, "SCHEDULED_TEST_CODING_QUESTIONS", 2)
    assert admin.post(TESTS, json=payload("VLSI 2", ["SCHED0001"])).status_code == 404
    response = admin.post(TESTS, json=payload("DES", [" sched0001 ", "SCHED0002"]))
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["question_count"] == 50 and created["assigned_count"] == 2
    assert created["total_marks"] == 50 and created["duration_minutes"] == 60 and created["title"] == "DES domain test"
    test_id = created["id"]
    with sqlite3.connect(path) as db:
        total_time, total_score, data = db.execute(
            "SELECT total_time, total_score, test_data FROM trainer_tests WHERE test_id=?", (test_id,)).fetchone()
        shuffle = db.execute("SELECT shuffle_questions, shuffle_options FROM trainer_test_schedules WHERE test_id=?",
                             (test_id,)).fetchone()
    assert (total_time, float(total_score)) == (60, 50.0) and shuffle == (1, 1)
    assert json.loads(data)["cdcTrainingGroup"] == "DES"
    # The assigned student sees it on their dashboard; one whole-test timer, no section timers.
    card = next(item for item in published(student) if item["test_id"] == test_id)
    assert card["question_count"] == 50 and card["sections"] == []

    open_now(path, test_id)
    attempt = start(student, test_id).json()
    assert len(attempt["questions"]) == 50
    assert {q["marks"] for q in attempt["questions"]} == {1}
    # 60 questions, 45 on linked lists and 15 on hashing: every student gets 38 and 12 (3 to 1).
    topics = [q["topic"] for q in attempt["questions"]]
    assert (topics.count("Linked Lists"), topics.count("Hashing")) == (38, 12)
    # Linked-list answers right, hashing wrong: hashing is the weak area.
    answers = {q["id"]: next(letter for letter, option in zip("ABCD", q["options"]) if option == "a")
               if q["topic"] == "Linked Lists" else next(letter for letter, option in zip("ABCD", q["options"]) if option == "b")
               for q in attempt["questions"]}
    result = student.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt["attempt_id"], "answers": answers, "proctor_token": PROCTOR_TOKEN})
    assert result.status_code == 200, result.text
    # The student is not shown marks; the placement team keeps them.
    assert "total" not in result.json()["score"] and "percentage" not in result.json()["score"]
    with sqlite3.connect(path) as db:
        saved = json.loads(db.execute("SELECT result_data FROM trainer_test_results").fetchone()[0])
    assert saved["score"]["max_marks"] == 50
    card = next(item for item in published(student) if item["test_id"] == test_id)
    assert card["submitted"] is True and "result" not in card

    # The admin's report: topic scores per student and for the group, weakest first, and in the CSV.
    monitor = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    assert monitor["test"]["cdc_training_group"] == "DES" and monitor["test"]["results_published"] is False
    assert [(row["topic"], row["correct"], row["questions"], row["weak_students"]) for row in monitor["topic_summary"]] == [
        ("Hashing", 0, 12, 1), ("Linked Lists", 38, 38, 0)]
    assert monitor["completed"][0]["weak_topics"] == ["Hashing"]
    sheet = list(csv.reader(io.StringIO(admin.get(f"{ASSESSMENT}/admin/export?test_id={test_id}").text.lstrip("\ufeff"))))
    header, row = sheet[0], dict(zip(sheet[0], sheet[1]))
    assert header[-3:] == ["Hashing (correct)", "Linked Lists (correct)", "Weak areas (below 50%)"]
    assert (row["Hashing (correct)"], row["Weak areas (below 50%)"], row["Total Marks"]) == ("0/12", "Hashing", "38.0")

    # Marks stay hidden until the admin publishes them.
    release = f"/api/admin/question-bank/tests/{test_id}/results"
    assert student.post(release, json={"published": True}).status_code == 403
    assert admin.post(release, json={"published": True}).json()["results_published"] is True
    card = next(item for item in published(student) if item["test_id"] == test_id)
    assert card["result"] == {"total": 38.0, "max_marks": 50.0, "percentage": 76.0, "weak_topics": ["Hashing"]}
    again = start(student, test_id).json()["result"]
    assert again["results_published"] is True and again["score"]["total"] == 38.0
    admin.post(release, json={"published": False})
    assert "result" not in next(item for item in published(student) if item["test_id"] == test_id)
    assert "total" not in start(student, test_id).json()["result"]["score"]


def test_coding_group_gets_twenty_mcqs_and_two_coding_questions(clients, bank):
    admin, student, path = clients
    response = admin.post(TESTS, json={**payload("SW 1", ["SCHED0001"]), "title": "SW 1 Week 2"})
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["question_count"] == 22 and created["total_marks"] == 50 and created["title"] == "SW 1 Week 2"
    with sqlite3.connect(path) as db:
        sections = db.execute("SELECT name, questions_count, score, time_limit FROM trainer_test_sections "
                              "WHERE test_id=? ORDER BY position", (created["id"],)).fetchall()
        saved = json.loads(db.execute("SELECT questions FROM trainer_test_schedules WHERE test_id=?",
                                      (created["id"],)).fetchone()[0])
    assert sections == [("MCQ", 20, 20.0, 60), ("Coding", 2, 30.0, 60)]
    codes = [q for q in saved if q["question_type"] == "coding"]
    assert len(codes) == 3 and all(q["marks"] == 15 and q["even_split"] for q in codes)
    assert not any(q.get("section_minutes") for q in saved)

    open_now(path, created["id"])
    attempt = start(student, created["id"]).json()
    kinds = [q["question_type"] for q in attempt["questions"]]
    assert kinds.count("mcq") == 20 and kinds.count("coding") == 2


def test_roll_numbers_are_required_and_checked(clients, bank):
    admin, _, _ = clients
    response = admin.post(TESTS, json=payload("DES", []))
    assert response.status_code == 422
    response = admin.post(TESTS, json=payload("DES", ["12-34"]))
    assert response.status_code == 422 and "12-34" in response.text


def test_even_split_awards_every_passed_case():
    grade = {"code": "print(1)", "passed_cases": 1, "total_cases": 4}
    # The usual rule gives nothing for one case out of three or more ...
    assert _score_coding_submission({}, grade, 15)[4] == 0.0
    # ... but a CDC test splits the marks evenly across the cases.
    assert _score_coding_submission({}, grade, 15, even_split=True)[4] == 3.75
    assert _score_coding_submission({}, {**grade, "passed_cases": 3}, 15, even_split=True)[4] == 11.25


def test_draw_quotas_keep_the_topic_mix_for_every_student():
    assert draw_quotas({"a": 45, "b": 15}, 50) == {"a": 38, "b": 12}
    assert draw_quotas({"a": 10, "b": 10, "c": 10}, 20) == {"a": 7, "b": 7, "c": 6}
    assert sum(draw_quotas({"x": 17, "y": 17, "z": 16, "w": 50}, 20).values()) == 20
    items = [("easy", n) for n in range(30)] + [("hard", n) for n in range(10)]
    for _ in range(20):
        picked = balanced_sample(items, 8, lambda item: item[0])
        assert sorted(level for level, _ in picked).count("hard") == 2 and len(set(picked)) == 8


def test_a_bank_under_fifty_mcqs_gives_all_of_them_at_one_mark(clients, bank):
    admin, _, _ = clients
    group = next(g for g in admin.get(GROUPS).json()["groups"] if g["name"] == "VLSI")
    assert group["pattern"]["mcq_questions"] == 40 and group["pattern"]["total_marks"] == 40
    created = admin.post(TESTS, json=payload("VLSI", ["SCHED0001"])).json()
    assert created["question_count"] == 40 and created["total_marks"] == 40


def test_a_student_without_a_roster_roll_is_matched_by_their_college_email(clients, bank):
    from fastapi.testclient import TestClient
    from app import app
    from auth_fixtures import create_test_access_token

    admin, _, path = clients
    lu_key = "LU" + "A" * 32

    def as_student(key, email):
        return TestClient(app, headers={"Authorization": f"Bearer {create_test_access_token(key, email)}"})

    created = admin.post(TESTS, json=payload("DES", ["SYNTH00777"])).json()
    test_id = created["id"]
    open_now(path, test_id)
    student = as_student(lu_key, "synth00777@hitam.org")
    assert any(item["test_id"] == test_id for item in published(student))
    # Another college account, a typed (link-registration) email and another domain do not match.
    for key, email in (("LU" + "B" * 32, "synth00778@hitam.org"), ("GU" + "C" * 32, "synth00777@hitam.org"),
                       ("LU" + "D" * 32, "synth00777@gmail.com")):
        intruder = as_student(key, email)
        assert all(item["test_id"] != test_id for item in published(intruder))
        assert start(intruder, test_id, roll=key).status_code == 404

    attempt = start(student, test_id, roll=lu_key)
    assert attempt.status_code == 200, attempt.text
    attempt = attempt.json()
    assert len(attempt["questions"]) == 50
    assert student.post(f"{ASSESSMENT}/heartbeat", json={
        "test_id": test_id, "session_id": attempt["attempt_id"], "roll_number": lu_key,
        "proctor_token": PROCTOR_TOKEN}).status_code == 200
    monitor = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    assert monitor["metrics"]["in_progress"] == 1 and monitor["in_progress"][0]["roll_number"] == "SYNTH00777"
    # The monitor's reset and retake actions name the roll it shows, not the internal key.
    reset = admin.post(f"{ASSESSMENT}/admin/tests/{test_id}/candidate-reset",
                       json={"roll_number": "SYNTH00777", "session_id": attempt["attempt_id"]})
    assert reset.status_code == 200, reset.text
    student.post(f"{ASSESSMENT}/submit", json={"attempt_id": attempt["attempt_id"], "answers": {},
                                               "proctor_token": PROCTOR_TOKEN})
    monitor = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    assert monitor["metrics"]["completed"] == 1 and monitor["completed"][0]["roll_number"] == "SYNTH00777"
    card = next(item for item in published(student) if item["test_id"] == test_id)
    assert card["submitted"] is True
    grant = admin.post(f"{ASSESSMENT}/admin/tests/{test_id}/retake-grants",
                       json={"roll_number": "SYNTH00777", "reason": "Network failure during the test"})
    assert grant.status_code == 200, grant.text
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT roll_number FROM assessment_retake_grants WHERE test_id=?",
                          (test_id,)).fetchall() == [(lu_key,)]
    # Resuming with the same account still works; a second account with the same roll cannot take it over.
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT record_key FROM trainer_test_claims WHERE test_id=?", (test_id,)).fetchall() == [(lu_key,)]
