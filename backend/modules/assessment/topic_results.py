"""Per-topic exam results for one student, across every submitted attempt.

question_responses rows are written only when an attempt is submitted, so this
reads finished exams only. Results of scheduled ("scheduled-*") tests are kept
from students by the analytics route; callers pass include_withheld=True only
for the placement team.
"""
import json
from contextlib import contextmanager

from modules.assessment import db as _db

_IGNORED_TOPICS = {"", "general", "uploaded questions"}


def student_topic_results(roll_number: str, include_withheld: bool = False) -> list[dict]:
    """[{topic, section, total, correct}] for the student's submitted exams, by topic."""
    roll = (roll_number or "").strip().upper()
    if not roll:
        return []
    query = """
        SELECT qr.topic AS topic, qr.section AS section, COUNT(*) AS total,
               SUM(CASE WHEN qr.is_correct THEN 1 ELSE 0 END) AS correct
        FROM question_responses qr
        JOIN test_sessions ts ON ts.session_id = qr.session_id
        WHERE UPPER(ts.student_roll_number) = %s
    """
    params: list = [roll]
    if not include_withheld:
        query += " AND COALESCE(ts.test_id, '') NOT LIKE %s"
        params.append("scheduled-%")
    query += " GROUP BY qr.topic, qr.section"
    with contextmanager(_db.get_db_cursor)() as db:
        db.execute(query, tuple(params))
        rows = db.fetchall() or []
    results = []
    for row in rows:
        topic = str(row.get("topic") or "").strip()
        if topic.casefold() in _IGNORED_TOPICS:
            continue
        results.append({
            "topic": topic,
            "section": row.get("section") or "",
            "total": int(row.get("total") or 0),
            "correct": int(row.get("correct") or 0),
        })
    return results


def student_test_marks(roll_number: str, limit: int = 5) -> dict:
    """{marks, withheld} for one student's finished tests.

    marks: percentages the student may see, newest first, one per test (the latest attempt).
    withheld: how many finished tests have marks the placement team has not released.
    Disqualified and restarted attempts, and practice tests a student builds alone, are left out.
    """
    roll = (roll_number or "").strip().upper()
    if not roll:
        return {"marks": [], "withheld": 0}
    from modules.assessment import weekly_tests

    with contextmanager(_db.get_db_cursor)() as db:
        db.execute("""
            SELECT test_id, percentage FROM test_sessions
            WHERE UPPER(TRIM(student_roll_number)) = %s AND status IN ('completed', 'auto_submitted')
              AND COALESCE(test_id, '') NOT LIKE %s AND COALESCE(test_id, '') NOT LIKE %s
            ORDER BY COALESCE(end_time, start_time) DESC
        """, (roll, "restarted-%", weekly_tests.PRACTICE_PREFIX + "%"))
        latest: dict[str, float] = {}
        for row in db.fetchall() or []:
            latest.setdefault(str(row.get("test_id") or ""), float(row.get("percentage") or 0))
        scheduled = [test_id for test_id in latest
                     if test_id.startswith("scheduled-") and not weekly_tests.is_weekly_test(test_id)]
        released: set[str] = set()
        if scheduled:
            db.execute(f"SELECT test_id, test_data FROM trainer_tests WHERE test_id IN ({','.join(['%s'] * len(scheduled))})",
                       tuple(scheduled))
            for row in db.fetchall() or []:
                data = row.get("test_data")
                data = json.loads(data) if isinstance(data, str) else (data or {})
                if data.get("resultsPublished"):
                    released.add(str(row["test_id"]))
    withheld = set(scheduled) - released
    return {"marks": [mark for test_id, mark in latest.items() if test_id not in withheld][:limit],
            "withheld": len(withheld)}
