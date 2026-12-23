"""CDC aptitude test: a per-topic draw plus random extras, scheduled for whole training batches."""
from collections import Counter
from datetime import datetime, timedelta
import json
import sqlite3
from uuid import uuid4

import pytest

from modules.assessment import cdc_aptitude
from modules.assessment.scheduled_tests import KOLKATA
from test_cdc_training_tests import open_now
from test_scheduled_trainer_tests import clients, published, start  # noqa: F401

OVERVIEW = "/api/admin/question-bank/cdc-training/aptitude"
TESTS = "/api/admin/question-bank/cdc-training/aptitude/tests"
TOPICS = ["Ages", "Percentages", "Syllogisms"]


def mcq(number: int, topic: str, section: str = "Aptitude") -> dict:
    return {"row_number": number + 2, "sheet": "MCQ", "type": "MCQ", "section": section, "topic": topic,
            "question": f"Synthetic aptitude {number} ({topic})?", "options": ["a", "b", "c", "d"],
            "correct_option": "A"}


def bank_rows(per_topic_pool: int = 6, extras: int = 5) -> list[dict]:
    rows = [mcq(len(TOPICS) * n + i, topic) for n in range(per_topic_pool) for i, topic in enumerate(TOPICS)]
    return rows + [mcq(100 + n, TOPICS[n % 3], "Mixed aptitude") for n in range(extras)]


@pytest.fixture
def bank(tmp_path, monkeypatch):
    (tmp_path / cdc_aptitude.BANK_FILE).write_text(json.dumps(
        {"name": "Aptitude", "track": "Reasoning", "per_topic": 2, "extra": 2, "questions": bank_rows()}), encoding="utf-8")
    (tmp_path / cdc_aptitude.ROSTER_FILE).write_text(json.dumps({"groups": [
        {"name": "AIML 1", "students": [{"roll_number": "SCHED0001", "name": "Synthetic One", "branch": "CSM"},
                                        {"roll_number": "sched0002", "name": "Synthetic Two", "branch": "CSM"}]},
        {"name": "AIML 2", "roll_numbers": ["SCHED0002", "SCHED0003"]},
        {"name": "VLSI", "roll_numbers": []},
    ]}), encoding="utf-8")
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    return tmp_path


def payload(**extra) -> dict:
    return {"request_id": str(uuid4()), "scheduled_date": (datetime.now(KOLKATA).date() + timedelta(days=1)).isoformat(),
            "start_time": "10:00", "end_time": "12:00", **extra}


def test_overview_lists_pattern_and_batch_sizes_only(clients, bank):
    admin, student, _ = clients
    assert student.get(OVERVIEW).status_code == 403
    response = admin.get(OVERVIEW)
    assert response.status_code == 200, response.text
    body = response.json()
    assert "Synthetic" not in response.text and "SCHED0001" not in response.text
    assert body["aptitude"]["pattern"] == {"topics": TOPICS, "per_topic": 2, "extra": 2, "questions": 8,
                                           "total_marks": 8, "minutes": 60}
    assert body["batches"] == [{"name": "AIML 1", "year": None, "student_count": 2}, {"name": "AIML 2", "year": None, "student_count": 2},
                               {"name": "VLSI", "year": None, "student_count": 0}]


def test_a_year_roster_file_adds_its_batches(clients, bank):
    admin, _, _ = clients
    path = bank / cdc_aptitude.YEAR_ROSTER_FILES[3]
    path.write_text(json.dumps({"groups": [{"name": "CST-SW 1", "roll_numbers": ["SCHED0004"]}]}), encoding="utf-8")
    batches = {batch["name"]: batch["year"] for batch in admin.get(OVERVIEW).json()["batches"]}
    assert batches == {"AIML 1": None, "AIML 2": None, "VLSI": None, "CST-SW 1": 3}
    created = admin.post(TESTS, json=payload(batches=["CST-SW 1"]))
    assert created.status_code == 201 and created.json()["assigned_count"] == 1
    path.write_text(json.dumps({"groups": [{"name": "AIML 1", "roll_numbers": ["SCHED00004"]}]}), encoding="utf-8")
    response = admin.get(OVERVIEW)
    assert response.status_code == 503 and "twice: AIML 1" in response.text


def test_batches_become_roll_numbers_and_each_student_gets_every_topic(clients, bank):
    admin, student, path = clients
    assert admin.post(TESTS, json=payload(batches=["AIML 9"])).status_code == 404
    assert admin.post(TESTS, json=payload(batches=["VLSI"])).status_code == 422
    response = admin.post(TESTS, json=payload(batches=["AIML 1", "AIML 2"], roll_numbers=["sched0004"]))
    assert response.status_code == 201, response.text
    created = response.json()
    # AIML 1 and AIML 2 share SCHED0002; a pasted roll number is added.
    assert created["assigned_count"] == 4 and created["question_count"] == 8 and created["total_marks"] == 8
    assert created["batches"] == ["AIML 1", "AIML 2"] and created["title"] == "Aptitude test"
    with sqlite3.connect(path) as db:
        data = json.loads(db.execute("SELECT test_data FROM trainer_tests WHERE test_id=?", (created["id"],)).fetchone()[0])
    assert data["cdcAptitudeBatches"] == ["AIML 1", "AIML 2"]

    open_now(path, created["id"])
    attempt = start(student, created["id"]).json()
    topics = Counter(q["topic"] for q in attempt["questions"])
    assert topics == {"Ages": 2, "Percentages": 2, "Syllogisms": 2, "Mixed": 2}


def test_batch_roster_shows_names_and_left_out_students_are_not_assigned(clients, bank):
    admin, student, _ = clients
    roster = f"{OVERVIEW.rsplit('/', 1)[0]}/batches/AIML 1/students"
    assert student.get(roster).status_code == 403
    assert admin.get(roster.replace("AIML 1", "AIML 9")).status_code == 404
    body = admin.get(roster).json()
    assert body == {"name": "AIML 1", "students": [
        {"roll_number": "SCHED0001", "name": "Synthetic One", "branch": "CSM"},
        {"roll_number": "SCHED0002", "name": "Synthetic Two", "branch": "CSM"}]}
    # A batch listed by roll numbers only still has a roster, without names.
    assert admin.get(roster.replace("AIML 1", "AIML 2")).json()["students"][0] == {
        "roll_number": "SCHED0002", "name": "", "branch": ""}
    response = admin.post(TESTS, json=payload(batches=["AIML 1", "AIML 2"], exclude_roll_numbers=["sched0002"]))
    assert response.status_code == 201, response.text
    assert response.json()["assigned_count"] == 2  # SCHED0001 and SCHED0003


def test_uneven_difficulties_still_give_each_topic_its_share(clients, tmp_path, monkeypatch):
    admin, student, path = clients
    # Balancing (topic, difficulty) pairs here would give 5 from A and 3 from B.
    rows = [{**mcq(n, "A"), "difficulty": "Hard" if n == 5 else "Medium"} for n in range(6)]
    rows += [{**mcq(10 + n, "B"), "difficulty": ("Easy", "Medium", "Hard")[n % 3]} for n in range(6)]
    rows += [mcq(20 + n, "A", "Mixed aptitude") for n in range(3)]
    (tmp_path / cdc_aptitude.BANK_FILE).write_text(json.dumps({"per_topic": 4, "extra": 2, "questions": rows}), encoding="utf-8")
    (tmp_path / cdc_aptitude.ROSTER_FILE).write_text(json.dumps({"groups": [{"name": "X", "roll_numbers": ["SCHED0001"]}]}),
                                                     encoding="utf-8")
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    created = admin.post(TESTS, json=payload(batches=["X"])).json()
    open_now(path, created["id"])
    topics = Counter(q["topic"] for q in start(student, created["id"]).json()["questions"])
    assert topics == {"A": 4, "B": 4, "Mixed": 2}


def test_bank_without_an_exact_topic_split_is_refused(clients, tmp_path, monkeypatch):
    admin, _, _ = clients
    rows = bank_rows()[:-6] + bank_rows()[-5:]  # one topic is short
    (tmp_path / cdc_aptitude.BANK_FILE).write_text(json.dumps({"per_topic": 2, "extra": 2, "questions": rows}), encoding="utf-8")
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    response = admin.get(OVERVIEW)
    assert response.status_code == 503 and "same number of questions" in response.text


def test_missing_files_are_reported(clients, tmp_path, monkeypatch):
    admin, _, _ = clients
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    response = admin.get(OVERVIEW)
    assert response.status_code == 503 and "not installed" in response.text


def test_clash_check_names_tests_in_the_same_window_that_share_students(clients, bank):
    admin, student, _ = clients
    clash_url = f"{OVERVIEW}/clashes"
    first = admin.post(TESTS, json={**payload(batches=["AIML 1"]), "title": "Morning mock"})
    assert first.status_code == 201, first.text
    window = {key: value for key, value in payload().items() if key != "request_id"}
    assert student.post(clash_url, json={**window, "batches": ["AIML 2"]}).status_code == 403
    # AIML 2 shares SCHED0002 with AIML 1, 10:00-12:00 the same day.
    body = admin.post(clash_url, json={**window, "start_time": "11:00", "end_time": "11:45", "batches": ["AIML 2"]}).json()
    assert [(c["title"], c["student_count"], c["roll_numbers"]) for c in body["clashes"]] == [("Morning mock", 1, ["SCHED0002"])]
    # Leaving that student out, or picking a later window, clears the warning.
    assert admin.post(clash_url, json={**window, "batches": ["AIML 2"], "exclude_roll_numbers": ["SCHED0002"]}).json() == {"clashes": []}
    assert admin.post(clash_url, json={**window, "start_time": "12:00", "end_time": "13:00", "batches": ["AIML 2"]}).json() == {"clashes": []}
    # A clash only warns: the test can still be scheduled.
    assert admin.post(TESTS, json=payload(batches=["AIML 2"])).status_code == 201


def test_scheduled_aptitude_tests_list_edit_before_start_and_duplicate_details(clients, bank):
    admin, student, path = clients
    listing = f"{OVERVIEW}/tests"
    created = admin.post(TESTS, json={**payload(batches=["AIML 1"], roll_numbers=["sched0004"]), "title": "Apt day 1"}).json()
    tests = admin.get(listing).json()["tests"]
    assert student.get(listing).status_code == 403
    mine = next(test for test in tests if test["id"] == created["id"])
    assert (mine["batches"], mine["roll_numbers"], mine["editable"], mine["assigned_count"]) == (
        ["AIML 1"], ["SCHED0004"], True, 3)
    assert (mine["start_time"], mine["end_time"]) == ("10:00", "12:00")

    edit = {**payload(batches=["AIML 2"], exclude_roll_numbers=["SCHED0003"]), "title": "Apt day 1 (moved)",
            "start_time": "14:00", "end_time": "15:00"}
    edit.pop("request_id")
    response = admin.put(f"{listing}/{created['id']}", json=edit)
    assert response.status_code == 200, response.text
    assert response.json()["assigned_count"] == 1  # AIML 2 minus SCHED0003 = SCHED0002
    mine = next(test for test in admin.get(listing).json()["tests"] if test["id"] == created["id"])
    assert (mine["title"], mine["batches"], mine["exclude_roll_numbers"], mine["start_time"]) == (
        "Apt day 1 (moved)", ["AIML 2"], ["SCHED0003"], "14:00")
    # Its own window is not a clash when checking the edit.
    window = {key: value for key, value in edit.items() if key != "title"}
    assert admin.post(f"{OVERVIEW}/clashes?ignore_test_id={created['id']}", json=window).json() == {"clashes": []}

    # Once the window opens it can't be changed here.
    open_now(path, created["id"])
    assert admin.put(f"{listing}/{created['id']}", json=edit).status_code == 409
    assert next(test for test in admin.get(listing).json()["tests"] if test["id"] == created["id"])["editable"] is False


def test_older_tests_without_saved_exclusions_recover_them_from_assignments(clients, bank):
    admin, _student, path = clients
    listing = f"{OVERVIEW}/tests"
    created = admin.post(TESTS, json={**payload(batches=["AIML 1"], roll_numbers=["sched0004"],
                                                exclude_roll_numbers=["SCHED0002"]), "title": "Legacy"}).json()
    # Tests made before this change only saved their batches.
    with sqlite3.connect(path) as conn:
        data = json.loads(conn.execute("SELECT test_data FROM trainer_tests WHERE test_id=?", (created["id"],)).fetchone()[0])
        data.pop("cdcAptitudeExcluded"), data.pop("cdcAptitudeExtraRolls")
        conn.execute("UPDATE trainer_tests SET test_data=? WHERE test_id=?", (json.dumps(data), created["id"]))
    mine = next(test for test in admin.get(listing).json()["tests"] if test["id"] == created["id"])
    assert (mine["batches"], mine["exclude_roll_numbers"], mine["roll_numbers"]) == (["AIML 1"], ["SCHED0002"], ["SCHED0004"])

    # A title-only edit sent back with what the list shows keeps the same students.
    edit = {key: mine[key] for key in ("scheduled_date", "start_time", "end_time", "batches", "roll_numbers",
                                       "exclude_roll_numbers")}
    response = admin.put(f"{listing}/{created['id']}", json={**edit, "title": "Legacy renamed"})
    assert response.status_code == 200, response.text
    with sqlite3.connect(path) as conn:
        rolls = sorted(row[0] for row in conn.execute(
            "SELECT roll_number FROM trainer_test_assignments WHERE test_id=?", (created["id"],)))
    assert rolls == ["SCHED0001", "SCHED0004"]


def test_readiness_flags_unknown_rolls_and_students_without_an_attempt(clients, bank):
    admin, student, path = clients
    ready = f"{OVERVIEW}/readiness"
    body = admin.post(ready, json={"batches": ["AIML 1"], "roll_numbers": ["SCHED0009"]}).json()
    assert body["not_in_roster"] == ["SCHED0009"]
    assert [row["roll_number"] for row in body["no_attempt_yet"]] == ["SCHED0001", "SCHED0002"]
    assert body["no_attempt_yet"][0] == {"roll_number": "SCHED0001", "name": "Synthetic One", "batch": "AIML 1"}
    # SCHED0001 (the test student) takes any test: they drop off the list.
    created = admin.post(TESTS, json=payload(batches=["AIML 1"])).json()
    open_now(path, created["id"])
    start(student, created["id"])
    body = admin.post(ready, json={"batches": ["AIML 1"]}).json()
    assert [row["roll_number"] for row in body["no_attempt_yet"]] == ["SCHED0002"]
