"""Weekly cumulative tests and student-built practice tests, end to end on SQLite."""
from collections import Counter
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import json
import sqlite3
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
import pytest

from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import question_bank_admin
from modules.assessment import questions as assessment_questions
from modules.assessment import weekly_tests
from modules.assessment.scheduled_tests import as_utc
from modules.assessment.weekly_tests import PlanTopic, PlanWeek

ASSESSMENT = "/api/assessment"
WEEKLY = f"{ASSESSMENT}/weekly"
PROCTOR_TOKEN = str(uuid4())
IST = ZoneInfo("Asia/Kolkata")
STUDENT, CLASSMATE, OUTSIDER = "WEEK00001", "WEEK00002", "WEEK00003"

# Two topics a week, eight questions a topic: enough for every quota in these tests.
TOPICS = {
    1: ["Percentages", "Averages"],
    2: ["Ratios", "Time and Work"],
    3: ["Syllogisms", "Blood Relations"],
    4: ["Puzzles", "Series"],
    5: ["Reading Comprehension", "Spotting Errors"],
}


def bank(per_topic=8):
    return [
        {"id": f"q-{week}-{topic}-{n}".replace(" ", "_"), "category": "Placement", "topic": topic,
         "difficulty": "Easy", "question": f"Week {week} {topic} question {n}?",
         "options": ["Alpha", "Bravo", "Charlie", "Delta"], "correct_option": "B", "marks": 1}
        for week, topics in TOPICS.items() for topic in topics for n in range(per_topic)
    ]


def plan_weeks():
    return [{"week": week, "title": f"Week {week} block",
             "topics": [{"name": topic, "category": "Placement"} for topic in topics]}
            for week, topics in TOPICS.items()]


def client(user_id, role="student"):
    return TestClient(app, headers={"Authorization": f"Bearer {create_access_token(user_id, role=role)}"})


@pytest.fixture
def env(tmp_path, monkeypatch):
    path = tmp_path / "assessment.db"
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(path))
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", True)
    monkeypatch.setattr(question_bank_admin, "_schema_ready", False)
    monkeypatch.setattr(assessment_candidates, "_get_roster", lambda: [])
    pool = bank()
    monkeypatch.setattr(assessment_questions, "_get_all_questions_cached", lambda cur=None: pool)
    assessment_db._init_sqlite_db()
    with sqlite3.connect(path) as db:
        db.executemany("INSERT INTO student_cohort_memberships VALUES (?, ?, ?, ?)",
                       [(STUDENT, "3rd Year", "CSE", "A"), (CLASSMATE, "3rd Year", "CSE", "A")])
    return client("weekly-admin", "admin"), path


def set_up_plan(admin, week1: date, opens="SAT 09:00", closes="SUN 21:00"):
    response = admin.put(f"{WEEKLY}/admin/calendars/hitam-2026", json={
        "name": "HITAM 2026-27", "timezone": "Asia/Kolkata", "week1_starts_on": week1.isoformat(),
        "window_opens": opens, "window_closes": closes,
    })
    assert response.status_code == 200, response.text
    response = admin.put(f"{WEEKLY}/admin/plans/placement-core", json={
        "title": "Placement core", "calendar_id": "hitam-2026", "weeks": plan_weeks(),
    })
    assert response.status_code == 200, response.text
    response = admin.put(f"{WEEKLY}/admin/plans/placement-core/students",
                         json={"roll_numbers": [STUDENT, CLASSMATE.lower()]})
    assert response.status_code == 200 and response.json()["assigned"] == 2


def week4_now_calendar(admin):
    """A calendar on which today is in week 4 and the window is open all week."""
    today = datetime.now(IST).date()
    week1 = today - timedelta(days=today.weekday() + 21)
    set_up_plan(admin, week1, opens="MON 00:00", closes="SUN 23:59")


def start(student, test_id, attempt_id=None):
    return student.post(f"{ASSESSMENT}/start", json={
        "trainer_test_id": test_id, "roll_number": STUDENT, "attempt_id": attempt_id or str(uuid4()),
        "proctor_token": PROCTOR_TOKEN,
    })


def saved_questions(path, attempt_id):
    with sqlite3.connect(path) as db:
        raw = db.execute("SELECT questions FROM test_sessions WHERE session_id=?", (attempt_id,)).fetchone()[0]
    return json.loads(raw)


# ── Calendar and selection ──────────────────────────────────────────────────

CALENDAR = {"timezone": "Asia/Kolkata", "week1_starts_on": "2026-11-16",
            "window_opens": "SAT 09:00", "window_closes": "SUN 21:00"}


def test_calendar_weeks_and_weekend_window_use_the_institution_timezone():
    # Saturday 12 Dec 2026, 10:00 IST is in week 4.
    saturday = datetime(2026, 12, 12, 10, 0, tzinfo=IST)
    assert weekly_tests.current_week(CALENDAR, saturday) == 4
    # 00:30 IST on Monday 16 Nov is still Sunday in UTC, but week 1 in Hyderabad.
    assert weekly_tests.current_week(CALENDAR, datetime(2026, 11, 15, 19, 0, tzinfo=timezone.utc)) == 1
    assert weekly_tests.current_week(CALENDAR, datetime(2026, 11, 15, 12, 0, tzinfo=timezone.utc)) == 0
    opens, closes = weekly_tests.weekend_window(CALENDAR, 4)
    assert opens == datetime(2026, 12, 12, 9, 0, tzinfo=IST)
    assert closes == datetime(2026, 12, 13, 21, 0, tzinfo=IST)


def test_scheduled_selection_covers_every_week_and_weights_the_current_week():
    weeks = [PlanWeek(**w) for w in plan_weeks()[:4]]
    selection = weekly_tests.select_questions(weeks, bank(), current=4, seed="w4")
    assert selection["problems"] == []
    per_week = Counter(q["week"] for q in selection["questions"])
    assert set(per_week) == {1, 2, 3, 4}
    assert all(per_week[4] > per_week[w] for w in (1, 2, 3))
    ids = [q["id"] for q in selection["questions"]]
    assert len(ids) == len(set(ids)) == selection["question_count"]
    covered = {(q["week"], q["topic"]) for q in selection["questions"]}
    assert covered == {(w, t) for w in range(1, 5) for t in TOPICS[w]}
    assert [w["week"] for w in selection["weeks"]] == [1, 2, 3, 4]


def test_selection_never_repeats_a_question_shared_by_two_weeks():
    shared = PlanTopic(name="Percentages", category="Placement")
    weeks = [PlanWeek(week=1, topics=[shared]), PlanWeek(week=2, topics=[shared])]
    selection = weekly_tests.select_questions(weeks, bank(per_topic=12), current=None, seed="x")
    ids = [q["id"] for q in selection["questions"]]
    assert len(ids) == len(set(ids)) == 10
    # With 8 questions the second week cannot be filled without repeating, so it is named.
    problems = weekly_tests.select_questions(weeks, bank(), current=None, seed="x")["problems"]
    assert problems == [{"week": 2, "message":
                         "Week 2 needs 5 questions but the bank has only 3 for its topics (Percentages)."}]


def test_too_few_questions_names_the_week_before_any_test_is_built():
    weeks = [PlanWeek(**w) for w in plan_weeks()[:3]]
    thin = [q for q in bank() if not q["id"].startswith("q-3-Syllogisms")
            and not (q["id"].startswith("q-3-Blood") and not q["id"].endswith("-0"))]
    selection = weekly_tests.select_questions(weeks, thin, current=None, seed="x")
    assert selection["questions"] == []
    messages = [p["message"] for p in selection["problems"]]
    assert all(p["week"] == 3 for p in selection["problems"])
    assert any("no questions for “Syllogisms”" in m for m in messages)
    weeks[2].topics = weeks[2].topics[1:]
    messages = [p["message"] for p in weekly_tests.select_questions(weeks, thin, current=None, seed="x")["problems"]]
    assert messages == ["Week 3 needs 5 questions but the bank has only 1 for its topics (Blood Relations)."]


def test_overlapping_bank_topics_still_give_every_plan_topic_a_question():
    # "Mixed" draws on both bank topics; "Narrow" has a single question that "Mixed" could also take.
    pool = [{"id": f"m{n}", "category": "Placement", "topic": "Mixed", "difficulty": "Easy",
             "question": f"Mixed {n}?", "options": ["A", "B", "C", "D"], "correct_option": "A", "marks": 1}
            for n in range(4)]
    pool.append({**pool[0], "id": "n0", "topic": "Narrow", "question": "Narrow?"})
    week = PlanWeek(week=1, topics=[
        PlanTopic(name="Mixed", category="Placement", bank_topics=["Mixed", "Narrow"]),
        PlanTopic(name="Narrow", category="Placement", bank_topics=["Narrow"]),
    ])
    for seed in range(40):
        selection = weekly_tests.select_questions([week], pool, current=None, seed=str(seed))
        assert selection["problems"] == []
        assert {q["topic"] for q in selection["questions"]} == {"Mixed", "Narrow"}
        assert next(q["id"] for q in selection["questions"] if q["topic"] == "Narrow") == "n0"


def test_coverage_uses_a_full_matching_when_topics_share_several_questions():
    # Candidates per topic: {b,d,e}, {e,g}, {c,d}, {b,d}. Only d,e,c,b (or similar) covers all four.
    pool = [{"id": qid, "category": "Placement", "topic": f"bank-{qid}", "difficulty": "Easy",
             "question": f"{qid}?", "options": ["A", "B", "C", "D"], "correct_option": "A", "marks": 1}
            for qid in "bcdeg"]
    week = PlanWeek(week=1, topics=[
        PlanTopic(name=name, category="Placement", bank_topics=[f"bank-{q}" for q in ids])
        for name, ids in (("One", "bde"), ("Two", "eg"), ("Three", "cd"), ("Four", "bd"))
    ])
    for seed in range(300):
        selection = weekly_tests.select_questions([week], pool, current=None, seed=str(seed))
        assert selection["problems"] == []
        assert {q["topic"] for q in selection["questions"]} == {"One", "Two", "Three", "Four"}
    assert weekly_tests.select_questions([week], pool, current=None, seed="1677")["problems"] == []


def test_a_topic_whose_questions_all_belong_to_others_is_named():
    pool = [{"id": "x", "category": "Placement", "topic": "bank-x", "difficulty": "Easy", "question": "x?",
             "options": ["A", "B", "C", "D"], "correct_option": "A", "marks": 1}]
    pool += [{**pool[0], "id": f"y{n}", "topic": "bank-y", "question": f"y{n}?"} for n in range(5)]
    week = PlanWeek(week=1, topics=[
        PlanTopic(name="First", category="Placement", bank_topics=["bank-x"]),
        PlanTopic(name="Second", category="Placement", bank_topics=["bank-x"]),
        PlanTopic(name="Third", category="Placement", bank_topics=["bank-y"]),
    ])
    messages = [p["message"] for p in weekly_tests.select_questions([week], pool, current=None, seed="s")["problems"]]
    assert len(messages) == 1 and "has no question of its own" in messages[0]


def test_student_release_leaves_the_commit_to_the_request(monkeypatch):
    # The test list runs this inside a savepoint; a commit there would end the savepoint's
    # transaction and break the request on PostgreSQL.
    calls = []
    monkeypatch.setattr(weekly_tests, "plan_for_student", lambda db, roll: ({"plan_id": "p"}, {"timezone": "UTC"}))
    monkeypatch.setattr(weekly_tests, "release_plan", lambda *args, **kwargs: calls.append(kwargs))
    weekly_tests.release_for_student(object(), "WEEK00001", datetime.now(timezone.utc))
    assert calls == [{"rolls": ["WEEK00001"], "commit": False}]


# ── Scheduled weekend test ──────────────────────────────────────────────────

def test_week_4_weekend_release_covers_weeks_1_to_4_once(env):
    admin, path = env
    set_up_plan(admin, date(2026, 11, 16))
    saturday = datetime(2026, 12, 12, 10, 0, tzinfo=IST)
    with contextmanager(assessment_db.get_db_cursor)() as db:
        first = weekly_tests.release_due_tests(db, saturday)
        again = weekly_tests.release_due_tests(db, saturday + timedelta(hours=3))
    assert first == [{"plan_id": "placement-core", "status": "released", "week": 4,
                      "test_id": "scheduled-weekly-placement-core-w4"}]
    assert again[0]["status"] == "exists"
    with sqlite3.connect(path) as db:
        db.row_factory = sqlite3.Row
        assert db.execute("SELECT COUNT(*) FROM trainer_tests").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM trainer_test_assignments").fetchone()[0] == 2
        test = db.execute("SELECT * FROM trainer_tests").fetchone()
        schedule = db.execute("SELECT * FROM trainer_test_schedules").fetchone()
    weekly = json.loads(test["test_data"])["weekly"]
    assert [w["week"] for w in weekly["weeks"]] == [1, 2, 3, 4]
    assert weekly["weeks"][3]["topics"] == TOPICS[4]
    questions = json.loads(schedule["questions"])
    assert {q["category"] for q in questions} == {"Week 1", "Week 2", "Week 3", "Week 4"}
    assert test["total_time"] == weekly_tests.select_questions(
        [PlanWeek(**w) for w in plan_weeks()[:4]], bank(), current=4, seed="")["duration_minutes"]
    assert as_utc(schedule["starts_at"]) == datetime(2026, 12, 12, 9, 0, tzinfo=IST)


def test_weekly_test_listed_started_resumed_and_scored_per_week(env):
    admin, path = env
    week4_now_calendar(admin)
    student = client(STUDENT)
    outsider = client(OUTSIDER)
    items = student.get(f"{ASSESSMENT}/published-tests").json()["items"]
    assert [item["test_id"] for item in items] == ["scheduled-weekly-placement-core-w4"]
    card = items[0]
    assert card["status"] == "Live" and card["title"] == "Week 4 cumulative test"
    assert [w["week"] for w in card["weekly"]["weeks"]] == [1, 2, 3, 4]
    assert card["weekly"]["timezone"] == "Asia/Kolkata"
    # Listing again, and the release job, do not add a second test.
    student.get(f"{ASSESSMENT}/published-tests")
    assert admin.post(f"{WEEKLY}/admin/release").json()["results"][0]["status"] == "exists"
    assert outsider.get(f"{ASSESSMENT}/published-tests").json()["items"] == []

    test_id = card["test_id"]
    assert start(outsider, test_id).status_code in (403, 404)
    first = start(student, test_id)
    assert first.status_code == 200, first.text
    attempt = first.json()
    assert len(attempt["questions"]) == card["question_count"]
    resumed = start(student, test_id).json()
    assert resumed["attempt_id"] == attempt["attempt_id"] and resumed["questions"] == attempt["questions"]

    questions = saved_questions(path, attempt["attempt_id"])
    # Right in weeks 1-3, wrong in week 4.
    answers = {q["id"]: (q["correct_option"] if q["week"] < 4 else "ABCD".replace(q["correct_option"], "")[0])
               for q in questions}
    result = student.post(f"{ASSESSMENT}/submit", json={"attempt_id": attempt["attempt_id"], "answers": answers, "proctor_token": PROCTOR_TOKEN}).json()
    assert result["weekly_assessment"] is True
    week4 = sum(q["week"] == 4 for q in questions)
    assert result["score"]["total"] == len(questions) - week4
    assert result["score"]["max_marks"] == len(questions)
    breakdown = {w["week"]: w for w in result["weeks"]}
    assert breakdown[4]["correct"] == 0 and breakdown[1]["percentage"] == 100.0
    assert {(t["week"], t["topic"]) for t in result["revise_topics"]} == {(4, "Puzzles"), (4, "Series")}
    assert student.get(f"{WEEKLY}/results/{test_id}").json()["weeks"] == result["weeks"]
    assert outsider.get(f"{WEEKLY}/results/{test_id}").status_code == 404


# ── Practice tests ──────────────────────────────────────────────────────────

def test_practice_on_weeks_1_and_3_is_separate_from_the_scheduled_test(env):
    admin, path = env
    week4_now_calendar(admin)
    student = client(STUDENT)
    plan = student.get(f"{WEEKLY}/plan").json()
    assert plan["plan"]["current_week"] == 4
    assert [w["week"] for w in plan["released_weeks"]] == [1, 2, 3, 4]
    assert plan["released_weeks"][2]["topics"] == TOPICS[3]

    unreleased = student.post(f"{WEEKLY}/practice/preview", json={"weeks": [1, 5]})
    assert unreleased.status_code == 422 and "Week 5" in unreleased.json()["detail"]
    preview = student.post(f"{WEEKLY}/practice/preview", json={"weeks": [3, 1, 3]}).json()
    assert [w["week"] for w in preview["weeks"]] == [1, 3]
    assert preview["problems"] == [] and preview["question_count"] == 10

    request_id = str(uuid4())
    created = student.post(f"{WEEKLY}/practice", json={"weeks": [1, 3], "request_id": request_id})
    assert created.status_code == 201, created.text
    test_id = created.json()["test_id"]
    assert student.post(f"{WEEKLY}/practice", json={"weeks": [1, 3], "request_id": request_id}).json()["test_id"] == test_id
    # Practice stays out of the scheduled list and away from other students.
    listed = [item["test_id"] for item in student.get(f"{ASSESSMENT}/published-tests").json()["items"]]
    assert listed == ["scheduled-weekly-placement-core-w4"]
    classmate = client(CLASSMATE)
    assert classmate.get(f"{WEEKLY}/practice").json()["items"] == []
    assert classmate.post(f"{ASSESSMENT}/start", json={
        "trainer_test_id": test_id, "roll_number": CLASSMATE, "attempt_id": str(uuid4()),
        "proctor_token": PROCTOR_TOKEN}).status_code == 404

    attempt = start(student, test_id).json()
    questions = saved_questions(path, attempt["attempt_id"])
    assert {q["category"] for q in questions} == {"Week 1", "Week 3"}
    assert {q["topic"] for q in questions} == set(TOPICS[1] + TOPICS[3])
    assert len({q["id"] for q in questions}) == len(questions) == 10
    assert start(student, test_id).json()["questions"] == attempt["questions"]
    answers = {q["id"]: q["correct_option"] for q in questions if q["week"] == 1}
    result = student.post(f"{ASSESSMENT}/submit", json={"attempt_id": attempt["attempt_id"], "answers": answers, "proctor_token": PROCTOR_TOKEN}).json()
    assert result["score"]["total"] == 5 and result["score"]["max_marks"] == 10
    assert [(w["week"], w["correct"]) for w in result["weeks"]] == [(1, 5), (3, 0)]
    assert {t["topic"] for t in result["revise_topics"]} == set(TOPICS[3])

    history = student.get(f"{WEEKLY}/practice").json()["items"]
    assert len(history) == 1 and history[0]["status"] == "Submitted" and history[0]["weeks"] == [1, 3]
    assert history[0]["result"]["score"]["total"] == 5
    # The scheduled test is untouched: still open, no attempt, no result.
    weekly = student.get(f"{ASSESSMENT}/published-tests").json()["items"][0]
    assert weekly["submitted"] is False
    assert student.get(f"{WEEKLY}/results/{weekly['test_id']}").status_code == 404

    # A second practice gets its own history entry.
    second = student.post(f"{WEEKLY}/practice", json={"weeks": [1, 2, 3, 4]})
    assert second.status_code == 201 and second.json()["test_id"] != test_id
    assert len(student.get(f"{WEEKLY}/practice").json()["items"]) == 2


def test_plan_access_is_checked_on_the_server(env):
    admin, _ = env
    week4_now_calendar(admin)
    assert client(OUTSIDER).get(f"{WEEKLY}/plan").status_code == 404
    assert client(OUTSIDER).post(f"{WEEKLY}/practice", json={"weeks": [1]}).status_code == 404
    assert admin.get(f"{WEEKLY}/plan").status_code == 403
    assert client(STUDENT).put(f"{WEEKLY}/admin/plans/placement-core/students",
                               json={"roll_numbers": [OUTSIDER]}).status_code == 403
    assert client(STUDENT).post(f"{WEEKLY}/admin/release").status_code == 403


def test_admin_cannot_save_a_plan_whose_week_lacks_questions(env, monkeypatch):
    admin, _ = env
    set_up_plan(admin, date(2026, 11, 16))
    weeks = plan_weeks()
    weeks[1]["topics"].append({"name": "Probability", "category": "Placement"})
    response = admin.put(f"{WEEKLY}/admin/plans/placement-core",
                         json={"title": "Placement core", "calendar_id": "hitam-2026", "weeks": weeks})
    assert response.status_code == 422
    assert response.json()["detail"]["problems"] == [
        {"week": 2, "message": "Week 2: the question bank has no questions for “Probability”."}]


def test_only_approved_bank_questions_reach_weekly_tests(env):
    _, path = env
    with sqlite3.connect(path) as connection:
        connection.row_factory = sqlite3.Row
        db = assessment_db.SQLiteCursorAdapter(connection)
        question_bank_admin.ensure_question_bank_schema(db)
        assert len(assessment_questions.approved_question_pool(db)) == len(bank())

        for question, status in zip(bank(), ("Approved", "Pending Review", "Rejected")):
            db.execute(
                "INSERT INTO questions (id, category, topic, difficulty, question, options, correct_option, review_status) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                (question["id"], question["category"], question["topic"], question["difficulty"],
                 question["question"], json.dumps(question["options"]), question["correct_option"], status))
        assert [q["id"] for q in assessment_questions.approved_question_pool(db)] == [bank()[0]["id"]]

        # Nothing approved means nothing to use, not a fall back to unreviewed questions.
        db.execute("UPDATE questions SET review_status='Pending Review'")
        assert assessment_questions.approved_question_pool(db) == []
