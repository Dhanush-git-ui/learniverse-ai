"""Visiting-college tests: a batch's papers, a roster of present students and one registration link."""
from collections import Counter
from datetime import datetime, timedelta
import json
import sqlite3
from uuid import uuid4

import pytest

from modules.assessment import college_tests
from modules.assessment.scheduled_tests import KOLKATA
from test_cdc_training_tests import open_now
from test_open_registration import _join
from test_scheduled_trainer_tests import ASSESSMENT, PROCTOR_TOKEN, clients, start  # noqa: F401

OVERVIEW = "/api/admin/question-bank/college-tests"
SECTIONS = [{"name": "Quantitative", "minutes": 20}, {"name": "Logical", "minutes": 15},
            {"name": "Verbal", "minutes": 10}, {"name": "Coding", "minutes": 45}]


def mcq(paper: str, section: str, number: int) -> dict:
    return {"row_number": 2, "type": "MCQ", "section": section, "paper": paper, "marks": "1",
            "question": f"Synthetic {paper} {section} {number}?", "options": ["a", "b", "c", "d"], "correct_option": "B"}


def coding(paper: str, number: int) -> dict:
    return {"row_number": 2, "type": "Coding", "section": "Coding", "paper": paper, "marks": "15",
            "question": f"Synthetic {paper} program {number}: print the sum of two numbers.",
            "input_format": "Two integers.", "output_format": "Their sum.",
            "tests": [{"stdin": "1 2", "expected": "3"}, {"stdin": "2 2", "expected": "4"}, {"stdin": "0 0", "expected": "0"}]}


def batch(name: str, papers: list[str], shared_coding: bool) -> dict:
    rows = [mcq(paper, section, n) for paper in papers
            for section, count in (("Quantitative", 3), ("Logical", 2), ("Verbal", 2)) for n in range(count)]
    rows += [coding("", n) for n in range(2)] if shared_coding else [coding(paper, n) for paper in papers for n in range(2)]
    return {"name": name, "papers": papers, "sections": SECTIONS, "questions": rows}


@pytest.fixture
def papers(tmp_path, monkeypatch):
    (tmp_path / college_tests.BANK_FILE).write_text(json.dumps({"college": "Visiting College", "batches": [
        batch("Batch 1", ["1A", "1B"], shared_coding=False), batch("Batch 2", ["1C", "1D"], shared_coding=True)]}),
        encoding="utf-8")
    monkeypatch.setenv("QUESTION_BANK_DIR", str(tmp_path))
    return tmp_path


def payload(**extra) -> dict:
    return {"request_id": str(uuid4()), "batch": "Batch 1",
            "scheduled_date": (datetime.now(KOLKATA).date() + timedelta(days=1)).isoformat(),
            "start_time": "10:00", "end_time": "12:00",
            "students": [{"roll_number": "21 bce-1001", "name": "Asha Rao"}, {"roll_number": "21BCE1002"}], **extra}


def test_overview_shows_each_batch_pattern_without_questions(clients, papers):
    admin, student, _ = clients
    assert student.get(OVERVIEW).status_code == 403
    response = admin.get(OVERVIEW)
    assert response.status_code == 200, response.text
    assert "Synthetic" not in response.text
    body = response.json()
    assert body["college"] == "Visiting College" and body["tests"] == []
    first = body["batches"][0]
    assert first["papers"] == ["1A", "1B"] and first["minutes"] == 90 and first["questions"] == 9
    assert first["total_marks"] == 37
    assert [(s["name"], s["minutes"], s["questions"]) for s in first["sections"]] == [
        ("Quantitative", 20, 3), ("Logical", 15, 2), ("Verbal", 10, 2), ("Coding", 45, 2)]


def test_papers_with_different_shapes_are_refused(papers):
    data = json.loads((papers / college_tests.BANK_FILE).read_text(encoding="utf-8"))
    data["batches"][0]["questions"].pop(0)
    (papers / college_tests.BANK_FILE).write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(Exception) as caught:
        college_tests.college_papers()
    assert "differ" in str(caught.value.detail)


def test_only_listed_students_register_and_each_sits_one_whole_paper(clients, papers):
    admin, _, path = clients
    created = admin.post(OVERVIEW, json=payload())
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["open_registration"] is True and body["student_count"] == 2
    assert body["question_count"] == 9 and body["total_marks"] == 37 and body["duration_minutes"] == 90
    test_id = body["id"]
    open_now(path, test_id)

    # A roll number that is not on the attendance list cannot register.
    _, refused = _join(test_id, roll_number="21BCE9999", email="late@example.edu")
    assert refused.status_code == 403 and "attendance list" in refused.json()["detail"]
    # The admin adds the latecomer; then they can.
    added = admin.post(f"{OVERVIEW}/{test_id}/students", json={"students": [{"roll_number": "21bce9999"}]})
    assert added.status_code == 200 and added.json() == {"added": ["21BCE9999"], "student_count": 3}

    seen_papers = Counter()
    for roll, email in (("21BCE-1001", "asha@example.edu"), ("21BCE9999", "late@example.edu")):
        candidate, joined = _join(test_id, roll_number=roll, email=email)
        assert joined.status_code == 200, joined.text
        key = joined.json()["student"]["roll_number"]
        attempt = start(candidate, test_id, key).json()
        questions = attempt["questions"]
        assert len(questions) == 9
        papers_dealt = {q["question"].split()[1] for q in questions if q["question"].startswith("Synthetic")}
        assert len(papers_dealt) == 1, papers_dealt
        seen_papers.update(papers_dealt)
        assert [s["name"] for s in attempt["sections"]] == ["Quantitative", "Logical", "Verbal", "Coding"]
        # Students can move on with blanks.
        quant = [q for q in questions if q["category"] == "Quantitative"]
        moved = candidate.post(f"{ASSESSMENT}/finish-section", json={
            "attempt_id": attempt["attempt_id"], "proctor_token": PROCTOR_TOKEN, "section": "Quantitative",
            "answers": {quant[0]["id"]: "B"}, "coding_submissions": {}})
        assert moved.status_code == 200, moved.text

    listed = admin.get(OVERVIEW).json()["tests"]
    assert [(t["id"], t["batch"], t["student_count"], t["registered"]) for t in listed] == [(test_id, "Batch 1", 3, 2)]
    with sqlite3.connect(path) as db:
        data = json.loads(db.execute("SELECT test_data FROM trainer_tests WHERE test_id=?", (test_id,)).fetchone()[0])
    assert data["joinRoster"] == {"21BCE-1001": "Asha Rao", "21BCE1002": "", "21BCE9999": ""}


def test_a_batch_with_shared_coding_gives_every_student_both_programs(clients, papers):
    admin, _, path = clients
    created = admin.post(OVERVIEW, json=payload(batch="Batch 2"))
    assert created.status_code == 201, created.text
    test_id = created.json()["id"]
    assert created.json()["question_count"] == 9
    open_now(path, test_id)
    candidate, joined = _join(test_id, roll_number="21BCE1002", email="b@example.edu")
    assert joined.status_code == 200, joined.text
    questions = start(candidate, test_id, joined.json()["student"]["roll_number"]).json()["questions"]
    assert Counter(q["category"] for q in questions) == {"Quantitative": 3, "Logical": 2, "Verbal": 2, "Coding": 2}
    assert len({q["question"].split()[1] for q in questions if q["category"] != "Coding"}) == 1


def test_open_links_without_a_roster_still_take_anyone():
    assert college_tests.allowed_to_join({"openRegistration": True}, "anything")
    assert not college_tests.allowed_to_join({"joinRoster": {"A1": ""}}, "B2")
    assert college_tests.allowed_to_join('{"joinRoster": {"21BCE-1001": ""}}', "21 bce-1001")
