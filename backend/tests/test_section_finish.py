"""Finishing a timed section early: the next section opens at once with its full time."""
from datetime import datetime, timedelta, timezone
import sqlite3

from config import settings
from modules.assessment import coding_grader
from modules.assessment.api import _keep_closed_sections, _section_windows
from test_scheduled_trainer_tests import (  # noqa: F401 - pytest fixture
    ASSESSMENT, BANK, PROCTOR_TOKEN, as_payload, clients, published, start,
)

GEC_MINUTES = {"Quantitative Aptitude": 20, "Logical Reasoning": 12, "Verbal": 8, "Coding": 40}


def _session(started_minutes_ago, finished=None):
    now = datetime.now(timezone.utc)
    return {
        "start_time": now - timedelta(minutes=started_minutes_ago),
        "questions": [{"id": "q1", "category": "Quant", "section_minutes": 10},
                      {"id": "q2", "category": "Verbal", "section_minutes": 5},
                      {"id": "c1", "category": "Coding", "section_minutes": 15}],
        "answers": {"q1": "A"}, "coding_submissions": {},
        "section_finished": {name: (now - timedelta(minutes=ago)).isoformat() for name, ago in (finished or {}).items()},
    }


def test_finishing_early_moves_the_next_sections_forward_with_their_full_time():
    # Started 6 minutes ago, finished Quant 2 minutes ago (after 4 of its 10 minutes).
    windows = _section_windows(_session(6, {"Quant": 2}))
    lengths = [(name, round((closes - opens).total_seconds() / 60)) for name, opens, closes in windows]
    assert lengths == [("Quant", 4), ("Verbal", 5), ("Coding", 15)]
    assert windows[1][1] == windows[0][2]


def test_a_finished_section_is_locked_immediately():
    # Without the early finish, the save grace would still accept Quant answers.
    sent = {"q1": "B", "q2": "C"}
    assert _keep_closed_sections(_session(6, {"Quant": 0}), sent, {}) == ({"q1": "A", "q2": "C"}, {})


def test_gec_paper_students_move_on_when_a_section_is_complete(clients, monkeypatch):
    admin, student, path = clients
    monkeypatch.setattr(settings, "SCHEDULED_TEST_CODING_QUESTIONS", 2)
    monkeypatch.setattr(coding_grader, "grade_code", lambda *_: (6, 6))
    sections = ["Quantitative Aptitude"] * 3 + ["Logical Reasoning"] * 2 + ["Verbal"] * 2
    rows = [{"row_number": n, "question": f"Question {n}", "options": [f"{n}a", f"{n}b", f"{n}c", f"{n}d"],
             "correct_option": "A", "section": section}
            for n, section in enumerate(sections, start=2)]
    payload = {**as_payload(rows), "title": "GEC Placement Test", "end_time": "12:00",
               "marks_per_question": "1", "coding_marks_per_question": 20,
               "duration_minutes": 80, "section_minutes": GEC_MINUTES}
    created = admin.post(BANK, json=payload)
    assert created.status_code == 201, created.text
    test_id = created.json()["id"]
    card = published(student)[0]
    assert [(s["name"], s["minutes"]) for s in card["sections"]] == list(GEC_MINUTES.items())

    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(minutes=120)).isoformat(), test_id))
    attempt = start(student, test_id).json()
    questions = attempt["questions"]
    quant = [q for q in questions if q["category"] == "Quantitative Aptitude"]
    logical = [q for q in questions if q["category"] == "Logical Reasoning"]
    base = {"attempt_id": attempt["attempt_id"], "proctor_token": PROCTOR_TOKEN, "coding_submissions": {}}
    first_deadline = datetime.fromisoformat(attempt["deadline_at"])

    def finish(section, answers):
        return student.post(f"{ASSESSMENT}/finish-section", json={**base, "section": section, "answers": answers})

    # Not every Quant question answered: the student stays in Quant.
    partial = {quant[0]["id"]: "A", quant[1]["id"]: "B"}
    blocked = finish("Quantitative Aptitude", partial)
    assert blocked.status_code == 409 and "1 left" in blocked.json()["detail"]
    # Only the open section can be finished, and never the last one.
    assert finish("Logical Reasoning", partial).status_code == 409
    assert finish("Coding", partial).status_code == 409

    answers = {**partial, quant[2]["id"]: "C"}
    moved = finish("Quantitative Aptitude", answers)
    assert moved.status_code == 200, moved.text
    body = moved.json()
    clock = {s["name"]: s for s in body["sections"]}
    assert clock["Quantitative Aptitude"]["closes_in"] <= 0
    # Logical Reasoning is open now, with its full 12 minutes.
    assert clock["Logical Reasoning"]["opens_in"] <= 0
    assert 11.9 * 60 < clock["Logical Reasoning"]["closes_in"] <= 12 * 60
    # The time saved comes off the end of the test (about 20 of the 80 minutes).
    new_deadline = datetime.fromisoformat(body["deadline_at"])
    assert timedelta(minutes=19) < first_deadline - new_deadline <= timedelta(minutes=20)

    # Quant is closed: a changed answer is ignored.
    saved = student.post(f"{ASSESSMENT}/autosave", json={
        **base, "draft_revision": body["draft_revision"],
        "answers": {**answers, quant[0]["id"]: "D", logical[0]["id"]: "A"}})
    assert saved.status_code == 200, saved.text
    with sqlite3.connect(path) as db:
        stored = db.execute("SELECT answers FROM test_sessions WHERE session_id=?",
                            (attempt["attempt_id"],)).fetchone()[0]
    assert f'"{quant[0]["id"]}": "A"' in stored and f'"{logical[0]["id"]}": "A"' in stored

    # Reopening the attempt shows the same, shifted clock.
    resumed = student.post(f"{ASSESSMENT}/resume", json={"attempt_id": attempt["attempt_id"],
                                                         "proctor_token": PROCTOR_TOKEN, "user_id": "SCHED0001"})
    assert resumed.status_code == 200, resumed.text
    names_open = [s["name"] for s in resumed.json()["sections"] if s["opens_in"] <= 0 < s["closes_in"]]
    assert names_open == ["Logical Reasoning"]
