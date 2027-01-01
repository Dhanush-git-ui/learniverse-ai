"""Collects evidence, keeps daily history and builds what students and placement staff see."""
from __future__ import annotations

import logging
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from functools import wraps
from typing import Any, Optional

from fastapi import HTTPException

from modules.readiness import engine, settings as settings_store

logger = logging.getLogger("learniverse.readiness")

CACHE_FOR = timedelta(minutes=10)
IST = timezone(timedelta(hours=5, minutes=30))
BATCH = 200


@contextmanager
def transaction():
    """A dict cursor in one transaction on the core database, or 503 without one."""
    from db_pool import get_db_conn, release_db_conn
    from psycopg2.extras import RealDictCursor

    conn = get_db_conn()
    if not conn:
        raise HTTPException(503, "Placement readiness needs the main database, which is not available.")
    try:
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            yield cur
    finally:
        release_db_conn(conn)


def guarded(fn):
    """A failed read becomes a clean 503, never a made-up score."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except HTTPException:
            raise
        except Exception as error:
            logger.exception("[readiness] %s failed (%s)", fn.__name__, type(error).__name__)
            raise HTTPException(503, "Placement readiness could not be loaded. Please retry.", headers={"Retry-After": "2"}) from error
    return wrapper


def today() -> date:
    return datetime.now(IST).date()


# ── Calculating ─────────────────────────────────────────────────────────────

def _evidence(people: list[dict]) -> dict[str, dict]:
    """Everything the engine needs, per student key. people: [{key, email}]."""
    from modules.analytics import practice_evidence
    from modules.assessment import released_test_results
    from modules.interview import marked_interviews_by_email

    keys = [p["key"] for p in people]
    practice = practice_evidence(keys)
    tests = released_test_results(keys)
    interviews = marked_interviews_by_email([p["email"] for p in people])
    submitted: dict[str, list] = {}
    reviews: dict[str, list] = {}
    with transaction() as cur:
        cur.execute("SELECT student_key, kind, status, score FROM pri_evidence WHERE student_key = ANY(%s)", (keys,))
        for row in cur.fetchall():
            submitted.setdefault(row["student_key"], []).append(row)
        cur.execute("SELECT student_key, criteria FROM pri_interview_reviews WHERE student_key = ANY(%s) ORDER BY created_at DESC", (keys,))
        for row in cur.fetchall():
            reviews.setdefault(row["student_key"], []).append(row)
    return {p["key"]: {**practice[p["key"]], "tests": tests[p["key"]]["topics"],
                       "ai_interviews": interviews.get(p["email"], []),
                       "staff_interviews": reviews.get(p["key"], []),
                       "submitted": submitted.get(p["key"], [])} for p in people}


def _company_scores(skills: dict, companies: list[dict]) -> dict[str, dict]:
    scores = {}
    for company in companies:
        if company["active"]:
            result = engine.company_readiness(skills, company)
            scores[company["slug"]] = {key: result[key] for key in ("score", "status", "complete", "meets_all")}
    return scores


def calculate(people: list[dict]) -> None:
    """Work out and store today's scores for these students."""
    from psycopg2.extras import Json, execute_values

    evidence = _evidence(people)
    with transaction() as cur:
        version = settings_store.current(cur)
        rows = []
        for key, found in evidence.items():
            skills = engine.score_skills(found)
            index = engine.overall(skills, version["settings"]["weights"])
            rows.append((key, today(), version["version_id"], index["score"], index["coverage"], Json(skills),
                         Json(_company_scores(skills, version["settings"]["companies"]))))
        execute_values(cur, """
            INSERT INTO pri_snapshots (student_key, day, version_id, overall, coverage, skills, companies) VALUES %s
            ON CONFLICT (student_key, day) DO UPDATE SET version_id = EXCLUDED.version_id, overall = EXCLUDED.overall,
                coverage = EXCLUDED.coverage, skills = EXCLUDED.skills, companies = EXCLUDED.companies, computed_at = NOW()
        """, sorted(rows, key=lambda row: row[0]))


def calculate_all() -> int:
    from modules.analytics import student_directory

    people = student_directory()
    for start in range(0, len(people), BATCH):
        calculate(people[start:start + BATCH])
    return len(people)


def _latest(cur, key: str) -> Optional[dict]:
    cur.execute("SELECT * FROM pri_snapshots WHERE student_key = %s ORDER BY day DESC LIMIT 1", (key,))
    return cur.fetchone()


def _fresh_snapshot(key: str, email: str, refresh: bool) -> dict:
    with transaction() as cur:
        version = settings_store.current(cur)["version_id"]
        row = _latest(cur, key)
    if (refresh or row is None or row["version_id"] != version or row["day"] != today()
            or datetime.now(timezone.utc) - row["computed_at"] > CACHE_FOR):
        calculate([{"key": key, "email": email}])
        with transaction() as cur:
            row = _latest(cur, key)
    return row


def _mark_stale(cur, key: str) -> None:
    """The next look at this student's scores works them out again."""
    cur.execute("UPDATE pri_snapshots SET computed_at = TIMESTAMPTZ 'epoch' WHERE student_key = %s AND day = %s", (key, today()))


# ── Student ─────────────────────────────────────────────────────────────────

def _baseline(cur, key: str) -> Optional[dict]:
    """The score to compare with: the newest at least 30 days old, else the oldest earlier one."""
    cur.execute("""
        SELECT day, overall, skills, version_id FROM pri_snapshots
        WHERE student_key = %s AND day < %s AND overall IS NOT NULL
        ORDER BY (day <= %s) DESC, CASE WHEN day <= %s THEN day END DESC NULLS LAST, day ASC LIMIT 1
    """, (key, today(), today() - timedelta(days=30), today() - timedelta(days=30)))
    return cur.fetchone()


def student_view(key: str, email: str, refresh: bool = False) -> dict[str, Any]:
    snapshot = _fresh_snapshot(key, email, refresh)
    skills = snapshot["skills"]
    with transaction() as cur:
        version = settings_store.current(cur)
        before = _baseline(cur, key)
        cur.execute("SELECT company FROM pri_targets WHERE student_key = %s", (key,))
        target_row = cur.fetchone()
    config = version["settings"]
    index = engine.overall(skills, config["weights"])
    companies = []
    for company in config["companies"]:
        if not company["active"]:
            continue
        result = engine.company_readiness(skills, company)
        # Both scores against today's benchmarks, so a change in the benchmarks never looks like progress.
        old = engine.company_readiness(before["skills"], company) if before else {}
        both_complete = result["complete"] and old.get("complete")
        companies.append({
            **{k: company[k] for k in ("slug", "name", "type", "verified", "source", "process", "links", "eligibility")}, **result,
            "change": result["score"] - old["score"] if both_complete else None,
            "steps": engine.company_steps(skills, result)})
    target = target_row["company"] if target_row else None
    chosen = next((c for c in companies if c["slug"] == target), None)
    change = None
    if before and index["score"] is not None:
        change = {"since": before["day"].isoformat(), "previous": before["overall"],
                  "points": index["score"] - before["overall"], "settings_changed": before["version_id"] != version["version_id"]}
    return {
        "overall": index, "change": change,
        "skills": [{"key": k, "label": engine.SKILLS[k], **skills[k]} for k in engine.SKILLS],
        "companies": companies, "target": chosen["slug"] if chosen else None,
        "next_steps": (chosen["steps"][:3] if chosen else engine.overall_steps(skills, index)),
        "settings_version": version["version_id"], "calculated_at": snapshot["computed_at"].isoformat(),
    }


def set_target(key: str, company: Optional[str]) -> None:
    with transaction() as cur:
        if company is None:
            cur.execute("DELETE FROM pri_targets WHERE student_key = %s", (key,))
            return
        known = {c["slug"] for c in settings_store.current(cur)["settings"]["companies"] if c["active"]}
        if company not in known:
            raise HTTPException(404, "That company is not on the list.")
        cur.execute("INSERT INTO pri_targets (student_key, company) VALUES (%s, %s) ON CONFLICT (student_key) "
                    "DO UPDATE SET company = EXCLUDED.company, updated_at = NOW()", (key, company))


def history(key: str) -> dict[str, Any]:
    """Daily scores for a year, and every released test, oldest first."""
    from modules.assessment import released_test_results

    with transaction() as cur:
        cur.execute("SELECT day, version_id, overall, coverage, skills, companies FROM pri_snapshots "
                    "WHERE student_key = %s AND day > %s ORDER BY day", (key, today() - timedelta(days=365)))
        points = [{"day": row["day"].isoformat(), "version": row["version_id"], "overall": row["overall"],
                   "coverage": row["coverage"],
                   "skills": {k: (row["skills"].get(k) or {}).get("score") for k in engine.SKILLS},
                   "companies": {slug: c["score"] if c["complete"] else None for slug, c in row["companies"].items()}}
                  for row in cur.fetchall()]
    results = released_test_results([key])[key]
    return {"points": points, "tests": results["tests"][::-1], "unreleased_tests": results["withheld"]}


_EVIDENCE = "evidence_id, kind, title, description, link, status, score, feedback, created_at, reviewed_at"


def interview_summary(key: str, email: str) -> dict[str, Any]:
    """AI and human interview marks side by side, never mixed."""
    from modules.interview import marked_interviews_by_email

    ai = engine.ai_interview(marked_interviews_by_email([email]).get(email, []))
    with transaction() as cur:
        cur.execute("SELECT criteria, notes, created_at FROM pri_interview_reviews WHERE student_key = %s ORDER BY created_at DESC", (key,))
        reviews = [dict(row) for row in cur.fetchall()]
    staff = engine.staff_interview(reviews)
    return {
        "criteria": [{"key": k, "label": label, "ai": ai["criteria"].get(k), "staff": staff["criteria"].get(k)}
                     for k, label in engine.INTERVIEW_CRITERIA.items()],
        "ai_count": ai["count"], "staff_count": len(reviews),
        "staff_notes": [{"notes": r["notes"], "created_at": r["created_at"].isoformat()} for r in reviews if r["notes"]][:5],
    }


def list_evidence(key: str) -> list[dict]:
    with transaction() as cur:
        cur.execute(f"SELECT {_EVIDENCE} FROM pri_evidence WHERE student_key = %s ORDER BY created_at DESC", (key,))
        return [dict(row) for row in cur.fetchall()]


def add_evidence(key: str, entry: dict) -> dict:
    import uuid

    with transaction() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"pri_evidence:{key}",))
        cur.execute("SELECT COUNT(*) AS n FROM pri_evidence WHERE student_key = %s", (key,))
        if cur.fetchone()["n"] >= 30:
            raise HTTPException(409, "You have reached 30 entries. Remove one to add another.")
        cur.execute(f"INSERT INTO pri_evidence (evidence_id, student_key, kind, title, description, link) "
                    f"VALUES (%s, %s, %s, %s, %s, %s) RETURNING {_EVIDENCE}",
                    (str(uuid.uuid4()), key, entry["kind"], entry["title"], entry["description"], entry["link"]))
        row = dict(cur.fetchone())
        _mark_stale(cur, key)
        return row


def delete_evidence(key: str, evidence_id: str) -> None:
    with transaction() as cur:
        cur.execute("DELETE FROM pri_evidence WHERE evidence_id = %s AND student_key = %s", (evidence_id, key))
        if cur.rowcount == 0:
            raise HTTPException(404, "Entry not found.")
        _mark_stale(cur, key)


# ── Placement staff ─────────────────────────────────────────────────────────

def _people(key: str) -> dict:
    from modules.analytics import student_directory

    wanted = key.strip().upper()
    for person in student_directory():
        if wanted in (person["key"], person["roll_number"]):
            return person
    raise HTTPException(404, "No student account has this roll number.")


def class_view() -> dict[str, Any]:
    """Every student's stored scores and the settings they are read with. Nothing is recalculated here."""
    from modules.analytics import student_directory

    people = student_directory()
    with transaction() as cur:
        version = settings_store.current(cur)
        cur.execute("SELECT DISTINCT ON (student_key) student_key, day, overall, coverage, skills, companies, version_id, computed_at "
                    "FROM pri_snapshots ORDER BY student_key, day DESC")
        latest = {row["student_key"]: row for row in cur.fetchall()}
        cur.execute("SELECT student_key, company FROM pri_targets")
        targets = {row["student_key"]: row["company"] for row in cur.fetchall()}
        cur.execute("SELECT COUNT(*) AS n FROM pri_evidence WHERE status = 'pending'")
        pending = cur.fetchone()["n"]
    students = []
    for person in people:
        row = latest.get(person["key"])
        skills = {k: (row["skills"].get(k) or {}).get("score") if row else None for k in engine.SKILLS}
        overall = row["overall"] if row else None
        students.append({
            **{k: person[k] for k in ("key", "roll_number", "name", "branch", "year", "section")},
            "overall": overall, "classification": None if overall is None else engine.band(engine.CLASSES, overall),
            "coverage": row["coverage"] if row else 0, "skills": skills,
            "companies": row["companies"] if row else {}, "target": targets.get(person["key"]),
            "current_settings": bool(row) and row["version_id"] == version["version_id"],
            "calculated_on": row["day"].isoformat() if row else None})
    return {
        "students": students, "pending_reviews": pending, "settings_version": version["version_id"],
        "last_calculated": max((r["computed_at"] for r in latest.values()), default=None),
        "skills": [{"key": k, "label": v} for k, v in engine.SKILLS.items()],
        "companies": [{"slug": c["slug"], "name": c["name"]} for c in version["settings"]["companies"] if c["active"]],
        "classes": [label for _, label in engine.CLASSES],
    }


def admin_student(key: str) -> dict[str, Any]:
    person = _people(key)
    return {"student": person, "view": student_view(person["key"], person["email"]), "history": history(person["key"]),
            "evidence": list_evidence(person["key"]), "interviews": interview_summary(person["key"], person["email"])}


def add_interview_review(key: str, criteria: dict, notes: str, author: str) -> None:
    import uuid
    from psycopg2.extras import Json

    person = _people(key)
    with transaction() as cur:
        cur.execute("INSERT INTO pri_interview_reviews (review_id, student_key, criteria, notes, reviewed_by) VALUES (%s, %s, %s, %s, %s)",
                    (str(uuid.uuid4()), person["key"], Json(criteria), notes, author))
        _mark_stale(cur, person["key"])


def review_queue(status: str) -> list[dict]:
    from modules.analytics import student_directory

    with transaction() as cur:
        cur.execute(f"SELECT student_key, {_EVIDENCE} FROM pri_evidence WHERE status = %s ORDER BY created_at LIMIT 300", (status,))
        rows = [dict(row) for row in cur.fetchall()]
    people = {p["key"]: p for p in student_directory()} if rows else {}
    for row in rows:
        person = people.get(row["student_key"], {})
        row.update(name=person.get("name", ""), roll_number=person.get("roll_number", row["student_key"]), branch=person.get("branch", ""))
    return rows


def review_evidence(evidence_id: str, accepted: bool, score: Optional[int], feedback: str, author: str) -> None:
    with transaction() as cur:
        cur.execute("UPDATE pri_evidence SET status = %s, score = %s, feedback = %s, reviewed_by = %s, reviewed_at = NOW() "
                    "WHERE evidence_id = %s RETURNING student_key",
                    ("verified" if accepted else "rejected", score if accepted else None, feedback, author, evidence_id))
        row = cur.fetchone()
        if row is None:
            raise HTTPException(404, "This entry was removed by the student.")
        _mark_stale(cur, row["student_key"])
