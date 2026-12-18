"""Exercise workbook publication and the existing runner with isolated data."""
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
import pytest

from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import api, question_bank_admin
from modules.assessment.scheduled_tests import KOLKATA
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import submit as assessment_submit


BANK = "/api/admin/question-bank/custom-tests"
ASSESSMENT = "/api/assessment"
PROCTOR_TOKEN = str(uuid4())
COHORTS = [
    ("SCHED0001", "3rd Year", "CSE", "A"),
    ("SCHED0002", "3rd Year", "CSE", "B"),
    ("SCHED0003", "3rd Year", "ECE", "A"),
    ("SCHED0004", "2nd Year", "CSE", "A"),
    ("SCHED0005", "3rd Year", "ECE", "B"),
]


def client(user_id, role="student"):
    return TestClient(app, headers={"Authorization": f"Bearer {create_access_token(user_id, role=role)}"})


@pytest.fixture
def clients(tmp_path, monkeypatch):
    path = tmp_path / "assessment.db"
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(path))
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", True)
    monkeypatch.setattr(question_bank_admin, "_schema_ready", False)
    monkeypatch.setattr(assessment_candidates, "_get_roster", lambda: [])
    assessment_db._init_sqlite_db()
    with sqlite3.connect(path) as db:
        db.executemany("INSERT INTO student_cohort_memberships VALUES (?, ?, ?, ?)", COHORTS)
    return client("test-admin", "admin"), client("SCHED0001"), path


def as_payload(rows):
    return {
        "request_id": str(uuid4()),
        "title": "Upload-only demo",
        "description": "Synthetic cohort assessment",
        "academic_year": "3rd Year",
        "groups": [{"department": "CSE", "section": "A"}, {"department": "ECE", "section": "B"}],
        "scheduled_date": (datetime.now(KOLKATA).date() + timedelta(days=1)).isoformat(),
        "start_time": "10:00",
        "end_time": "11:00",
        "duration_minutes": 15,
        "marks_per_question": "2.50",
        "shuffle_questions": True,
        "shuffle_options": True,
        "questions": rows,
    }


def start(student, test_id, roll="SCHED0001", attempt_id=None):
    return student.post(f"{ASSESSMENT}/start", json={
        "trainer_test_id": test_id, "roll_number": roll, "attempt_id": attempt_id or str(uuid4()),
        "proctor_token": PROCTOR_TOKEN,
    })


def published(student):
    response = student.get(f"{ASSESSMENT}/published-tests")
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_template_workbook_errors_and_server_validation(clients):
    admin, student, _ = clients
    assert student.get(f"{BANK}/template").status_code == 403
    assert student.get(f"{BANK}/audiences").status_code == 403
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(("Question", "Option A", "Option B", "Option C", "Option D", "Correct Option"))
    sheet.append(("  Repeat me  ", "One", "Two", "Three", "Four", "B"))
    sheet.append(("repeat   me", "One", None, "Three", "Four", "E"))
    sheet.append(("Formula row", "One", "=1+1", "Three", "Four", "B"))
    output = BytesIO()
    workbook.save(output)
    response = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=output.getvalue())
    assert response.status_code == 200, response.text
    rows = response.json()["rows"]
    assert [row["row_number"] for row in rows] == [2, 3, 4]
    assert all("Duplicate question" in row["errors"][0] for row in rows[:2])
    assert "All four options are required." in rows[1]["errors"]
    assert "Correct Option must be A, B, C or D." in rows[1]["errors"]
    assert rows[2]["import_errors"] and rows[2]["options"][1] == ""
    assert admin.post(f"{BANK}/preview?filename=broken.xlsx", content=b"broken").status_code == 422
    assert admin.post(f"{BANK}/preview?filename=questions.csv", content=b"question").status_code == 415
    assert admin.post(BANK, json=as_payload(rows)).status_code == 422


def test_uploaded_assessment_from_creation_to_automatic_submission(clients):
    admin, student, path = clients
    template = admin.get(f"{BANK}/template")
    assert template.status_code == 200
    workbook = load_workbook(BytesIO(template.content), read_only=True)
    # One sheet per question type after the instructions; the MCQ sheet opens first.
    assert workbook.sheetnames == ["How to use", "MCQ", "Fill in the blank", "SQL", "Coding", "Written"]
    assert workbook.active.title == "MCQ" and workbook.active["F1"].value == "Correct Option"
    workbook.close()
    template_rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"]
    # The template shows one example of every question type, and each example is valid.
    assert [row["type"] for row in template_rows] == ["MCQ", "MCQ", "Fill in the blank", "SQL", "Coding", "Written"]
    assert all(not row["errors"] for row in template_rows)
    preview = template_rows[:2]
    assert admin.get(f"{BANK}/audiences").json()["groups"] == [
        {"academic_year": year, "department": department, "section": section, "student_count": 1}
        for _, year, department, section in sorted(COHORTS, key=lambda row: row[1:])
    ]
    payload = as_payload(preview)
    assert student.post(BANK, json=payload).status_code == 403
    creation = admin.post(BANK, json=payload)
    assert creation.status_code == 201, creation.text
    saved = creation.json()
    test_id = saved["id"]
    assert saved["assigned_count"] == 2
    assert admin.post(BANK, json=payload).json() == saved

    for roll in ("SCHED0002", "SCHED0003", "SCHED0004"):
        other = client(roll)
        assert published(other) == []
        assert start(other, test_id, roll).status_code == 404
        assert start(other, test_id).status_code == 403
    assert published(client("SCHED0005"))[0]["test_id"] == test_id
    tester = published(student)[0]
    assert tester["status"] == "Upcoming"
    assert tester["starts_at"] == f"{payload['scheduled_date']}T04:30:00+00:00"
    assert tester["total_score"] == 5
    assert "questions" not in tester
    assert start(student, test_id).status_code == 409

    now = datetime.now(timezone.utc)
    end = now + timedelta(minutes=5)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=2)).isoformat(), end.isoformat(), test_id))
    with ThreadPoolExecutor(max_workers=2) as pool:
        response, concurrent = list(pool.map(lambda _: start(client("SCHED0001"), test_id), range(2)))
    assert response.status_code == 200, response.text
    attempt = response.json()
    attempt_id = attempt["attempt_id"]
    assert concurrent.status_code == 200 and concurrent.json()["attempt_id"] == attempt_id
    assert datetime.fromisoformat(attempt["deadline_at"]) == end
    assert len(attempt["questions"]) == 2
    assert all("correct_option" not in row and "answer" not in row for row in attempt["questions"])
    assert start(student, test_id).json()["questions"] == attempt["questions"]
    correct_text = {row["question"]: row["options"]["ABCD".index(row["correct_option"])] for row in preview}
    answers = {
        row["id"]: "ABCD"[row["options"].index(correct_text[row["question"]])]
        for row in attempt["questions"]
    }
    assert student.post(f"{ASSESSMENT}/heartbeat", json={
        "test_id": test_id, "session_id": attempt_id, "roll_number": "SCHED0001", "current_question": 2,
        "proctor_token": PROCTOR_TOKEN,
    }).status_code == 200
    monitor_path = f"{ASSESSMENT}/admin/tests/{test_id}/live"
    assert student.get(monitor_path).status_code == 403
    monitor = admin.get(monitor_path).json()
    assert monitor["metrics"]["in_progress"] == 1 and monitor["metrics"]["not_started"] == 1
    assert monitor["in_progress"][0]["current_question"] == 2
    assert student.post(f"{ASSESSMENT}/autosave", json={
        "attempt_id": attempt_id, "draft_revision": 0, "answers": answers,
        "proctor_token": PROCTOR_TOKEN,
    }).status_code == 200

    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET deadline_at=? WHERE session_id=?",
                   ((datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(), attempt_id))
    assert assessment_submit.expire_scheduled_attempts() == 1
    assert assessment_submit.expire_scheduled_attempts() == 0
    result = student.post(f"{ASSESSMENT}/submit", json={"attempt_id": attempt_id, "answers": {}}).json()
    assert result["assessment_status"] == "auto_submitted"
    assert set(result["score"]) == {"attempted", "question_count"}
    assert result["report"] == []
    assert student.post(f"{ASSESSMENT}/submit", json={"attempt_id": attempt_id}).json() == result
    assert start(student, test_id).json()["result"] == result
    assert published(student)[0]["submitted"] is True
    assert admin.get(monitor_path).json()["completed"][0]["total_marks"] == 5
    assert admin.get(f"{ASSESSMENT}/admin/session/{attempt_id}").status_code == 200
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT COUNT(*) FROM test_sessions").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM fixly_test_submissions").fetchone()[0] == 0
        saved_result = json.loads(db.execute("SELECT result_data FROM trainer_test_results").fetchone()[0])
        assert saved_result["score"]["total"] == 5 and saved_result["score"]["max_marks"] == 5
        db.execute("UPDATE trainer_test_schedules SET ends_at=? WHERE test_id=?",
                   ((datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(), test_id))
    eligible_without_attempt = client("SCHED0005")
    assert published(eligible_without_attempt)[0]["status"] == "Completed"
    assert start(eligible_without_attempt, test_id, "SCHED0005").status_code == 409


def test_duration_caps_deadline_when_scheduled_window_is_longer(clients):
    admin, student, path = clients
    workbook = admin.get(f"{BANK}/template").content
    preview = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=workbook).json()["rows"]
    payload = as_payload(preview)
    created = admin.post(BANK, json=payload)
    assert created.status_code == 201, created.text
    test_id = created.json()["id"]
    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(hours=2)).isoformat(), test_id))
    response = start(student, test_id)
    assert response.status_code == 200, response.text
    attempt = response.json()
    deadline = datetime.fromisoformat(attempt["deadline_at"])
    assert timedelta(minutes=14) < deadline - datetime.fromisoformat(attempt["server_time"]) <= timedelta(minutes=15)


def test_publish_bank_draft_freezes_mixed_sections_and_assigns_cohorts(clients, monkeypatch):
    admin, student, path = clients
    from services.ai_tutor.rag import rag_pipeline, retriever

    async def tutor_reply(*, mode, **_):
        assert mode == "socratic"
        return "What value would you track after each step?"

    monkeypatch.setattr(retriever, "retrieve_context", lambda *args: [])
    monkeypatch.setattr(rag_pipeline, "generate_tutor_answer", tutor_reply)
    practice = student.post("/api/chat", json={"message": "I tried tracing the array by hand.", "topic": "Arrays", "mode": "socratic"})
    assert practice.status_code == 200, practice.text
    assert practice.json()["mode"] == "socratic" and practice.json()["answer"].endswith("?")
    assert practice.json()["peer_answer"] == ""

    bank = "/api/admin/question-bank"
    draft_id = str(uuid4())
    with api.contextmanager(assessment_db.get_db_cursor)() as cursor:
        question_bank_admin.ensure_question_bank_schema(cursor)
        for qid, kind, prompt, options, correct, cases, status in (
            ("approved-mcq", "mcq", "Which value follows 41?", ["40", "42"], "B", [], "Approved"),
            ("approved-code", "coding", "Print the successor of the input.", [], "", [{"input": "41\n", "expected_output": "42\n"}], "Approved"),
            ("pending-mcq", "mcq", "Pending fixture", ["1", "2"], "B", [], "Pending Review"),
        ):
            cursor.execute("""INSERT INTO questions
                (id, category, question_type, topic, difficulty, question, options, correct_option, test_cases, review_status)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (qid, "Aptitude", kind, "Synthetic", "Easy", prompt, json.dumps(options), correct, json.dumps(cases), status))
    sections = [
        {"id": str(uuid4()), "name": "Reasoning", "type": "MCQ", "timeLimit": 10,
         "marksPerQuestion": 2.5, "selectedQuestionIds": ["approved-mcq"]},
        {"id": str(uuid4()), "name": "Programming", "type": "Coding", "timeLimit": 15,
         "marksPerQuestion": 5, "selectedQuestionIds": ["approved-code"]},
    ]
    draft = {"id": draft_id, "title": "Mixed placement test", "status": "Draft", "sections": sections}
    preview_url = f"{bank}/tests/candidate-preview"
    assert student.post(preview_url, json=draft).status_code == 403
    preview = admin.post(preview_url, json=draft)
    assert preview.status_code == 200, preview.text
    preview_mcq, preview_code = preview.json()["questions"]
    assert (preview_mcq["id"], preview_code["id"]) == ("approved-mcq", "approved-code")
    assert preview_mcq["options"] == ["40", "42"] and preview_mcq["marks"] == 2.5
    assert preview_code["marks"] == 5 and preview_code["server_graded"]
    for question in preview.json()["questions"]:
        assert {"test_cases", "correct_option", "answer", "reference_solution"}.isdisjoint(question)
    assert admin.get(f"{bank}/tests").json()["items"] == []
    invalid = {**draft, "sections": [{**sections[0], "selectedQuestionIds": ["pending-mcq"]}]}
    assert admin.post(preview_url, json=invalid).status_code == 400

    assert admin.put(f"{bank}/tests/{draft_id}", json=draft).status_code == 200
    assert admin.get(f"{bank}/tests").json()["items"][0]["sections"] == sections
    sample = admin.get(f"{bank}/questions", params={"sample": "true", "topic": "Synthetic", "status": "all", "question_type": "mcq"})
    assert sample.status_code == 200, sample.text
    assert [question["id"] for question in sample.json()["items"]] == ["approved-mcq"]
    excluded = admin.get(f"{bank}/questions", params={"sample": "true", "topic": "Synthetic", "question_type": "mcq", "exclude_ids": "approved-mcq"})
    assert excluded.json()["items"] == []

    schedule = as_payload([])
    schedule["groups"] = [{"department": "CSE", "section": "A"}]
    publish_url = f"{bank}/tests/{draft_id}/publish"
    assert student.post(publish_url, json=schedule).status_code == 403
    # Any admin may publish a shared draft; this one is refused only for its too-short window.
    assert client("other-admin", "admin").post(publish_url, json={**schedule, "end_time": "10:05"}).status_code == 422
    assert admin.post(publish_url, json={**schedule, "end_time": "10:05"}).status_code == 422
    created = admin.post(publish_url, json=schedule)
    assert created.status_code == 201, created.text
    receipt = created.json()
    assert receipt["assigned_count"] == 1 and receipt["question_count"] == 2
    assert admin.post(publish_url, json=schedule).json() == receipt
    test_id = receipt["id"]
    assert published(client("SCHED0002")) == []
    assert published(student)[0]["total_score"] == 7.5
    assert admin.put(f"{bank}/tests/{draft_id}", json=draft).status_code == 409

    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(hours=1)).isoformat(), test_id))
        db.execute("UPDATE questions SET question='Edited after publication' WHERE id='approved-mcq'")
    attempt_response = start(student, test_id)
    assert attempt_response.status_code == 200, attempt_response.text
    attempt = attempt_response.json()
    mcq, code = attempt["questions"]
    assert mcq["question"] == "Which value follows 41?"
    assert (mcq["section_name"], code["section_name"]) == ("Reasoning", "Programming")
    assert code["server_graded"] and "test_cases" not in code and "correct_option" not in mcq
    monkeypatch.setattr(api.coding_grader, "grade_code", lambda *args: (1, 1))
    identity = {"attempt_id": attempt["attempt_id"], "proctor_token": PROCTOR_TOKEN}
    grade = student.post(f"{ASSESSMENT}/grade-code", json={
        **identity, "question_id": code["id"], "language": "python", "code": "print(int(input()) + 1)",
    })
    assert grade.status_code == 200, grade.text
    candidate_answers = {mcq["id"]: "AB"[mcq["options"].index("42")]}
    assert student.post(f"{ASSESSMENT}/autosave", json={
        **identity, "draft_revision": 0, "answers": candidate_answers,
    }).status_code == 200
    resumed = client("SCHED0001").post(f"{ASSESSMENT}/resume", json={**identity, "user_id": "SCHED0001"})
    assert resumed.status_code == 200 and resumed.json()["saved_answers"] == candidate_answers
    submission = {**identity, "answers": candidate_answers}
    submit = student.post(f"{ASSESSMENT}/submit", json=submission)
    assert submit.status_code == 200, submit.text
    assert "total" not in submit.json()["score"]
    assert submit.json()["report"] == []
    assert student.post(f"{ASSESSMENT}/submit", json=submission).json() == submit.json()
    monitor = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    assert monitor["metrics"]["completed"] == 1 and monitor["completed"][0]["total_marks"] == 7.5
    export = admin.get(f"{ASSESSMENT}/admin/export")
    assert export.status_code == 200
    assert [(row["Roll Number"], float(row["Total Marks"])) for row in csv.DictReader(export.text.splitlines())] == [("SCHED0001", 7.5)]


def test_publish_bank_draft_with_open_link_negative_marks_and_section_timers(clients):
    admin, _student, path = clients
    bank = "/api/admin/question-bank"
    with api.contextmanager(assessment_db.get_db_cursor)() as cursor:
        question_bank_admin.ensure_question_bank_schema(cursor)
        for qid in ("timed-mcq-1", "timed-mcq-2"):
            cursor.execute("""INSERT INTO questions
                (id, category, question_type, topic, difficulty, question, options, correct_option, review_status)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (qid, "Aptitude", "mcq", "Synthetic", "Easy", f"Prompt {qid}", json.dumps(["1", "2"]), "B", "Approved"))
    sections = [
        {"id": str(uuid4()), "name": "Quant", "type": "MCQ", "timeLimit": 10, "marksPerQuestion": 1,
         "selectedQuestionIds": ["timed-mcq-1"], "useSectionTimer": True},
        {"id": str(uuid4()), "name": "Logic", "type": "MCQ", "timeLimit": 5, "marksPerQuestion": 2,
         "selectedQuestionIds": ["timed-mcq-2"], "useSectionTimer": True},
    ]
    schedule = {key: value for key, value in as_payload([]).items()
                if key in {"description", "scheduled_date", "start_time", "end_time"}}

    def publish(draft_id, body):
        fresh = [{**section, "id": str(uuid4())} for section in sections]
        draft = {"id": draft_id, "title": "Open timed test", "status": "Draft", "sections": fresh}
        assert admin.put(f"{bank}/tests/{draft_id}", json=draft).status_code == 200
        return admin.post(f"{bank}/tests/{draft_id}/publish", json=body)

    assert publish(str(uuid4()), schedule).status_code == 422  # neither cohorts nor an open link
    assert publish(str(uuid4()), {**schedule, "open_registration": True, "negative_marks": "1.50"}).status_code == 422
    created = publish(str(uuid4()), {**schedule, "open_registration": True, "negative_marks": "0.25"})
    assert created.status_code == 201, created.text
    receipt = created.json()
    assert receipt["open_registration"] is True and receipt["assigned_count"] == 0
    with sqlite3.connect(path) as db:
        db.row_factory = sqlite3.Row
        saved = db.execute("SELECT questions FROM trainer_test_schedules WHERE test_id=?", (receipt["id"],)).fetchone()
        data = json.loads(db.execute("SELECT test_data FROM trainer_tests WHERE test_id=?", (receipt["id"],)).fetchone()[0])
    questions = json.loads(saved["questions"])
    assert [(q["penalty"], q["section_minutes"]) for q in questions] == [(0.25, 10), (0.25, 5)]
    assert data["openRegistration"] is True
    listed = next(item for item in admin.get(f"{bank}/tests").json()["items"] if item["id"] == receipt["id"])
    assert listed["openRegistration"] is True and listed["sections"][0]["selectedQuestionIds"] == ["timed-mcq-1"]
    assert listed["sections"][0]["useSectionTimer"] is True


def test_scheduled_endpoints_initialize_missing_schema(clients, monkeypatch):
    admin, student, path = clients
    with sqlite3.connect(path) as db:
        for table in ("trainer_test_results", "trainer_test_assignments", "trainer_test_schedules", "student_cohort_memberships"):
            db.execute(f"DROP TABLE IF EXISTS {table}")
    monkeypatch.setattr(question_bank_admin, "_schema_ready", False)

    audiences = admin.get(f"{BANK}/audiences")
    assert audiences.status_code == 200, audiences.text
    assert audiences.json() == {"groups": []}
    assert published(student) == []
    assert assessment_submit.expire_scheduled_attempts() == 0


def typed_workbook(rows):
    headers = ("Type", "Section", "Question", "Option A", "Option B", "Option C", "Option D", "Correct Option",
               "Answer", "Keywords", "Schema SQL", "Test 1 Input", "Test 1 Output", "Test 2 Input", "Test 2 Output",
               "Marks")
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(headers)
    for row in rows:
        sheet.append([row.get(name) for name in headers])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


MIXED_ROWS = [
    {"Type": "MCQ", "Section": "Basics", "Question": "What does print('hello'.upper()) show?", "Option A": "HELLO",
     "Option B": "Hello", "Option C": "hello", "Option D": "Error", "Correct Option": "A"},
    {"Type": "Fill in the blank", "Section": "Basics", "Question": "Rows are removed with the ____ statement.",
     "Answer": "DELETE | delete from"},
    {"Type": "SQL", "Question": "Tables: courses(course_id, title). List every title in alphabetical order.",
     "Answer": "SELECT title FROM courses ORDER BY title;", "Keywords": "SELECT\nORDER BY",
     "Schema SQL": "CREATE TABLE courses(course_id INT, title TEXT); "
                   "INSERT INTO courses VALUES (1, 'SQL'), (2, 'Excel'), (3, 'Python');"},
    {"Type": "Coding", "Question": "Print the sum of two integers.", "Test 1 Input": "2 3", "Test 1 Output": "5",
     "Test 2 Input": "-1 1", "Test 2 Output": "0", "Marks": 4},
    {"Type": "Written", "Question": "Why do we normalise database tables?", "Answer": "To remove redundancy.",
     "Keywords": "redundancy, anomalies", "Marks": 2},
]


def test_workbook_question_types_are_validated(clients):
    admin, _, _ = clients
    rows = admin.post(f"{BANK}/preview?filename=typed.xlsx", content=typed_workbook(MIXED_ROWS)).json()
    assert [row["errors"] for row in rows["rows"]] == [[]] * 5
    # The workbook brings its own coding question, so the server adds none from its pool.
    assert rows["coding_questions"] == 0
    coding = rows["rows"][3]
    assert coding["tests"] == [{"stdin": "2 3\n", "expected": "5"}, {"stdin": "-1 1\n", "expected": "0"}]
    broken = typed_workbook([
        {"Type": "Essay", "Question": "Unknown type"},
        {"Type": "Fill in the blank", "Question": "No answer ____"},
        {"Type": "SQL", "Question": "Not a select", "Answer": "DELETE FROM Employee"},
        {"Type": "SQL", "Question": "Wrong table", "Answer": "SELECT * FROM missing",
         "Schema SQL": "CREATE TABLE present(a INT);"},
        {"Type": "SQL", "Question": "Unsafe schema", "Answer": "SELECT 1",
         "Schema SQL": "ATTACH DATABASE 'x.db' AS x;"},
        {"Type": "Coding", "Question": "No tests"},
        {"Type": "Coding", "Section": "Arrays", "Question": "Wrong section", "Test 1 Input": "1",
         "Test 1 Output": "1"},
        {"Type": "Written", "Question": "Nothing to compare"},
        {"Type": "MCQ", "Question": "Marks too high", "Option A": "a", "Option B": "b", "Option C": "c",
         "Option D": "d", "Correct Option": "A", "Marks": 500},
    ])
    errors = [row["errors"] for row in admin.post(f"{BANK}/preview?filename=bad.xlsx", content=broken).json()["rows"]]
    assert "Type must be" in errors[0][0]
    assert "accepted Answer" in errors[1][0]
    assert "single SELECT" in errors[2][0]
    assert "does not run on this Schema SQL" in errors[3][0]
    assert "does not run on this Schema SQL" in errors[4][0]
    assert "at least one test" in errors[5][0]
    assert "Coding section" in errors[6][0]
    assert "model Answer or Keywords" in errors[7][0]
    assert "Marks must be" in errors[8][0]


def test_mixed_question_types_are_saved_served_and_graded(clients):
    admin, student, path = clients
    rows = admin.post(f"{BANK}/preview?filename=typed.xlsx", content=typed_workbook(MIXED_ROWS)).json()["rows"]
    payload = {**as_payload(rows), "marks_per_question": "1", "shuffle_questions": False, "shuffle_options": False}
    creation = admin.post(BANK, json=payload)
    assert creation.status_code == 201, creation.text
    test_id = creation.json()["id"]
    # 1 (MCQ) + 1 (blank) + 10 (SQL default) + 4 (coding) + 2 (written); no pool coding questions.
    assert published(student)[0]["total_score"] == 18
    with sqlite3.connect(path) as db:
        sections = db.execute("SELECT name, section_type, questions_count FROM trainer_test_sections "
                              "WHERE test_id=? ORDER BY position", (test_id,)).fetchall()
        assert sections == [("Basics", "MCQ", 2), ("SQL", "Written", 1), ("Written", "Written", 1), ("Coding", "Coding", 1)]
        now = datetime.now(timezone.utc)
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(minutes=10)).isoformat(), test_id))
    attempt = start(student, test_id).json()
    served = {row["question"].split("\n")[0]: row for row in attempt["questions"]}
    assert [row["question_type"] for row in attempt["questions"]] == ["mcq", "fill_blank", "scenario", "coding", "scenario"]
    for row in attempt["questions"]:
        assert not {"accepted_answers", "reference_sql", "schema_sql", "rubrics", "test_cases", "correct_option"} & set(row)
    coding = served["Print the sum of two integers."]
    assert coding["server_graded"] is True and coding["examples"][0] == {"input": "2 3\n", "output": "5"}
    by_type = {row["question_type"] + str(index): row["id"] for index, row in enumerate(attempt["questions"])}
    answers = {
        by_type["mcq0"]: "A",
        by_type["fill_blank1"]: "  Delete From. ",
        by_type["scenario2"]: "select title from courses order by title",
        by_type["scenario4"]: "Normalising removes redundancy.",
    }
    result = student.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt["attempt_id"], "answers": answers, "proctor_token": PROCTOR_TOKEN,
    })
    assert result.status_code == 200, result.text
    with sqlite3.connect(path) as db:
        saved = json.loads(db.execute("SELECT result_data FROM trainer_test_results").fetchone()[0])
        marks = dict(db.execute("SELECT question_id, marks_awarded FROM question_responses").fetchall())
        blank_key = db.execute("SELECT correct_option FROM question_responses WHERE question_id=?",
                               (by_type["fill_blank1"],)).fetchone()[0]
    ids = [row["id"] for row in attempt["questions"]]
    # The SQL answer returns the reference rows; the written answer has one of its two keywords.
    assert [marks[question_id] for question_id in ids] == [1, 1, 10, 0, 1]
    assert blank_key == "DELETE | delete from"
    assert saved["score"]["total"] == 13 and saved["score"]["max_marks"] == 18


def test_tests_can_be_assigned_to_a_list_of_roll_numbers(clients):
    admin, student, path = clients
    template = admin.get(f"{BANK}/template")
    rows = admin.post(f"{BANK}/preview?filename=questions.xlsx", content=template.content).json()["rows"][:2]
    # A training group: one rostered student, one not yet in the roster, written loosely and repeated.
    payload = {**as_payload(rows), "academic_year": "", "groups": [],
               "roll_numbers": [" sched0003 ", "TRAIN00042", "SCHED0003"]}
    creation = admin.post(BANK, json=payload)
    assert creation.status_code == 201, creation.text
    assert creation.json()["assigned_count"] == 2
    with sqlite3.connect(path) as db:
        assigned = db.execute("SELECT roll_number, academic_year, department, section FROM trainer_test_assignments "
                              "WHERE test_id=? ORDER BY roll_number", (creation.json()["id"],)).fetchall()
    assert assigned == [("SCHED0003", "3rd Year", "ECE", "A"), ("TRAIN00042", "", "", "")]
    # SCHED0001 is not on the list, so the test is not offered to them.
    assert all(item["test_id"] != creation.json()["id"] for item in published(student))

    # Roll numbers are added to any selected sections, without duplicates.
    both = admin.post(BANK, json={**as_payload(rows), "roll_numbers": ["SCHED0001", "SCHED0002"]})
    assert both.status_code == 201 and both.json()["assigned_count"] == 3

    bad = admin.post(BANK, json={**payload, "request_id": str(uuid4()), "roll_numbers": ["12-34"]})
    assert bad.status_code == 422 and "12-34" in bad.text
    mixed = admin.post(BANK, json={**payload, "request_id": str(uuid4()), "open_registration": True})
    assert mixed.status_code == 422


def sheet_workbook(sheets: dict[str, list[dict]]) -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    for title, rows in sheets.items():
        sheet = workbook.create_sheet(title)
        headers = list(dict.fromkeys(name for row in rows for name in row)) or ["Notes"]
        sheet.append(headers)
        for row in rows:
            sheet.append([row.get(name) for name in headers])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


SHEET_ROWS = {
    "How to use": [{"Notes": "Instructions only; this sheet is skipped."}],
    "MCQ": [{"Question": "2 + 2?", "Option A": "3", "Option B": "4", "Option C": "5", "Option D": "6",
             "Correct Option": "B"}],
    "Fill in the blank": [{"Question": "The capital of France is ____.", "Accepted Answers": "Paris"}],
    "SQL": [{"Question": "List every employee.", "Reference Query": "SELECT * FROM Employee"}],
    "Coding": [{"Question": "Echo the input.", "Test 1 Input": "7", "Test 1 Output": "7"}],
    "Written": [{"Question": "What is an index?", "Model Answer": "A lookup structure.", "Keywords": "lookup"}],
}


def test_each_sheet_is_its_own_question_type_and_section(clients):
    admin, _, path = clients
    preview = admin.post(f"{BANK}/preview?filename=sheets.xlsx", content=sheet_workbook(SHEET_ROWS))
    assert preview.status_code == 200, preview.text
    rows = preview.json()["rows"]
    assert [(row["sheet"], row["row_number"], row["type"]) for row in rows] == [
        ("MCQ", 2, "MCQ"), ("Fill in the blank", 2, "Fill in the blank"), ("SQL", 2, "SQL"),
        ("Coding", 2, "Coding"), ("Written", 2, "Written")]
    assert all(not row["errors"] for row in rows)
    assert rows[1]["answer"] == "Paris" and rows[2]["answer"] == "SELECT * FROM Employee"
    creation = admin.post(BANK, json={**as_payload(rows), "marks_per_question": "1"})
    assert creation.status_code == 201, creation.text
    with sqlite3.connect(path) as db:
        sections = db.execute("SELECT name FROM trainer_test_sections WHERE test_id=? ORDER BY position",
                              (creation.json()["id"],)).fetchall()
    assert [name for name, in sections] == ["Aptitude", "Fill in the blank", "SQL", "Written", "Coding"]

    mismatch = sheet_workbook({"MCQ": SHEET_ROWS["MCQ"], "SQL": [{**SHEET_ROWS["SQL"][0], "Type": "Written"}]})
    errors = admin.post(f"{BANK}/preview?filename=sheets.xlsx", content=mismatch).json()["rows"][1]["errors"]
    assert "Type is not SQL" in errors[0]
    # The template with every other sheet deleted still reads as that sheet's type.
    only_sql = admin.post(f"{BANK}/preview?filename=sql.xlsx", content=sheet_workbook({"SQL": SHEET_ROWS["SQL"]}))
    assert only_sql.status_code == 200, only_sql.text
    assert [(row["sheet"], row["type"], row["errors"]) for row in only_sql.json()["rows"]] == [("SQL", "SQL", [])]
    unknown = sheet_workbook({"MCQ": SHEET_ROWS["MCQ"], "Essays": [{"Question": "Why?"}]})
    response = admin.post(f"{BANK}/preview?filename=sheets.xlsx", content=unknown)
    assert response.status_code == 422 and "Essays" in response.text


def test_each_student_gets_a_random_draw_from_a_section(clients):
    admin, student, path = clients
    pool = [{"Type": "MCQ", "Section": "MCQ", "Question": f"Pool question {n}?", "Option A": "a", "Option B": "b",
             "Option C": "c", "Option D": "d", "Correct Option": "A", "Marks": 1} for n in range(1, 7)]
    rows = admin.post(f"{BANK}/preview?filename=pool.xlsx", content=typed_workbook(pool)).json()["rows"]
    base = {**as_payload(rows), "marks_per_question": "1", "shuffle_questions": False}
    for draws, problem in (({"MCQ": 7}, "Draw 1 to 6"), ({"Essays": 2}, "no section named")):
        response = admin.post(BANK, json={**base, "request_id": str(uuid4()), "section_draws": draws})
        assert response.status_code == 422 and problem in response.text
    mixed = [{**row, "type": "Fill in the blank", "answer": "a", "options": ["", "", "", ""], "correct_option": ""}
             if index == 0 else row for index, row in enumerate(rows)]
    response = admin.post(BANK, json={**base, "request_id": str(uuid4()), "questions": mixed, "section_draws": {"MCQ": 2}})
    assert response.status_code == 422 and "mixes question types" in response.text
    unequal = [{**row, "marks": "2"} if index == 0 else row for index, row in enumerate(rows)]
    response = admin.post(BANK, json={**base, "questions": unequal, "section_draws": {"MCQ": 2}})
    assert response.status_code == 422 and "same Marks" in response.text

    creation = admin.post(BANK, json={**base, "request_id": str(uuid4()), "section_draws": {"MCQ": 2}})
    assert creation.status_code == 201, creation.text
    test_id = creation.json()["id"]
    assert creation.json()["question_count"] == 2
    card = next(item for item in published(student) if item["test_id"] == test_id)
    assert card["question_count"] == 2 and card["total_score"] == 2
    with sqlite3.connect(path) as db:
        now = datetime.now(timezone.utc)
        db.execute("UPDATE trainer_test_schedules SET starts_at=?, ends_at=? WHERE test_id=?",
                   ((now - timedelta(minutes=1)).isoformat(), (now + timedelta(minutes=10)).isoformat(), test_id))
    attempt = start(student, test_id).json()
    served = [row["question"] for row in attempt["questions"]]
    assert len(served) == 2 and set(served) <= {row["question"] for row in rows}
    result = student.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt["attempt_id"], "answers": {attempt["questions"][0]["id"]: "A"},
        "proctor_token": PROCTOR_TOKEN})
    assert result.status_code == 200, result.text
    with sqlite3.connect(path) as db:
        saved = json.loads(db.execute("SELECT result_data FROM trainer_test_results").fetchone()[0])
    # Marks are out of the two dealt questions, not the whole pool.
    assert saved["score"]["max_marks"] == 2


def test_a_draw_samples_different_questions_for_different_students():
    from modules.assessment.scheduled_tests import candidate_questions

    questions = [{"id": f"q{n}", "category": "MCQ", "question_type": "mcq", "options": ["a", "b", "c", "d"],
                  "correct_option": "A", "marks": 1, "section_draw": 3} for n in range(20)]
    schedule = {"questions": json.dumps(questions), "shuffle_questions": False, "shuffle_options": True}
    sets = {tuple(q["id"] for q in candidate_questions(schedule)) for _ in range(30)}
    assert all(len(ids) == 3 for ids in sets) and len(sets) > 1
    # Without shuffling, a student's questions keep the workbook order.
    assert all(list(ids) == sorted(ids, key=lambda value: int(value[1:])) for ids in sets)
