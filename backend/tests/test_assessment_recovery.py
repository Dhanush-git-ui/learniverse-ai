"""Verify recovery through the public assessment routes with isolated student data."""
from bisect import insort
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import json
import sqlite3
from threading import Event
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import api, coding_grader
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import questions as assessment_questions
from modules.assessment import results as assessment_results


ROLL = "RECOVERY001"
PROCTOR_TOKEN = str(uuid4())
QUESTION = {
    "id": "recovery-q1",
    "category": "Aptitude",
    "question_type": "mcq",
    "difficulty": "Easy",
    "question": "Which answer is correct?",
    "options": ["Alpha", "Beta", "Gamma", "Delta"],
    "correct_option": "A",
    "marks": 2,
}
CODING_QUESTION = {
    "id": "recovery-code",
    "category": "Coding",
    "question_type": "coding",
    "question": "Print a synthetic value.",
    "marks": 2,
    "hint": "Staff-only hint",
    "solution": "Staff-only solution",
    "hidden_tests": ["Staff-only test"],
}


@pytest.fixture
def assessment(tmp_path, monkeypatch):
    path = tmp_path / "assessment.db"
    monkeypatch.setattr(assessment_db, "SQLITE_DB_PATH", str(path))
    monkeypatch.setattr(assessment_db, "_sqlite_schema_initialized", False)
    monkeypatch.setattr(assessment_db, "DB_URL", None)
    monkeypatch.setattr(assessment_candidates, "_get_roster", lambda: [])
    monkeypatch.setattr(assessment_questions, "_get_all_questions_cached", lambda _: [QUESTION, CODING_QUESTION])
    monkeypatch.setattr(coding_grader, "sample_assessment_coding_questions", lambda: [{**CODING_QUESTION, "test_cases": [
        {"stdin": "hidden one", "expected": "11"}, {"stdin": "hidden two", "expected": "22"},
    ], "examples": [{"input": "public sample", "output": "99"}]}])
    monkeypatch.setattr(assessment_results, "_save_submission_file_backup", lambda _: None)
    monkeypatch.setattr("modules.college_sync.cdc.save_to_bulk_test_table", lambda *args, **kwargs: True)
    monkeypatch.setattr("modules.college_sync.cdc.dispatch_to_cdc_hitam_sync", lambda _: None)
    headers = {"Authorization": f"Bearer {create_access_token(ROLL)}"}
    return TestClient(app, headers=headers), path


def post(client, route, **payload):
    return client.post(f"/api/assessment/{route}", json={"proctor_token": PROCTOR_TOKEN, **payload})


def start(client, attempt_id=None):
    response = post(client, "start", roll_number=ROLL, attempt_id=attempt_id or str(uuid4()))
    assert response.status_code == 200, response.text
    return response.json()


def answer_letter(attempt, option):
    return chr(ord("A") + attempt["questions"][0]["options"].index(option))


def save(client, attempt_id, answer, revision=0):
    return post(client, "autosave", attempt_id=attempt_id, draft_revision=revision,
                answers={QUESTION["id"]: answer})


def test_attempt_start_and_draft_recovery_survive_retries(assessment):
    client, path = assessment
    with ThreadPoolExecutor(max_workers=2) as executor:
        first, second = list(executor.map(lambda _: start(client), range(2)))
    attempt_id = first["attempt_id"]
    assert attempt_id == second["attempt_id"]
    assert first["questions"] == second["questions"]
    assert "correct_option" not in first["questions"][0]
    assert {"hint", "solution", "hidden_tests"}.isdisjoint(first["questions"][1])
    assert "test_cases" not in first["questions"][1]
    assert first["deadline_at"] == second["deadline_at"]
    assert datetime.fromisoformat(first["deadline_at"]) > datetime.fromisoformat(first["server_time"])
    assert start(client, attempt_id)["deadline_at"] == first["deadline_at"]

    correct = answer_letter(first, "Alpha")
    wrong = answer_letter(first, "Beta")
    assert save(client, attempt_id, correct).json() == {"status": "saved", "draft_revision": 1}
    assert save(client, attempt_id, wrong).status_code == 409
    reconnected = TestClient(app, headers=dict(client.headers))
    restored = post(reconnected, "resume", user_id=ROLL, attempt_id=attempt_id).json()
    assert restored["draft_revision"] == 1
    assert restored["saved_answers"] == {QUESTION["id"]: correct}
    assert restored["deadline_at"] == first["deadline_at"]
    assert post(reconnected, "submit", attempt_id=attempt_id, draft_revision=0).status_code == 409

    submitted = post(reconnected, "submit", attempt_id=attempt_id, draft_revision=1, answers=restored["saved_answers"])
    assert submitted.status_code == 200, submitted.text
    result = submitted.json()
    assert result["assessment_status"] == "completed"
    assert result["score"]["total"] == 2
    assert post(client, "submit", attempt_id=attempt_id).json() == result
    assert start(client, attempt_id)["result"] == result
    assert save(client, attempt_id, correct, revision=1).status_code == 409
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM test_sessions").fetchone() == (1,)
        assert conn.execute("SELECT COUNT(*) FROM fixly_test_submissions").fetchone() == (1,)


def test_attempt_expiry_grades_only_the_last_saved_draft(assessment):
    client, path = assessment
    attempt = start(client)
    attempt_id = attempt["attempt_id"]
    wrong = answer_letter(attempt, "Beta")
    assert post(client, "autosave", attempt_id=attempt_id, draft_revision=0,
                answers={QUESTION["id"]: answer_letter(attempt, "Alpha")},
                coding_submissions={CODING_QUESTION["id"]: {"code": "console.log(1)", "language": "javascript"}}).status_code == 200
    with sqlite3.connect(path) as conn:
        conn.execute("UPDATE test_sessions SET deadline_at = ? WHERE session_id = ?",
                     ("2000-01-01T00:00:00+00:00", attempt_id))
    assert save(client, attempt_id, wrong, revision=1).status_code == 409
    submitted = post(client, "submit", attempt_id=attempt_id, draft_revision=1,
                     answers={QUESTION["id"]: wrong})
    assert submitted.status_code == 200, submitted.text
    result = submitted.json()
    assert result["assessment_status"] == "auto_submitted"
    assert result["score"]["total"] == 2
    assert result["report"] == []
    with sqlite3.connect(path) as conn:
        stored = json.loads(conn.execute("SELECT response_payload FROM fixly_test_submissions").fetchone()[0])
    assert stored["report"][1]["coding_details"]["user_code"] == "console.log(1)"
    assert stored["report"][1]["coding_details"]["language"] == "javascript"
    restored = post(client, "resume", user_id=ROLL, attempt_id=attempt_id).json()
    assert restored == {"has_active_session": False, "attempt_id": attempt_id, "result": result}


def test_proctoring_groups_focus_events_and_persists_the_final_result(assessment):
    client, path = assessment
    attempt = start(client)
    attempt_id = attempt["attempt_id"]
    assert save(client, attempt_id, answer_letter(attempt, "Alpha")).status_code == 200
    settled(path, attempt_id)

    def violation(kind):
        response = post(client, "log-violation", attempt_id=attempt_id, violation_type=kind, details="Synthetic")
        assert response.status_code == 200, response.text
        return response.json()

    assert violation("fullscreen_exit")["violation_count"] == 1
    assert violation("tab_switch")["violation_count"] == 1
    # A docked browser AI panel shrinks the view as fullscreen breaks: one interruption, one strike.
    assert violation("viewport_shrunk")["violation_count"] == 1
    later(path, attempt_id, 11)
    assert violation("screenshot_attempt")["violation_count"] == 2
    later(path, attempt_id, 11)
    # The third violation flags the attempt and lets the student carry on.
    flagged = violation("dual_screen")
    assert (flagged["violation_count"], flagged["flagged"], flagged["disqualified"]) == (3, True, False)
    later(path, attempt_id, 11)
    assert violation("window_blur")["violation_count"] == 4
    later(path, attempt_id, 11)
    result = violation("tab_switch")["result"]
    assert result["assessment_status"] == "disqualified"
    assert result["violation_count"] == 5
    assert result["score"]["total"] == 2
    assert violation("tab_switch")["result"] == result
    assert post(client, "submit", attempt_id=attempt_id).json() == result
    assert start(client)["result"] == result
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM violations").fetchone() == (5,)
        assert conn.execute("SELECT status, violations_count FROM fixly_test_submissions").fetchall() == [("disqualified", 5)]


def settled(path, attempt_id):
    """Start the attempt 61 seconds earlier, past the settling-in minute."""
    with sqlite3.connect(path) as conn:
        started = datetime.fromisoformat(str(conn.execute(
            "SELECT start_time FROM test_sessions WHERE session_id=?", (attempt_id,)).fetchone()[0]))
        conn.execute("UPDATE test_sessions SET start_time=? WHERE session_id=?",
                     ((started - timedelta(seconds=61)).isoformat(), attempt_id))


def later(path, attempt_id, seconds):
    """Move the saved events back in time, as if this many seconds had passed."""
    with sqlite3.connect(path) as conn:
        events = json.loads(conn.execute("SELECT suspicious_events FROM test_sessions WHERE session_id=?",
                                         (attempt_id,)).fetchone()[0])
        for event in events:
            event["timestamp"] = (datetime.fromisoformat(event["timestamp"]) - timedelta(seconds=seconds)).isoformat()
        conn.execute("UPDATE test_sessions SET suspicious_events=? WHERE session_id=?",
                     (json.dumps(events), attempt_id))


def test_copy_and_paste_are_logged_but_never_count(assessment):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]
    for _ in range(5):
        logged = post(client, "log-violation", attempt_id=attempt_id, violation_type="copy_paste_attempt",
                      details="Blocked", event_id=str(uuid4())).json()
        assert (logged["violation_count"], logged["disqualified"]) == (0, False)
    # A warning does not shield the real violation that follows it.
    assert post(client, "log-violation", attempt_id=attempt_id, violation_type="tab_switch", details="Synthetic",
                event_id=str(uuid4())).json()["violation_count"] == 1
    with sqlite3.connect(path) as conn:
        events, copies, score = conn.execute(
            "SELECT suspicious_events, copy_attempts, suspicion_score FROM test_sessions").fetchone()
        assert conn.execute("SELECT type FROM violations").fetchall() == [("tab_switch",)]
    assert [event.get("counted", True) for event in json.loads(events)] == [False] * 5 + [True]
    assert (copies, score) == (5, 25)


def test_paste_counts_only_after_leaving_the_test(assessment):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]
    settled(path, attempt_id)

    def log(kind, **extra):
        return post(client, "log-violation", attempt_id=attempt_id, violation_type=kind, details="Synthetic",
                    event_id=str(uuid4()), **extra).json()

    # The student never left, so the page's own hint is not enough.
    logged = log("paste_attempt", nothing_typed_since_leaving=True)
    assert (logged["violation_count"], logged["counted"]) == (0, False)
    assert log("window_blur")["violation_count"] == 1
    # Part of the same interruption: labelled, but not a second violation.
    assert log("paste_attempt")["violation_count"] == 1
    # Over a minute after leaving, with typing in between: a warning. Copying is always a warning.
    later(path, attempt_id, 61)
    assert log("paste_attempt", nothing_typed_since_leaving=False)["violation_count"] == 1
    assert log("copy_paste_attempt")["violation_count"] == 1
    # Nothing typed since leaving: the student may have been away that long.
    logged = log("paste_attempt", nothing_typed_since_leaving=True)
    assert (logged["violation_count"], logged["counted"]) == (2, True)
    later(path, attempt_id, 11)
    log("tab_switch")
    with sqlite3.connect(path) as conn:
        kinds = [row[0] for row in conn.execute("SELECT type FROM violations ORDER BY id")]
        events = json.loads(conn.execute("SELECT suspicious_events FROM test_sessions").fetchone()[0])
    assert kinds == ["window_blur", "paste_after_leaving", "tab_switch"]
    assert [event["type"] for event in events if "paste" in event["type"]] == [
        "paste_attempt", "paste_after_leaving", "paste_attempt", "copy_paste_attempt", "paste_after_leaving"]


def test_paste_within_a_minute_of_leaving_counts(assessment):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]
    assert post(client, "log-violation", attempt_id=attempt_id, violation_type="tab_switch",
                details="Synthetic").json()["violation_count"] == 1
    later(path, attempt_id, 30)
    assert post(client, "log-violation", attempt_id=attempt_id, violation_type="paste_attempt",
                details="Synthetic").json()["violation_count"] == 2


@pytest.mark.parametrize("kind", ["tab_switch_attempt", "devtools_attempt", "export_attempt", "viewport_shrunk"])
def test_blocked_shortcuts_and_a_shrunken_view_only_warn(assessment, kind):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]
    settled(path, attempt_id)
    for _ in range(6):
        logged = post(client, "log-violation", attempt_id=attempt_id, violation_type=kind, details="Blocked").json()
        assert (logged["violation_count"], logged["counted"], logged["disqualified"]) == (0, False, False)
    with sqlite3.connect(path) as conn:
        events, switches = conn.execute("SELECT suspicious_events, tab_switch_count FROM test_sessions").fetchone()
    assert [(event["type"], event["counted"]) for event in json.loads(events)] == [(kind, False)] * 6
    assert not switches


def test_the_first_minute_only_warns_about_lost_focus_and_fullscreen(assessment):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]

    def violation(kind):
        return post(client, "log-violation", attempt_id=attempt_id, violation_type=kind, details="Synthetic").json()

    for kind in ("window_blur", "fullscreen_exit"):
        assert (violation(kind)["violation_count"], violation(kind)["counted"]) == (0, False)
    # A tab switch counts from the start, even right after a warning.
    assert violation("tab_switch")["violation_count"] == 1
    later(path, attempt_id, 11)
    settled(path, attempt_id)
    assert violation("window_blur")["violation_count"] == 2
    later(path, attempt_id, 11)
    assert violation("fullscreen_exit")["violation_count"] == 3


def test_only_the_first_page_exit_is_a_warning(assessment, monkeypatch):
    client, path = assessment
    monkeypatch.setattr("modules.assessment.rules.MAX_UNCOUNTED_EVENTS", 1)
    attempt_id = start(client)["attempt_id"]

    def log(kind, **extra):
        return post(client, "log-violation", attempt_id=attempt_id, violation_type=kind, details="Synthetic", **extra).json()

    log("copy_paste_attempt")
    # Stored although the log of warnings is full, so the next reload counts.
    event_id = str(uuid4())
    for _ in range(2):
        first = log("page_exit", event_id=event_id)
        assert (first["violation_count"], first["counted"]) == (0, False)
    assert log("page_exit")["violation_count"] == 1
    later(path, attempt_id, 11)
    assert log("page_exit")["violation_count"] == 2


def test_signals_within_ten_seconds_are_one_violation(assessment):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]
    settled(path, attempt_id)

    def violation(kind):
        return post(client, "log-violation", attempt_id=attempt_id, violation_type=kind, details="Synthetic",
                    event_id=str(uuid4())).json()["violation_count"]

    assert [violation(kind) for kind in ("window_blur", "tab_switch", "fullscreen_exit", "page_exit")] == [1] * 4
    later(path, attempt_id, 6)
    assert violation("window_blur") == 1
    # The 10 seconds run from the counted violation, so repeated signals cannot stretch them.
    later(path, attempt_id, 6)
    assert violation("window_blur") == 2
    with sqlite3.connect(path) as conn:
        events, switches = conn.execute("SELECT suspicious_events, tab_switch_count FROM test_sessions").fetchone()
    assert [event.get("counted", True) for event in json.loads(events)] == [True, False, False, False, False, True]
    assert switches == 0


def test_active_attempt_is_bound_to_one_tab_and_events_can_retry(assessment):
    client, path = assessment
    assert post(client, "start", roll_number=ROLL, proctor_token=None).status_code == 422
    attempt = start(client)
    attempt_id = attempt["attempt_id"]
    other_tab = str(uuid4())
    assert post(client, "start", roll_number=ROLL, proctor_token=other_tab).status_code == 403
    for route, fields in (
        ("resume", {"attempt_id": attempt_id, "user_id": ROLL}),
        ("autosave", {"attempt_id": attempt_id}),
        ("submit", {"attempt_id": attempt_id}),
        ("log-violation", {"attempt_id": attempt_id, "violation_type": "tab_switch", "details": "Synthetic"}),
        ("heartbeat", {"session_id": attempt_id, "roll_number": ROLL, "test_id": attempt["test_id"]}),
    ):
        for token in (other_tab, None):
            assert post(client, route, proctor_token=token, **fields).status_code == 403

    event = {"attempt_id": attempt_id, "violation_type": "tab_switch", "details": "Synthetic",
             "event_id": str(uuid4())}
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _: post(client, "log-violation", **event), range(2)))
    assert all(response.json()["violation_count"] == 1 for response in responses)
    later(path, attempt_id, 11)
    assert post(client, "log-violation", **{**event, "event_id": str(uuid4())}).json()["violation_count"] == 2
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM violations").fetchone() == (2,)
    assert post(client, "heartbeat", session_id=attempt_id, roll_number=ROLL,
                test_id=attempt["test_id"], violations=0).status_code == 200
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT violations_count FROM test_candidate_sessions").fetchone() == (2,)


def test_coding_uses_frozen_hidden_cases_and_the_latest_graded_source(assessment, monkeypatch):
    client, path = assessment
    received = []

    def run(_code, _language, stdin):
        received.append(stdin)
        return {"status_id": 3, "code": 0, "stdout": "99" if stdin == "public sample" else "11"}

    monkeypatch.setattr(coding_grader, "run_case", run)
    attempt = start(client)
    args = {"attempt_id": attempt["attempt_id"], "question_id": CODING_QUESTION["id"],
            "code": "print(11)", "language": "python"}
    assert post(client, "grade-code", **args, proctor_token=str(uuid4())).status_code == 403
    samples = post(client, "run-code", **args)
    assert samples.json() == {"results": [{"input": "public sample", "expected": "99", "actual": "99", "passed": True}]}
    assert received == ["public sample"]
    assert post(client, "grade-code", **args).json() == {"status": "graded"}
    assert post(client, "grade-code", **args).json() == {"status": "graded"}
    assert received == ["public sample", "hidden one", "hidden two"]
    snapshot = post(client, "resume", attempt_id=args["attempt_id"], user_id=ROLL).json()
    assert snapshot["graded_coding"] == {args["question_id"]: {"code": "print(11)", "language": "python"}}

    def offline(*_):
        raise coding_grader.GraderUnavailable

    monkeypatch.setattr(coding_grader, "run_case", offline)
    assert post(client, "grade-code", **{**args, "code": "print(22)"}).status_code == 503
    submitted = post(client, "submit", attempt_id=args["attempt_id"], coding_submissions={
        args["question_id"]: {"code": "print(22)", "language": "python", "passed_cases": 99, "total_cases": 99},
    })
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["score"]["coding"] == 1
    assert submitted.json()["report"] == []
    with sqlite3.connect(path) as conn:
        result = json.loads(conn.execute("SELECT response_payload FROM fixly_test_submissions").fetchone()[0])
    coding = result["report"][1]["coding_details"]
    assert (coding["user_code"], coding["unsubmitted_draft"]) == ("print(11)", "print(22)")
    assert (coding["passed_cases"], coding["total_cases"]) == (1, 2)


def test_grade_requested_before_deadline_survives_expiry(assessment, monkeypatch):
    client, path = assessment
    attempt_id = start(client)["attempt_id"]
    started = Event()
    continue_grading = Event()

    def grade(*_):
        started.set()
        assert continue_grading.wait(10)
        return 2, 2

    monkeypatch.setattr(coding_grader, "grade_code", grade)
    with ThreadPoolExecutor(max_workers=1) as executor:
        future = executor.submit(post, client, "grade-code", attempt_id=attempt_id,
                                 question_id=CODING_QUESTION["id"], code="print(11)", language="python")
        try:
            assert started.wait(10)
            with sqlite3.connect(path) as conn:
                conn.execute("UPDATE test_sessions SET deadline_at = ? WHERE session_id = ?",
                             ("2000-01-01T00:00:00+00:00", attempt_id))
            assert post(client, "submit", attempt_id=attempt_id).status_code == 409
        finally:
            continue_grading.set()
        assert future.result(timeout=10).status_code == 200
    result = post(client, "submit", attempt_id=attempt_id).json()
    assert result["assessment_status"] == "auto_submitted"
    assert result["score"]["coding"] == 2


def test_coding_cases_match_independent_reference():
    from itertools import permutations

    def latest_time(digits):
        times = [
            (h, m, s) for a, b, c, d, e, f in set(permutations(digits, 6))
            for h, m, s in [(10 * a + b, 10 * c + d, 10 * e + f)]
            if h < 24 and m < 60 and s < 60 and (h, m, s) != (0, 0, 0)
        ]
        return "%02d:%02d:%02d" % max(times) if times else "Impossible"

    def merge_time(boxes):
        boxes, total = sorted(boxes), 0
        while len(boxes) > 1:
            merged = boxes.pop(0) + boxes.pop(0)
            total += merged
            insort(boxes, merged)
        return str(total)

    questions = {q["topic"]: q for q in coding_grader.sample_assessment_coding_questions()}
    assert set(questions) == {"Digits", "Greedy"}
    for topic, question in questions.items():
        assert len(coding_grader.coding_cases(question)) == 5
        assert len({case["expected"] for case in question["test_cases"]}) == 5
        for case in question["test_cases"] + [
            {"stdin": example["input"], "expected": example["output"]} for example in question["examples"]
        ]:
            if topic == "Digits":
                expected = latest_time([int(value) for value in case["stdin"].split(",")])
            else:
                count, *boxes = map(int, case["stdin"].split())
                assert len(boxes) == count
                expected = merge_time(boxes)
            assert case["expected"] == expected
