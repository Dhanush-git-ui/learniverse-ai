"""Start, stop, duplicate and manage the students of scheduled tests; data-consistency fixes in the admin panel."""
from datetime import datetime, timedelta, timezone
import json
import sqlite3
from uuid import uuid4

import pytest

from modules.assessment.submit import expire_scheduled_attempts
from test_admin_test_management import (  # noqa: F401  (env is a fixture)
    ASSESSMENT, BANK, PROCTOR_TOKEN, client, env, listed, make_live, mcq_rows, start, upload,
)


def published_ids(student):
    response = student.get(f"{ASSESSMENT}/published-tests")
    assert response.status_code == 200, response.text
    return {item["test_id"] for item in response.json()["items"]}


def submit(student, attempt_id):
    response = student.post(f"{ASSESSMENT}/submit", json={
        "attempt_id": attempt_id, "answers": {}, "proctor_token": PROCTOR_TOKEN})
    assert response.status_code == 200, response.text


def activity(admin, test_id):
    return [item["action"] for item in admin.get(f"{BANK}/tests/{test_id}/activity").json()["items"]]


def window(path, test_id):
    with sqlite3.connect(path) as db:
        starts_at, ends_at = db.execute("SELECT starts_at, ends_at FROM trainer_test_schedules WHERE test_id=?",
                                        (test_id,)).fetchone()
    return datetime.fromisoformat(starts_at), datetime.fromisoformat(ends_at)


# --- A draft never reaches students without a schedule -------------------------------------------

def test_saving_a_draft_with_another_status_keeps_it_a_draft(env):
    one, _, _ = env
    draft = {"id": "draft-sneaky", "title": "Not ready", "status": "Published", "sections": []}
    response = one.put(f"{BANK}/tests/draft-sneaky", json=draft)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "Draft" and listed(one, "draft-sneaky")["status"] == "Draft"
    student = client("MGMT00001")
    assert "draft-sneaky" not in published_ids(student)
    assert start(student, "draft-sneaky", "MGMT00001").status_code == 404


def test_two_admins_cannot_overwrite_each_others_draft(env):
    one, two, _ = env
    draft = {"id": "draft-race", "title": "First", "status": "Draft", "sections": []}
    first = one.put(f"{BANK}/tests/draft-race", json=draft).json()
    assert first["revision"] == 1
    # Both admins opened revision 1; the second save after the first is refused.
    assert two.put(f"{BANK}/tests/draft-race", json={**draft, "title": "Two", "revision": 1}).json()["revision"] == 2
    stale = one.put(f"{BANK}/tests/draft-race", json={**draft, "title": "One", "revision": 1})
    assert stale.status_code == 409
    assert listed(one, "draft-race")["title"] == "Two" and listed(one, "draft-race")["revision"] == 2
    # Saving on top of the latest revision works, and old clients without a revision are not checked.
    assert one.put(f"{BANK}/tests/draft-race", json={**draft, "title": "One", "revision": 2}).status_code == 200
    assert one.put(f"{BANK}/tests/draft-race", json={**draft, "title": "Legacy"}).status_code == 200


# --- Start and stop ------------------------------------------------------------------------------

def test_start_now_opens_an_upcoming_test_and_stop_closes_it(env):
    one, two, path = env
    test_id = upload(one, mcq_rows(one))
    student = client("MGMT00001")
    assert start(student, test_id, "MGMT00001").status_code == 409  # Not open yet.

    assert one.post(f"{BANK}/tests/{test_id}/open", json={"window_minutes": 5}).status_code == 422  # Shorter than 15.
    opened = one.post(f"{BANK}/tests/{test_id}/open", json={"window_minutes": 30})
    assert opened.status_code == 200, opened.text
    starts, ends = window(path, test_id)
    now = datetime.now(timezone.utc)
    assert abs((starts - now).total_seconds()) < 60 and abs((ends - now - timedelta(minutes=30)).total_seconds()) < 60
    assert one.post(f"{BANK}/tests/{test_id}/open", json={}).status_code == 409  # Already open.

    attempt = start(student, test_id, "MGMT00001")
    assert attempt.status_code == 200, attempt.text

    # Stop, letting the student finish: no one else can start, the student keeps writing.
    stopped = two.post(f"{BANK}/tests/{test_id}/close", json={"end_attempts": False})
    assert stopped.status_code == 200, stopped.text
    assert stopped.json() == {"id": test_id, "status": "Completed", "ended_attempts": 0, "still_writing": 1}
    assert start(client("MGMT00002"), test_id, "MGMT00002").status_code in {404, 409}
    assert start(student, test_id, "MGMT00001").json()["attempt_id"] == attempt.json()["attempt_id"]
    assert two.post(f"{BANK}/tests/{test_id}/close", json={}).status_code == 409  # Already closed.

    # Reopen, then stop again ending the attempt: it is submitted with its saved answers.
    assert one.post(f"{BANK}/tests/{test_id}/open", json={"window_minutes": 20}).status_code == 200
    ended = one.post(f"{BANK}/tests/{test_id}/close", json={"end_attempts": True}).json()
    assert ended["ended_attempts"] == 1 and ended["still_writing"] == 0
    assert expire_scheduled_attempts() == 1
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT status FROM test_sessions WHERE test_id=?", (test_id,)).fetchone()[0] == "auto_submitted"
    assert activity(one, test_id)[:4] == ["closed", "opened", "closed", "opened"]


def test_stop_puts_an_upcoming_test_on_hold_until_started(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))
    student = client("MGMT00001")
    assert test_id in published_ids(student)
    held = one.post(f"{BANK}/tests/{test_id}/close", json={})
    assert held.status_code == 200 and held.json()["status"] == "On Hold"
    assert listed(one, test_id)["status"] == "On Hold"
    # On hold, the test is hidden even inside its window.
    make_live(path, test_id)
    assert test_id not in published_ids(student)
    assert start(student, test_id, "MGMT00001").status_code == 404
    assert one.post(f"{BANK}/tests/{test_id}/close", json={}).status_code == 409
    # Editing keeps it on hold unless the admin releases it.
    starts, ends = window(path, test_id)
    from modules.assessment.scheduled_tests import KOLKATA
    local_start, local_end = starts.astimezone(KOLKATA), ends.astimezone(KOLKATA)
    if local_start.date() != local_end.date():
        pytest.skip("The window crosses midnight in Asia/Kolkata.")
    edit = {"title": "Held", "description": "", "scheduled_date": local_start.date().isoformat(),
            "start_time": local_start.strftime("%H:%M:%S.%f"), "end_time": local_end.strftime("%H:%M:%S.%f")}
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json=edit).status_code == 200
    assert listed(one, test_id)["status"] == "On Hold"
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json={**edit, "hold": False}).status_code == 200
    assert listed(one, test_id)["status"] == "Published" and test_id in published_ids(student)


def test_archive_and_restore(env):
    one, _, _ = env
    test_id = upload(one, mcq_rows(one))
    assert one.post(f"{BANK}/tests/{test_id}/restore").status_code == 409  # Not archived.
    assert one.patch(f"{BANK}/tests/{test_id}/archive").status_code == 200
    assert one.post(f"{BANK}/tests/{test_id}/open", json={}).status_code == 409
    restored = one.post(f"{BANK}/tests/{test_id}/restore")
    assert restored.status_code == 200 and restored.json()["status"] == "On Hold"
    # A draft comes back as a draft.
    one.put(f"{BANK}/tests/draft-back", json={"id": "draft-back", "title": "Draft", "status": "Draft", "sections": []})
    one.patch(f"{BANK}/tests/draft-back/archive")
    assert one.post(f"{BANK}/tests/draft-back/restore").json()["status"] == "Draft"
    assert activity(one, test_id) == ["restored", "archived"]


# --- Duplicate -----------------------------------------------------------------------------------

def test_duplicate_is_independent_and_waits_to_be_started(env):
    one, two, path = env
    test_id = upload(one, mcq_rows(one))
    make_live(path, test_id)
    student = client("MGMT00001")
    assert start(student, test_id, "MGMT00001").status_code == 200

    request_id = str(uuid4())
    payload = {"request_id": request_id, "title": "Shared test (copy)", "same_students": True}
    response = two.post(f"{BANK}/tests/{test_id}/duplicate", json=payload)
    assert response.status_code == 201, response.text
    copy = response.json()
    assert copy["id"] == f"scheduled-{request_id}" and copy["status"] == "On Hold" and copy["assigned_count"] == 1
    assert two.post(f"{BANK}/tests/{test_id}/duplicate", json=payload).json()["id"] == copy["id"]  # Retried safely.
    item = listed(one, copy["id"])
    assert item["status"] == "On Hold" and item["attemptCount"] == 0 and item["duplicateOf"] == test_id
    assert item["description"] == "First run"
    # Same questions, but its own copy: editable while the original is locked by an attempt.
    original = one.get(f"{BANK}/tests/{test_id}/questions").json()["questions"]
    copied = one.get(f"{BANK}/tests/{copy['id']}/questions").json()["questions"]
    assert [q["question"] for q in copied] == [q["question"] for q in original]
    edit = [{"id": q["id"], "question": "Copy only?", "options": q["options"], "correct_option": "A", "marks": "1"}
            for q in copied]
    assert one.put(f"{BANK}/tests/{copy['id']}/questions", json={"questions": edit}).status_code == 200
    assert one.get(f"{BANK}/tests/{test_id}/questions").json()["questions"][0]["question"] == original[0]["question"]

    # Hidden until started, then started on its own.
    assert copy["id"] not in published_ids(student)
    assert one.post(f"{BANK}/tests/{copy['id']}/open", json={}).status_code == 200
    assert copy["id"] in published_ids(student)
    second = start(student, copy["id"], "MGMT00001")
    assert second.status_code == 200 and second.json()["questions"][0]["question"] == "Copy only?"
    assert "duplicated" in activity(one, test_id) and "created_as_copy" in activity(one, copy["id"])

    empty = two.post(f"{BANK}/tests/{test_id}/duplicate", json={**payload, "request_id": str(uuid4()),
                                                                "same_students": False})
    assert empty.json()["assigned_count"] == 0


# --- Students of a test --------------------------------------------------------------------------

def test_students_list_add_edit_remove_and_retake(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))  # 3rd Year CSE A: MGMT00001.
    roster = one.get(f"{BANK}/tests/{test_id}/students").json()
    assert [(s["key"], s["status"], s["department"], s["section"]) for s in roster["students"]] == [
        ("MGMT00001", "not_started", "CSE", "A")]

    added = one.post(f"{BANK}/tests/{test_id}/students",
                     json={"academic_year": "3rd Year", "groups": [{"department": "ECE", "section": "A"}],
                           "roll_numbers": ["MGMT00002", "MGMT00001", "NEWROLL001"]})
    assert added.status_code == 200, added.text
    assert added.json() == {"id": test_id, "added": 3, "assigned_count": 4}
    assert listed(one, test_id)["assignedCount"] == 4
    assert one.post(f"{BANK}/tests/{test_id}/students", json={"roll_numbers": []}).status_code == 422

    edited = one.patch(f"{BANK}/tests/{test_id}/students/NEWROLL001",
                       json={"academic_year": "3rd Year", "department": "IT", "section": "C"})
    assert edited.status_code == 200, edited.text
    assert one.patch(f"{BANK}/tests/{test_id}/students/NEWROLL001",
                     json={"department": "IT", "full_name": "Someone"}).status_code == 422  # Roster names are fixed.
    assert one.patch(f"{BANK}/tests/{test_id}/students/UNKNOWN001", json={}).status_code == 404

    make_live(path, test_id)
    student = client("MGMT00001")
    attempt = start(student, test_id, "MGMT00001").json()
    submit(student, attempt["attempt_id"])

    # Someone who started stays on the test; the others can be removed.
    removed = one.post(f"{BANK}/tests/{test_id}/students/remove", json={"keys": ["MGMT00001", "MGMT00002"]}).json()
    assert removed["removed"] == ["MGMT00002"] and removed["kept_started"] == ["MGMT00001"]
    assert removed["assigned_count"] == 3
    assert start(client("MGMT00002"), test_id, "MGMT00002").status_code == 404

    # A retake, shown in the list, and withdrawn.
    grant = one.post(f"{ASSESSMENT}/admin/tests/{test_id}/retake-grants",
                     json={"roll_number": "MGMT00001", "reason": "Power cut in the lab"})
    assert grant.status_code == 200, grant.text
    rows = {s["key"]: s for s in one.get(f"{BANK}/tests/{test_id}/students").json()["students"]}
    assert rows["MGMT00001"]["status"] == "completed" and rows["MGMT00001"]["retake_open"] is True
    assert (rows["NEWROLL001"]["department"], rows["NEWROLL001"]["section"]) == ("IT", "C")
    assert one.delete(f"{BANK}/tests/{test_id}/students/MGMT00001/retake").status_code == 200
    assert one.delete(f"{BANK}/tests/{test_id}/students/MGMT00001/retake").status_code == 404
    assert activity(one, test_id)[:5] == ["retake_revoked", "retake_granted", "students_removed", "student_edited",
                                          "students_added"]

    assert one.patch(f"{BANK}/tests/{test_id}/archive").status_code == 200
    assert one.post(f"{BANK}/tests/{test_id}/students/remove", json={"keys": ["NEWROLL001"]}).status_code == 409
    assert client("MGMT00003").get(f"{BANK}/tests/{test_id}/students").status_code == 403


def test_monitor_shows_each_student_once_after_a_retake(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))
    make_live(path, test_id)
    student = client("MGMT00001")
    first = start(student, test_id, "MGMT00001").json()
    submit(student, first["attempt_id"])
    one.post(f"{ASSESSMENT}/admin/tests/{test_id}/retake-grants",
             json={"roll_number": "MGMT00001", "reason": "Browser crashed"})
    second = start(student, test_id, "MGMT00001").json()
    assert second["attempt_id"] != first["attempt_id"]

    monitor = one.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    # While the retake is being written, the student is in progress, once.
    assert monitor["metrics"] == {"completed": 0, "in_progress": 1, "not_started": 0, "total_registered": 1}
    submit(student, second["attempt_id"])
    monitor = one.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    assert monitor["metrics"] == {"completed": 1, "in_progress": 0, "not_started": 0, "total_registered": 1}


# --- Schedule edits and results --------------------------------------------------------------------

def test_editing_a_timed_test_keeps_room_for_its_duration(env):
    one, _, _ = env
    rows = mcq_rows(one)
    section = rows[0].get("section_name") or "Aptitude"
    test_id = upload(one, rows, section_minutes={section: 15})
    tomorrow_date = listed(one, test_id)["scheduledStartsAt"]
    from modules.assessment.scheduled_tests import KOLKATA
    day = datetime.fromisoformat(tomorrow_date).astimezone(KOLKATA).date().isoformat()
    edit = {"title": "Timed", "description": "", "scheduled_date": day, "start_time": "10:00", "end_time": "10:10"}
    response = one.patch(f"{BANK}/tests/{test_id}/schedule", json=edit)
    assert response.status_code == 422 and "full assessment duration" in response.json()["detail"]
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json={**edit, "end_time": "10:15"}).status_code == 200


def test_written_and_sql_marks_are_not_counted_as_mcq():
    from modules.assessment import scheduled_tests

    saved = [{"category": "Aptitude", "question_type": "mcq"}, {"category": "SQL", "question_type": "scenario"},
             {"category": "Coding", "question_type": "coding"}]
    assert scheduled_tests.written_sections(saved) == {"SQL"}
    monitor = {"test": {"sections": ["Aptitude", "SQL"], "written_sections": ["SQL"]}, "topic_summary": [],
               "completed": [{"roll_number": "R1", "full_name": "A", "branch": "CSE", "section": "A",
                              "status": "COMPLETED", "total_marks": 9, "max_marks": 10, "percentage": 90,
                              "mcq_marks": 4, "written_marks": 5, "coding_marks": 0,
                              "section_marks": {"Aptitude": 4, "SQL": 5}}],
               "in_progress": [], "not_started": []}
    header, row = scheduled_tests.result_sheet(monitor, {})
    values = dict(zip(header, row))
    assert (values["MCQ Marks"], values["Written/SQL Marks"], values["Total Marks"]) == (4, 5, 9)
    assert header.index("Written/SQL Marks") == header.index("MCQ Marks") + 1


# --- Legacy drive catalog -------------------------------------------------------------------------

def test_catalog_is_admin_only_and_counts_each_drive_separately(env):
    one, _, path = env
    drives = []
    for name, roll in (("Alpha", "LEGACY0001"), ("Beta", "LEGACY0002")):
        response = one.post(f"{ASSESSMENT}/admin/tests", json={
            "company_name": name, "test_name": f"{name} drive", "start_time": "2020-01-01T00:00:00+00:00",
            "end_time": "2099-01-01T00:00:00+00:00",
            "roster": [{"full_name": "Candidate", "roll_number": roll, "email": "", "branch": "CSE"}]})
        assert response.status_code == 200, response.text
        drives.append((response.json()["test_id"], roll))
    (alpha, alpha_roll), (beta, _) = drives
    session_id = str(uuid4())
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO test_sessions (session_id, test_id, student_roll_number, status) VALUES (?,?,?,?)",
                   (session_id, alpha, alpha_roll, "completed"))
        db.execute("INSERT INTO fixly_test_submissions (session_id, student_name, roll_number, status) VALUES (?,?,?,?)",
                   (session_id, "Candidate", alpha_roll, "completed"))

    assert client("MGMT00001").get(f"{ASSESSMENT}/catalog").status_code == 403
    catalog = one.get(f"{ASSESSMENT}/catalog").json()
    counts = {t["id"]: t["completed_count"] for t in catalog["ongoing_tests"]}
    assert counts == {alpha: 1, beta: 0}
    assert one.get(f"{ASSESSMENT}/admin/tests/{alpha}/live").json()["metrics"]["completed"] == 1


# --- Picking students one by one --------------------------------------------------------------------

def edit_body(admin, path, test_id, audience):
    """The test's details unchanged, with a change of students."""
    from modules.assessment.scheduled_tests import KOLKATA

    starts, ends = window(path, test_id)
    opens, closes = starts.astimezone(KOLKATA), ends.astimezone(KOLKATA)
    if opens.date() != closes.date():
        pytest.skip("The window crosses midnight in Asia/Kolkata.")
    return {"title": listed(admin, test_id)["title"], "description": "", "scheduled_date": opens.date().isoformat(),
            "start_time": opens.strftime("%H:%M:%S.%f"), "end_time": closes.strftime("%H:%M:%S.%f"),
            "audience": audience}


def assigned_rolls(path, test_id):
    with sqlite3.connect(path) as db:
        return {row[0] for row in db.execute("SELECT roll_number FROM trainer_test_assignments WHERE test_id=?",
                                             (test_id,))}


def test_admin_sees_a_years_students_to_pick_from(env, monkeypatch):
    from modules.assessment import candidates

    one, _, _ = env
    monkeypatch.setattr(candidates, "_get_roster", lambda: [{"roll_number": "mgmt00002", "name": "Ravi"}])
    response = one.get(f"{BANK}/custom-tests/audiences/students", params={"academic_year": "3rd Year"})
    assert response.status_code == 200, response.text
    assert response.json()["students"] == [
        {"roll_number": "MGMT00001", "name": "", "academic_year": "3rd Year", "department": "CSE", "section": "A"},
        {"roll_number": "MGMT00002", "name": "Ravi", "academic_year": "3rd Year", "department": "CSE", "section": "B"},
        {"roll_number": "MGMT00003", "name": "", "academic_year": "3rd Year", "department": "ECE", "section": "A"},
    ]
    assert one.get(f"{BANK}/custom-tests/audiences/students").status_code == 422
    student = client("MGMT00001")
    assert student.get(f"{BANK}/custom-tests/audiences/students", params={"academic_year": "3rd Year"}).status_code == 403


def test_editing_a_test_sets_exactly_the_ticked_students(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))  # MGMT00001.
    body = edit_body(one, path, test_id, {"mode": "set", "roll_numbers": ["MGMT00002", "mgmt00003", "OUTSIDE001"]})
    response = one.patch(f"{BANK}/tests/{test_id}/schedule", json=body)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["added"] == ["MGMT00002", "MGMT00003", "OUTSIDE001"] and result["removed"] == ["MGMT00001"]
    assert result["assigned_count"] == 3 and assigned_rolls(path, test_id) == {"MGMT00002", "MGMT00003", "OUTSIDE001"}
    with sqlite3.connect(path) as db:
        # Class details come from the roster where it has them.
        assert db.execute("SELECT department, section FROM trainer_test_assignments WHERE test_id=? AND roll_number=?",
                          (test_id, "MGMT00003")).fetchone() == ("ECE", "A")
    assert {"added", "removed"} <= set(one.get(f"{BANK}/tests/{test_id}/activity").json()["items"][0]["detail"])
    empty = edit_body(one, path, test_id, {"mode": "set", "roll_numbers": []})
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json=empty).status_code == 422


def test_started_students_cannot_be_unticked(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))
    one.put(f"{BANK}/tests/{test_id}/students", json={"roll_numbers": ["MGMT00001", "MGMT00002"]})
    make_live(path, test_id)
    student = client("MGMT00001")
    submit(student, start(student, test_id, "MGMT00001").json()["attempt_id"])

    # Unlike replacing the list, picking still works after someone starts, as long as they stay ticked.
    refused = one.put(f"{BANK}/tests/{test_id}/students", json={"roll_numbers": ["MGMT00003"]})
    assert refused.status_code == 409 and "MGMT00001 already started" in refused.json()["detail"]
    assert assigned_rolls(path, test_id) == {"MGMT00001", "MGMT00002"}  # Nothing changed.
    edited = one.patch(f"{BANK}/tests/{test_id}/schedule",
                       json=edit_body(one, path, test_id, {"mode": "set", "roll_numbers": ["MGMT00001", "MGMT00003"]}))
    assert edited.status_code == 200, edited.text
    assert edited.json()["added"] == ["MGMT00003"] and edited.json()["removed"] == ["MGMT00002"]
    assert assigned_rolls(path, test_id) == {"MGMT00001", "MGMT00003"}
    assert one.put(f"{BANK}/tests/{test_id}/students", json={"roll_numbers": []}).status_code == 422
    assert "students_changed" in activity(one, test_id)


def test_link_tests_have_no_list_to_pick(env):
    one, _, path = env
    test_id = upload(one, mcq_rows(one), open_registration=True)
    assert one.put(f"{BANK}/tests/{test_id}/students", json={"roll_numbers": ["MGMT00001"]}).status_code == 409
    body = edit_body(one, path, test_id, {"mode": "set", "roll_numbers": ["MGMT00001"]})
    assert one.patch(f"{BANK}/tests/{test_id}/schedule", json=body).status_code == 409


# --- Attempts flagged for violations -------------------------------------------------------------

def strike(student, path, attempt_id, times):
    """Log violations, each more than 10 seconds after the last."""
    for _ in range(times):
        with sqlite3.connect(path) as db:
            events = json.loads(db.execute("SELECT suspicious_events FROM test_sessions WHERE session_id=?",
                                           (attempt_id,)).fetchone()[0] or "[]")
            for event in events:
                event["timestamp"] = (datetime.fromisoformat(event["timestamp"]) - timedelta(seconds=11)).isoformat()
            db.execute("UPDATE test_sessions SET suspicious_events=? WHERE session_id=?", (json.dumps(events), attempt_id))
        response = student.post(f"{ASSESSMENT}/log-violation", json={
            "attempt_id": attempt_id, "proctor_token": PROCTOR_TOKEN, "violation_type": "tab_switch", "details": "Left"})
        assert response.status_code == 200, response.text
    return response.json()


def flagged_attempt(env, strikes=3):
    one, _, path = env
    test_id = upload(one, mcq_rows(one))
    make_live(path, test_id)
    student = client("MGMT00001")
    attempt = start(student, test_id, "MGMT00001").json()["attempt_id"]
    strike(student, path, attempt, strikes)
    return one, path, test_id, student, attempt


def monitor_row(admin, test_id, attempt):
    live = admin.get(f"{ASSESSMENT}/admin/tests/{test_id}/live").json()
    return next(row for row in live["in_progress"] + live["completed"] if row["session_id"] == attempt)


def review(admin, test_id, attempt, action):
    return admin.post(f"{BANK}/tests/{test_id}/attempts/{attempt}/review", json={"action": action, "reason": "Checked"})


def test_third_violation_flags_and_fifth_disqualifies(env):
    admin, path, test_id, student, attempt = flagged_attempt(env, 2)
    assert monitor_row(admin, test_id, attempt)["review"] == ""
    assert review(admin, test_id, attempt, "cancel").status_code == 409
    third = strike(student, path, attempt, 1)
    assert third["flagged"] and not third["disqualified"]
    row = monitor_row(admin, test_id, attempt)
    assert (row["status"], row["review"], row["violations"], len(row["violation_log"])) == ("IN_PROGRESS", "flagged", 3, 3)
    fifth = strike(student, path, attempt, 2)
    assert fifth["disqualified"] and fifth["violation_count"] == 5
    assert monitor_row(admin, test_id, attempt)["status"] == "DISQUALIFIED"


def test_cleared_flag_returns_with_the_next_violation(env):
    admin, path, test_id, student, attempt = flagged_attempt(env)
    assert review(student, test_id, attempt, "clear").status_code in (401, 403)
    assert review(admin, test_id, attempt, "clear").json()["review"] == "cleared"
    row = monitor_row(admin, test_id, attempt)
    assert (row["status"], row["review"], row["violations"]) == ("IN_PROGRESS", "cleared", 3)
    assert review(admin, test_id, attempt, "clear").status_code == 409
    strike(student, path, attempt, 1)
    assert monitor_row(admin, test_id, attempt)["review"] == "flagged"
    submit(student, attempt)
    row = monitor_row(admin, test_id, attempt)
    assert (row["status"], row["review"]) == ("COMPLETED", "flagged")
    assert "attempt_cleared" in activity(admin, test_id)


def test_cancelling_a_flagged_attempt_ends_it_as_disqualified(env):
    admin, _, test_id, student, attempt = flagged_attempt(env)
    assert review(admin, "scheduled-other", attempt, "cancel").status_code == 404
    assert review(admin, test_id, attempt, "cancel").json() == {
        "session_id": attempt, "review": "cancelled", "status": "disqualified"}
    row = monitor_row(admin, test_id, attempt)
    assert (row["status"], row["review"]) == ("DISQUALIFIED", "cancelled")
    assert review(admin, test_id, attempt, "zero").status_code == 409
    # The student's page learns that the attempt is over.
    late = student.post(f"{ASSESSMENT}/submit", json={"attempt_id": attempt, "answers": {}, "proctor_token": PROCTOR_TOKEN})
    assert late.json()["assessment_status"] == "disqualified"


def test_marking_a_submitted_attempt_zero_keeps_the_old_marks_in_the_log(env):
    admin, path, test_id, student, attempt = flagged_attempt(env)
    submit(student, attempt)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET total_marks=2, percentage=50 WHERE session_id=?", (attempt,))
        db.execute("UPDATE section_results SET marks=2, percentage=50 WHERE session_id=?", (attempt,))
        saved = json.loads(db.execute("SELECT result_data FROM trainer_test_results WHERE session_id=?",
                                      (attempt,)).fetchone()[0])
        # max_marks and the question counts describe the paper, so they stay.
        paper = {key: saved["score"][key] for key in ("max_marks", "attempted", "question_count")}
        saved["score"]["aptitude"] = 2
        saved["weekly"] = {"weeks": [{"week": 1, "questions": 2, "marks": 2, "max_marks": 2, "percentage": 100}]}
        db.execute("UPDATE trainer_test_results SET result_data=? WHERE session_id=?", (json.dumps(saved), attempt))
    assert monitor_row(admin, test_id, attempt)["mcq_marks"] == 2
    assert review(admin, test_id, attempt, "zero").json()["status"] == "completed"
    row = monitor_row(admin, test_id, attempt)
    assert (row["total_marks"], row["percentage"], row["review"]) == (0, 0, "zeroed")
    # The section marks agree with the total.
    assert (row["mcq_marks"], row["coding_marks"], row["written_marks"], set(row["section_marks"].values())) == (0, 0, 0, {0})
    with sqlite3.connect(path) as db:
        result = json.loads(db.execute("SELECT result_data FROM trainer_test_results WHERE session_id=?",
                                       (attempt,)).fetchone()[0])
    assert {key: result["score"][key] for key in paper} == paper and paper["max_marks"] > 0
    assert {result["score"][key] for key in ("total", "percentage", "aptitude", "verbal", "comp_fundamentals", "coding")} == {0}
    assert result["weekly"]["weeks"] == [{"week": 1, "questions": 2, "marks": 0, "max_marks": 2, "percentage": 0}]
    entry = admin.get(f"{BANK}/tests/{test_id}/activity").json()["items"][0]
    assert entry["action"] == "attempt_zeroed" and entry["detail"]["before"]["total_marks"] == 2
    assert [section["marks"] for section in entry["detail"]["before"]["sections"].values()] == [2]


@pytest.mark.parametrize("action, status", [("cancel", "disqualified"), ("zero", "completed")])
def test_a_reviewed_submission_shows_the_same_everywhere(env, action, status):
    admin, path, test_id, student, attempt = flagged_attempt(env)
    submit(student, attempt)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET total_marks=2, percentage=50 WHERE session_id=?", (attempt,))
        db.execute("UPDATE section_results SET marks=2, percentage=50 WHERE session_id=?", (attempt,))
    assert review(admin, test_id, attempt, action).status_code == 200
    marks = 2 if action == "cancel" else 0
    row = monitor_row(admin, test_id, attempt)
    assert (row["status"], row["total_marks"], row["mcq_marks"]) == (status.upper(), marks, marks)
    analytics = admin.get(f"{ASSESSMENT}/analytics/{attempt}").json()
    assert (analytics["session"]["status"], analytics["session"]["total_marks"]) == (status, marks)
    assert {section["marks"] for section in analytics["sections"]} == {marks}
    with sqlite3.connect(path) as db:
        result = json.loads(db.execute("SELECT result_data FROM trainer_test_results WHERE session_id=?",
                                       (attempt,)).fetchone()[0])
        # Scheduled tests have no row in the placement submissions table, so there is nothing to go stale there.
        assert db.execute("SELECT COUNT(*) FROM fixly_test_submissions").fetchone() == (0,)
    assert result["assessment_status"] == status
