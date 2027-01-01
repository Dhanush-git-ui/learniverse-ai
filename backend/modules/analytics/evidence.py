"""Practice records and the student list, for many students at once (read only, PostgreSQL)."""
from __future__ import annotations

from contextlib import contextmanager

from modules.analytics.teacher import topic_key


@contextmanager
def _cursor():
    from modules.analytics.service import AnalyticsUnavailableError, _conn, _release
    from psycopg2.extras import RealDictCursor

    conn = _conn()
    if not conn:
        raise AnalyticsUnavailableError("Analytics database is unavailable.")
    failed = True
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            yield cur
        failed = False
    finally:
        _release(conn, close=failed)


def practice_evidence(student_keys: list[str]) -> dict[str, dict]:
    """{student key: {solved {level: n}, quizzes [{topic, answered, correct}], active_days, ever_active}}.

    solved holds only problems whose examples passed on the server; a self-reported one never counts.
    quizzes hold the latest answer to each question, so revising helps and repeating does not.
    """
    keys = sorted({str(k or "").strip().upper() for k in student_keys} - {""})
    result = {k: {"solved": {}, "quizzes": [], "active_days": 0, "ever_active": False} for k in keys}
    if not keys:
        return result
    with _cursor() as cur:
        cur.execute("""
            SELECT UPPER(TRIM(user_id)) AS key, LOWER(difficulty) AS level, COUNT(DISTINCT problem_id) AS solved
            FROM top100_progress
            WHERE UPPER(TRIM(user_id)) = ANY(%s) AND (LOWER(status) = 'solved' OR best_verdict IN ('examples_passed', 'accepted'))
            GROUP BY 1, 2
        """, (keys,))
        for row in cur.fetchall():
            result[row["key"]]["solved"][row["level"] or ""] = int(row["solved"])
        cur.execute("""
            SELECT key, topic_slug, COUNT(*) AS answered, COUNT(*) FILTER (WHERE is_correct) AS correct
            FROM (SELECT DISTINCT ON (UPPER(TRIM(user_id)), topic_slug, question_id)
                         UPPER(TRIM(user_id)) AS key, topic_slug, is_correct
                  FROM mcq_attempts WHERE UPPER(TRIM(user_id)) = ANY(%s) AND is_correct IS NOT NULL
                  ORDER BY UPPER(TRIM(user_id)), topic_slug, question_id, ts DESC, id DESC) latest
            GROUP BY key, topic_slug
        """, (keys,))
        for row in cur.fetchall():
            topic = topic_key(row["topic_slug"])
            if topic:
                result[row["key"]]["quizzes"].append(
                    {"topic": topic, "answered": int(row["answered"]), "correct": int(row["correct"])})
        cur.execute("""
            SELECT key, COUNT(DISTINCT day) FILTER (WHERE day > (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 30) AS days
            FROM (SELECT UPPER(TRIM(user_id)) AS key, (started_at AT TIME ZONE 'Asia/Kolkata')::date AS day
                  FROM topic_views WHERE UPPER(TRIM(user_id)) = ANY(%s)
                  UNION SELECT UPPER(TRIM(user_id)), (ts AT TIME ZONE 'Asia/Kolkata')::date
                  FROM mcq_attempts WHERE UPPER(TRIM(user_id)) = ANY(%s)
                  UNION SELECT UPPER(TRIM(user_id)), (ts AT TIME ZONE 'Asia/Kolkata')::date
                  FROM coding_submissions WHERE UPPER(TRIM(user_id)) = ANY(%s)) activity
            GROUP BY key
        """, (keys, keys, keys))
        for row in cur.fetchall():
            result[row["key"]].update(active_days=int(row["days"]), ever_active=True)
    return result


def student_directory() -> list[dict]:
    """Every student account: {key, roll_number, name, email, branch, year, section}.

    key is what their records are stored under. An account that signed in without a roster entry has an
    internal key, so its roll number is read from the college email.
    """
    from modules.identity import parse_student_credentials

    with _cursor() as cur:
        cur.execute("SELECT id, roll_number, name, email, branch FROM users WHERE role = 'student' ORDER BY roll_number")
        users = [dict(row) for row in cur.fetchall()]
        cur.execute("SELECT UPPER(TRIM(roll_number)) AS roll, academic_year, department, section FROM student_cohort_memberships")
        cohorts = {row["roll"]: row for row in cur.fetchall()}
    people = []
    for user in users:
        key = str(user["id"]).strip().upper()
        roll = str(user["roll_number"] or "").strip().upper() or key
        parsed = parse_student_credentials(roll)
        if not parsed.get("isValid") and str(user["email"] or "").lower().endswith("@hitam.org"):
            from_email = parse_student_credentials(user["email"])
            if from_email.get("isValid"):
                parsed, roll = from_email, from_email["rollNumber"]
        cohort = cohorts.get(roll) or cohorts.get(key) or {}
        people.append({
            "key": key, "roll_number": roll, "name": user["name"] or "", "email": str(user["email"] or "").strip().lower(),
            "branch": cohort.get("department") or parsed.get("branchName") or user["branch"] or "",
            "year": cohort.get("academic_year") or parsed.get("currentStudyYear") or "",
            "section": str(cohort.get("section") or "").strip().upper()})
    return people
