"""Exam-day admin tools: live counts, flagged review list, resume, absent list and the results workbook."""
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import sqlite3

from openpyxl import load_workbook

from modules.assessment import exam_day
from test_admin_test_controls import flagged_attempt, review, strike, submit
from test_admin_test_management import (  # noqa: F401  (env is a fixture)
    ASSESSMENT, BANK, PROCTOR_TOKEN, client, env, make_live, mcq_rows, start, upload,
)

DAY = "/api/admin/exam-day"


def counts(admin, *test_ids):
    response = admin.get(f"{DAY}/counts", params={"ids": ",".join(test_ids)})
    assert response.status_code == 200, response.text
    return response.json()["counts"]


def flagged(admin, test_id):
    response = admin.get(f"{DAY}/tests/{test_id}/flagged")
    assert response.status_code == 200, response.text
    return response.json()


def test_only_admins_reach_the_tools(env):
    admin, _, _ = env
    student = client("MGMT00001")
    for path in ("/counts?ids=scheduled-x", "/tests/scheduled-x/flagged", "/tests/scheduled-x/absent",
                 "/tests/scheduled-x/results.xlsx"):
        assert student.get(DAY + path).status_code in (401, 403)
    assert admin.get(f"{DAY}/tests/scheduled-missing/flagged").status_code == 404


def test_counts_follow_students_from_joining_to_submitting(env):
    admin, _, path = env
    test_id = upload(admin, mcq_rows(admin), groups=[{"department": "CSE", "section": "A"},
                                                      {"department": "CSE", "section": "B"}])
    make_live(path, test_id)
    assert counts(admin, test_id, "draft-ignored")[test_id] == {
        "assigned": 2, "joined": 0, "writing": 0, "submitted": 0, "flagged": 0, "not_started": 2}
    one, two = client("MGMT00001"), client("MGMT00002")
    attempt = start(one, test_id, "MGMT00001").json()["attempt_id"]
    start(two, test_id, "MGMT00002")
    strike(one, path, attempt, 3)
    assert counts(admin, test_id)[test_id] == {
        "assigned": 2, "joined": 2, "writing": 2, "submitted": 0, "flagged": 1, "not_started": 0}
    submit(one, attempt)
    row = counts(admin, test_id)[test_id]
    assert (row["writing"], row["submitted"], row["flagged"]) == (1, 1, 1)


def test_flagged_list_offers_decisions_and_shows_them_after(env):
    admin, _, test_id, _, attempt = flagged_attempt(env)
    body = flagged(admin, test_id)
    assert body["waiting"] == 1
    item = body["items"][0]
    assert (item["roll_number"], item["review"], item["violations"], item["finished"]) == ("MGMT00001", "flagged", 3, False)
    assert [entry["label"] for entry in item["violation_log"]] == ["Switched tab or app"] * 3
    assert review(admin, test_id, attempt, "clear").status_code == 200
    body = flagged(admin, test_id)
    assert body["waiting"] == 0 and body["items"][0]["review"] == "cleared"


def test_resume_reopens_a_disqualified_attempt_with_its_answers_and_time(env):
    admin, path, test_id, student, attempt = flagged_attempt(env)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET answers=? WHERE session_id=?", (json.dumps({"q1": "B"}), attempt))
    strike(student, path, attempt, 2)  # The fifth strike disqualifies.
    item = flagged(admin, test_id)["items"][0]
    assert (item["review"], item["status"]) == ("disqualified", "disqualified")

    url = f"{DAY}/tests/{test_id}/attempts/{attempt}/resume"
    assert client("MGMT00001").post(url, json={}).status_code in (401, 403)
    assert admin.post(f"{DAY}/tests/scheduled-other/attempts/{attempt}/resume", json={}).status_code == 404
    resumed = admin.post(url, json={"reason": "Network dropped"})
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "started" and resumed.json()["minutes"] >= exam_day.MIN_RESUME_MINUTES
    assert admin.post(url, json={}).status_code == 409  # Already open.

    # The student comes back, on any tab, to the saved answers; old strikes no longer count.
    again = start(client("MGMT00001"), test_id, "MGMT00001").json()
    assert again["has_active_session"] and again["attempt_id"] == attempt
    assert again["saved_answers"] == {"q1": "B"} and again["violation_count"] == 0
    item = flagged(admin, test_id)["items"][0]
    assert (item["review"], item["violations"], item["status"]) == ("resumed", 0, "started")
    assert any(entry["action"] == "attempt_resumed"
               for entry in admin.get(f"{BANK}/tests/{test_id}/activity").json()["items"])
    submit(student, attempt)
    with sqlite3.connect(path) as db:
        status, results = db.execute(
            "SELECT status, (SELECT COUNT(*) FROM trainer_test_results r WHERE r.session_id=s.session_id) "
            "FROM test_sessions s WHERE session_id=?", (attempt,)).fetchone()
    assert (status, results) == ("completed", 1)


def test_resume_gives_the_time_left_or_what_the_admin_chose(env):
    admin, path, test_id, student, attempt = flagged_attempt(env)
    submit(student, attempt)
    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET end_time=?, deadline_at=? WHERE session_id=?",
                   (now.isoformat(), (now + timedelta(minutes=12, seconds=10)).isoformat(), attempt))
    url = f"{DAY}/tests/{test_id}/attempts/{attempt}/resume"
    assert admin.post(url, json={}).json()["minutes"] == 13
    submit(student, attempt)
    assert admin.post(url, json={"minutes": 20}).json()["minutes"] == 20


def test_absent_list_names_who_has_not_started(env):
    admin, _, path = env
    test_id = upload(admin, mcq_rows(admin), groups=[{"department": "CSE", "section": "A"},
                                                      {"department": "ECE", "section": "A"}])
    make_live(path, test_id)
    start(client("MGMT00001"), test_id, "MGMT00001")
    body = admin.get(f"{DAY}/tests/{test_id}/absent").json()
    assert (body["assigned"], body["absent"]) == (2, 1)
    assert body["students"][0]["roll_number"] == "MGMT00003" and body["minutes_since_start"] >= 1


def test_department_comes_from_the_roster_branch_or_the_roll_number():
    assert exam_day.department("23E51A0561") == "CSE"
    assert exam_day.department("25E51A66B3") == "CSM"
    assert exam_day.department("26E55A6713") == "CSD"
    assert exam_day.department("23E51A0561", "ITP-CSE") == "ITP-CSE"
    assert exam_day.department("MGMT00001") == exam_day.OTHER


def test_results_workbook_has_batch_and_department_sheets(env, monkeypatch):
    admin, _, path = env
    test_id = upload(admin, mcq_rows(admin), groups=[{"department": "CSE", "section": "A"},
                                                      {"department": "CSE", "section": "B"},
                                                      {"department": "ECE", "section": "A"}])
    make_live(path, test_id)
    monkeypatch.setattr(exam_day, "_training_batches", lambda: {
        "MGMT00001": ("AIML 1", "CSE", "Asha"), "MGMT00002": ("AIML 2", "", "Bala")})
    for roll in ("MGMT00001", "MGMT00002"):
        student = client(roll)
        attempt = start(student, test_id, roll).json()["attempt_id"]
        submit(student, attempt)
    response = admin.get(f"{DAY}/tests/{test_id}/results.xlsx")
    assert response.status_code == 200, response.text
    workbook = load_workbook(BytesIO(response.content))
    names = workbook.sheetnames
    assert names[:2] == ["Summary", "All students"] and names[-1] == "Absent"
    assert {"Batch AIML 1", "Batch AIML 2", "Batch Other", "Dept CSE", "Dept ECE"} <= set(names)
    sheet = workbook["All students"]
    header = [cell.value for cell in sheet[1]]
    rows = {row[header.index("Roll Number")]: row for row in sheet.iter_rows(min_row=2, values_only=True)}
    assert len(rows) == 3
    assert rows["MGMT00001"][header.index("Batch")] == "AIML 1"
    assert rows["MGMT00001"][header.index("Department")] == "CSE"
    assert rows["MGMT00003"][header.index("Result")] == "Absent"
    assert [row[1] for row in workbook["Absent"].iter_rows(min_row=2, values_only=True)] == ["MGMT00003"]


def test_resume_picks_up_section_timers_where_they_stopped(env):
    admin, _, path = env
    rows = mcq_rows(admin)
    section = rows[0].get("section_name") or "Aptitude"
    test_id = upload(admin, rows, section_minutes={section: 15})
    make_live(path, test_id)
    student = client("MGMT00001")
    attempt = start(student, test_id, "MGMT00001").json()["attempt_id"]
    submit(student, attempt)
    # Closed 40 minutes ago, 10 minutes into its 15-minute section: that section is long expired by now.
    now = datetime.now(timezone.utc)
    with sqlite3.connect(path) as db:
        db.execute("UPDATE test_sessions SET start_time=?, end_time=?, deadline_at=? WHERE session_id=?",
                   ((now - timedelta(minutes=50)).isoformat(), (now - timedelta(minutes=40)).isoformat(),
                    (now - timedelta(minutes=35)).isoformat(), attempt))
    assert admin.post(f"{DAY}/tests/{test_id}/attempts/{attempt}/resume", json={}).json()["minutes"] == 5
    again = start(client("MGMT00001"), test_id, "MGMT00001").json()
    (clock,) = again["sections"]
    assert clock["opens_in"] < 0 and 4 * 60 < clock["closes_in"] <= 5 * 60 + 5
