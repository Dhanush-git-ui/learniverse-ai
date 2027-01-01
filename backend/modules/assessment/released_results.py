"""Finished tests whose marks a student may see, for many students at once (read only).

Marks of scheduled tests stay with the placement team until they are released, so unreleased tests
are only counted here, never scored: a score built on them would give the marks away.
Disqualified and restarted attempts, and practice tests a student builds alone, are left out.
"""
import json
from contextlib import contextmanager

from modules.assessment import db as _db

_BATCH = 200


def _marks(items) -> str:
    return ",".join(["%s"] * len(items))


def released_test_results(roll_numbers: list[str]) -> dict[str, dict]:
    """{roll: {tests, topics, withheld}}.

    tests: [{test_id, title, percentage, ended_at}], newest first, the latest attempt at each test.
    topics: [{test_id, ended_at, section, topic, total, credit}] for those attempts. A coding answer that
    passed only some of its test cases earns half a question; written answers are left out.
    """
    from modules.assessment import weekly_tests

    rolls = sorted({str(r or "").strip().upper() for r in roll_numbers} - {""})
    result = {roll: {"tests": [], "topics": [], "withheld": 0} for roll in rolls}
    for start in range(0, len(rolls), _BATCH):
        batch = rolls[start:start + _BATCH]
        with contextmanager(_db.get_db_cursor)() as db:
            db.execute(f"""
                SELECT session_id, UPPER(TRIM(student_roll_number)) AS roll, test_id, percentage,
                       COALESCE(end_time, start_time) AS ended_at
                FROM test_sessions
                WHERE UPPER(TRIM(student_roll_number)) IN ({_marks(batch)}) AND status IN ('completed', 'auto_submitted')
                  AND COALESCE(test_id, '') NOT LIKE %s AND COALESCE(test_id, '') NOT LIKE %s
                ORDER BY COALESCE(end_time, start_time) DESC
            """, (*batch, "restarted-%", weekly_tests.PRACTICE_PREFIX + "%"))
            latest: dict[tuple[str, str], dict] = {}
            for row in db.fetchall() or []:
                latest.setdefault((row["roll"], str(row["test_id"] or "")), dict(row))
            titles, released = _test_info(db, sorted({test_id for _, test_id in latest}))
            sessions: dict[str, dict] = {}
            for (roll, test_id), row in latest.items():
                if test_id.startswith("scheduled-") and not weekly_tests.is_weekly_test(test_id) and test_id not in released:
                    result[roll]["withheld"] += 1
                    continue
                sessions[str(row["session_id"])] = row
                result[roll]["tests"].append({
                    "test_id": test_id, "title": titles.get(test_id) or "Placement assessment",
                    "percentage": float(row["percentage"] or 0), "ended_at": str(row["ended_at"] or "")})
            ids = list(sessions)
            for at in range(0, len(ids), 500):
                part = ids[at:at + 500]
                db.execute(f"""
                    SELECT session_id, section, topic, COUNT(*) AS total,
                           SUM(CASE WHEN is_correct THEN 1.0 WHEN marks_awarded > 0 THEN 0.5 ELSE 0 END) AS credit
                    FROM question_responses
                    WHERE session_id IN ({_marks(part)}) AND COALESCE(correct_option, '') <> 'Evaluated by Rubrics'
                    GROUP BY session_id, section, topic
                """, tuple(part))
                for row in db.fetchall() or []:
                    attempt = sessions[str(row["session_id"])]
                    result[attempt["roll"]]["topics"].append({
                        "test_id": str(attempt["test_id"] or ""), "ended_at": str(attempt["ended_at"] or ""),
                        "section": row["section"], "topic": row["topic"],
                        "total": int(row["total"]), "credit": float(row["credit"] or 0)})
    return result


def _test_info(db, test_ids: list[str]) -> tuple[dict[str, str], set[str]]:
    """Titles, and which scheduled tests have had their marks released."""
    if not test_ids:
        return {}, set()
    db.execute(f"SELECT test_id, title, test_data FROM trainer_tests WHERE test_id IN ({_marks(test_ids)})", tuple(test_ids))
    titles, released = {}, set()
    for row in db.fetchall() or []:
        data = row["test_data"]
        data = json.loads(data) if isinstance(data, str) else (data or {})
        titles[row["test_id"]] = row["title"]
        if data.get("resultsPublished"):
            released.add(row["test_id"])
    return titles, released
