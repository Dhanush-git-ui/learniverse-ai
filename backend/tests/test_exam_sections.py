"""Negative marking, all-or-nothing coding and a timer on each section of an uploaded test."""
import csv
from datetime import datetime, timedelta, timezone
import sqlite3

from config import settings
from modules.assessment import coding_grader
from modules.assessment.api import _keep_closed_sections, _score_coding_submission, _section_windows
from modules.assessment.assessment_workbooks import WorkbookQuestion, question_errors
from test_scheduled_trainer_tests import (  # noqa: F401 - pytest fixture
    ASSESSMENT, BANK, PROCTOR_TOKEN, as_payload, clients, published, start,
)


def _row(number, section):
    return WorkbookQuestion(row_number=number, question=f"Question {number}", options=["1", "2", "3", "4"],
                            correct_option="A", section=section)


def test_a_section_column_must_be_complete_and_not_reserved():
    assert question_errors([_row(2, "Verbal"), _row(3, "Verbal")]) == [[], []]
    assert question_errors([_row(2, ""), _row(3, "")]) == [[], []]
    assert question_errors([_row(2, "Verbal"), _row(3, "")])[1]
    assert question_errors([_row(2, "Coding")])[0]


def test_coding_marks_are_all_or_nothing_when_the_test_says_so():
    grade = {"code": "x", "passed_cases": 5, "total_cases": 6}
    assert _score_coding_submission({}, grade, 20, True)[4] == 0.0
    assert _score_coding_submission({}, {**grade, "passed_cases": 6}, 20, True)[4] == 20.0
    assert _score_coding_submission({}, grade, 12)[4] == 10.0


def _session(started_minutes_ago):
    return {
        "start_time": datetime.now(timezone.utc) - timedelta(minutes=started_minutes_ago),
        "questions": [{"id": "q1", "category": "Quant", "section_minutes": 10},
                      {"id": "q2", "category": "Verbal", "section_minutes": 5},
                      {"id": "c1", "category": "Coding", "section_minutes": 15}],
        "answers": {"q1": "A"}, "coding_submissions": {},
    }


def test_sections_run_one_after_another():
    names = [(name, (closes - opens).seconds // 60) for name, opens, closes in _section_windows(_session(0))]
    assert names == [("Quant", 10), ("Verbal", 5), ("Coding", 15)]
    assert _section_windows({"start_time": datetime.now(timezone.utc), "questions": [{"id": "q", "category": "Quant"}]}) == []


def test_only_the_open_section_can_be_changed():
    sent = {"q1": "B", "q2": "C"}
    code = {"c1": {"code": "print(1)"}}
    # During the first section: later sections cannot be filled in yet.
    assert _keep_closed_sections(_session(2), sent, code) == ({"q1": "B"}, {})
    # During the second: the first keeps what was saved.
    assert _keep_closed_sections(_session(12), sent, code) == ({"q1": "A", "q2": "C"}, {})
    # Clearing a closed answer does not remove it.
    assert _keep_closed_sections(_session(12), {}, {}) == ({"q1": "A"}, {})
    assert _keep_closed_sections(_session(20), sent, code) == ({"q1": "A"}, code)


def test_sectioned_paper_with_negative_marking_end_to_end(clients, monkeypatch):
    admin, student, path = clients
    monkeypatch.setattr(settings, "SCHEDULED_TEST_CODING_QUESTIONS", 2)
    monkeypatch.setattr(coding_grader, "grade_code", lambda code, *_: (6, 6) if code == "solved" else (5, 6))
    rows = [{"row_number": n, "question": f"Question {n}", "options": [f"{n}a", f"{n}b", f"{n}c", f"{n}d"],
             "correct_option": "A", "section": section}
            for n, section in enumerate(["Quant", "Quant", "Quant", "Verbal", "Verbal"], start=2)]
    payload = {**as_payload(rows), "marks_per_question": "1", "negative_marks": "0.25",
               "coding_marks_per_question": 20, "duration_minutes": 30,
               "section_minutes": {"Quant": 10, "Verbal": 5, "Coding": 15}}
    assert admin.post(BANK, json={**payload, "section_minutes": {"Quant": 10, "Verbal": 5}}).status_code == 422
    assert admin.post(BANK, json={**payload, "duration_minutes": 40}).status_code == 422
    created = admin.post(BANK, json=payload)
    assert created.status_code == 201, created.text
    test_id = created.json()["id"]
    card = published(student)[0]
    assert card["negative_marks"] == 0.25 and card["total_score"] == 45
    assert [(s["name"], s["minutes"]) for s in card["sections"]] == [("Quant", 10), ("Verbal", 5), ("Coding", 15)]

    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(minutes=60)).isoformat(), test_id))
    attempt = start(student, test_id).json()
    assert [s["name"] for s in attempt["sections"]] == ["Quant", "Verbal", "Coding"]
    questions = attempt["questions"]
    assert [q["category"] for q in questions] == ["Quant"] * 3 + ["Verbal"] * 2 + ["Coding"] * 2
    assert all("correct_option" not in q for q in questions)
    # Options are shuffled, so pick by text: "<row>a" is always the correct one.
    pick = lambda q, text_end: "ABCD"[next(i for i, option in enumerate(q["options"]) if option.endswith(text_end))]
    quant, verbal, code = questions[:3], questions[3:5], questions[5:]
    base = {"attempt_id": attempt["attempt_id"], "proctor_token": PROCTOR_TOKEN}

    def minutes_in(minutes):
        with sqlite3.connect(path) as db:
            db.execute("UPDATE test_sessions SET start_time=? WHERE session_id=?",
                       ((datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat(), attempt["attempt_id"]))

    def save(answers):
        response = student.post(f"{ASSESSMENT}/autosave", json={**base, "answers": answers, "coding_submissions": {}})
        assert response.status_code == 200, response.text

    def grade(question, source):
        return student.post(f"{ASSESSMENT}/grade-code",
                            json={**base, "question_id": question["id"], "code": source, "language": "python"})

    assert grade(code[0], "solved").status_code == 409
    # A broken camera is noted for the admin and never counts towards the three violations.
    for _ in range(4):
        noted = student.post(f"{ASSESSMENT}/log-violation",
                             json={**base, "violation_type": "no_camera", "details": "no camera"})
        assert noted.status_code == 200 and noted.json()["violation_count"] == 0, noted.text
        assert not noted.json()["disqualified"]
    # Camera disconnects, a missing face and the mouse leaving the window are not violations either.
    for kind in ("camera_disconnected", "face_missing", "pointer_left_window"):
        ignored = student.post(f"{ASSESSMENT}/log-violation",
                               json={**base, "violation_type": kind, "details": kind})
        assert ignored.status_code == 200 and ignored.json()["violation_count"] == 0, ignored.text
    # Quant: two right, one wrong.
    answers = {quant[0]["id"]: pick(quant[0], "a"), quant[1]["id"]: pick(quant[1], "a"),
               quant[2]["id"]: pick(quant[2], "b")}
    save(answers)
    # Verbal: one wrong, one left blank. Changing a Quant answer now has no effect.
    minutes_in(12)
    save({**answers, quant[2]["id"]: pick(quant[2], "a"), verbal[0]["id"]: pick(verbal[0], "c")})
    minutes_in(16)
    assert grade(code[0], "solved").status_code == 200
    assert grade(code[1], "nearly").status_code == 200
    done = student.post(f"{ASSESSMENT}/submit", json={**base, "answers": {}, "coding_submissions": {}})
    assert done.status_code == 200, done.text

    sheet = list(csv.reader(admin.get(f"{ASSESSMENT}/admin/export", params={"test_id": test_id})
                            .text.lstrip("﻿").splitlines()))
    row = next(dict(zip(sheet[0], line)) for line in sheet[1:] if line[1] == "SCHED0001")
    # Quant 2 - 0.25 = 1.75, Verbal -0.25, coding 20 for the solved question and 0 for 5 of 6 cases.
    assert float(row["Quant Marks"]) == 1.75 and float(row["Verbal Marks"]) == -0.25
    assert float(row["MCQ Marks"]) == 1.5 and float(row["Coding Marks"]) == 20
    assert float(row["Total Marks"]) == 21.5 and float(row["Max Marks"]) == 45
    assert row["Camera"] == "No camera" and row["Violations"] == "0" and row["Result"] == "Submitted"
