"""Per-topic exam results for one student, across every submitted attempt.

question_responses rows are written only when an attempt is submitted, so this
reads finished exams only. Results of scheduled ("scheduled-*") tests are kept
from students by the analytics route; callers pass include_withheld=True only
for the placement team.
"""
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
