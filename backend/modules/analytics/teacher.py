"""Teacher dashboard: how the class and each student is doing.

Every route here needs an administrator token (identity.require_admin on the router).
The data comes from tables that already exist: users, topic_views, mcq_attempts,
chat_messages, coding_submissions, top100_progress, test_sessions, question_responses,
section_results, trainer_tests, student_cohort_memberships, and interview sessions
through modules.interview. Nothing here writes.

SQL fetches raw counts; the pure functions below (build_*, risk_for, topic_key, ...) turn
them into what the pages show, so they can be tested without a database.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any, Iterable, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from modules.identity import require_admin

logger = logging.getLogger("learniverse.analytics.teacher")

router = APIRouter(
    prefix="/api/analytics/admin/teacher",
    tags=["Teacher dashboard"],
    dependencies=[Depends(require_admin)],
)

PASS_MARK = 40.0
MAX_STUDENTS = 3000

# The 18 topic guides, in teaching order (src/data/syllabus.ts and src/services/TopicService.ts).
TOPICS: list[dict[str, str]] = [
    {"slug": "complexity-analysis", "title": "Complexity Analysis", "track": "dsa"},
    {"slug": "searching-algorithms", "title": "Searching Algorithms", "track": "dsa"},
    {"slug": "sorting-algorithms", "title": "Sorting Algorithms", "track": "dsa"},
    {"slug": "hash-tables", "title": "Hash Tables", "track": "dsa"},
    {"slug": "linked-lists", "title": "Linked Lists", "track": "dsa"},
    {"slug": "stack-queue", "title": "Stack & Queue", "track": "dsa"},
    {"slug": "binary-trees", "title": "Binary Trees", "track": "dsa"},
    {"slug": "graph-algorithms", "title": "Graph Algorithms", "track": "dsa"},
    {"slug": "greedy-algorithms", "title": "Greedy Algorithms", "track": "dsa"},
    {"slug": "dynamic-programming", "title": "Dynamic Programming", "track": "dsa"},
    {"slug": "quantitative-aptitude", "title": "Quantitative Aptitude", "track": "placement"},
    {"slug": "logical-reasoning", "title": "Logical Reasoning", "track": "placement"},
    {"slug": "verbal-ability", "title": "Verbal Ability", "track": "placement"},
    {"slug": "sql-queries", "title": "SQL Queries", "track": "placement"},
    {"slug": "dbms-fundamentals", "title": "DBMS Fundamentals", "track": "placement"},
    {"slug": "operating-systems", "title": "Operating Systems", "track": "placement"},
    {"slug": "computer-networks", "title": "Computer Networks", "track": "placement"},
    {"slug": "oop-concepts", "title": "OOP Concepts", "track": "placement"},
]
TOPIC_SLUGS = [t["slug"] for t in TOPICS]
TOPIC_BY_SLUG = {t["slug"]: t for t in TOPICS}
# Older clients logged topic names rather than slugs.
_TOPIC_ALIASES = {
    "linked-list": "linked-lists", "stack": "stack-queue", "queue": "stack-queue", "stacks-queues": "stack-queue",
    "tree": "binary-trees", "trees": "binary-trees", "bst": "binary-trees", "avl-tree": "binary-trees",
    "sorting": "sorting-algorithms", "searching": "searching-algorithms", "graph": "graph-algorithms",
    "graphs": "graph-algorithms", "hashing": "hash-tables", "dp": "dynamic-programming", "greedy": "greedy-algorithms",
    "oops": "oop-concepts", "dbms": "dbms-fundamentals", "sql": "sql-queries", "os": "operating-systems",
    "cn": "computer-networks", "aptitude": "quantitative-aptitude",
}

COMPLETED_TEST_STATUSES = ("completed", "auto_submitted", "disqualified")
SCORE_BUCKETS = [(0, 20), (20, 40), (40, 60), (60, 80), (80, 101)]


# ──────────────────────────────────────────────────────────────────────────────
# Pure helpers
# ──────────────────────────────────────────────────────────────────────────────
def topic_key(value: Any) -> Optional[str]:
    """The topic slug for a logged slug or title, or None when it is not one of the 18 topics."""
    text = str(value or "").strip().lower().replace("&", " ")
    slug = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    slug = _TOPIC_ALIASES.get(slug, slug)
    return slug if slug in TOPIC_BY_SLUG else None


def pct(part: float, whole: float) -> Optional[float]:
    return round(100.0 * part / whole, 1) if whole else None


def _num(value) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _iso(value) -> Optional[str]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()
    return str(value)


def _as_dt(value) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def latest(*values) -> Optional[datetime]:
    stamps = [d for d in (_as_dt(v) for v in values) if d is not None]
    return max(stamps) if stamps else None


def topic_status(answered: int, accuracy: Optional[float], viewed_seconds: int) -> str:
    if answered >= 3 and accuracy is not None and accuracy < 50:
        return "weak"
    if answered >= 5 and accuracy is not None and accuracy >= 75:
        return "strong"
    if answered > 0:
        return "practising"
    if viewed_seconds > 0:
        return "viewed"
    return "not_started"


def risk_for(row: dict, now: Optional[datetime] = None) -> dict:
    """Why a teacher should look at this student: level high, watch or ok, with plain reasons."""
    now = now or datetime.now(timezone.utc)
    high, watch = [], []
    last = _as_dt(row.get("last_active_at"))
    if last is None:
        high.append("Never active")
    else:
        idle = (now - last).days
        if idle >= 14:
            high.append(f"No activity for {idle} days")
        elif idle >= 7:
            watch.append(f"No activity for {idle} days")
    accuracy, answered = row.get("quiz_accuracy"), int(row.get("quiz_answered") or 0)
    if accuracy is not None and answered >= 10:
        if accuracy < 35:
            high.append(f"Quiz accuracy {accuracy:g}%")
        elif accuracy < 50:
            watch.append(f"Quiz accuracy {accuracy:g}%")
    avg_test = row.get("avg_test_pct")
    if avg_test is not None and int(row.get("tests_taken") or 0) > 0 and avg_test < PASS_MARK:
        high.append(f"Average test score {avg_test:g}%")
    if last is not None and int(row.get("topics_covered") or 0) < 3 and int(row.get("top100_solved") or 0) < 5:
        watch.append("Has barely started the topics and coding practice")
    level = "high" if high else "watch" if watch else "ok"
    return {"level": level, "reasons": high + watch}


def build_topic_rows(topic_rows: Iterable[dict]) -> dict[str, dict[str, dict]]:
    """Per student id, per topic slug: answered, correct, viewed seconds, last activity."""
    result: dict[str, dict[str, dict]] = {}
    for row in topic_rows:
        slug = topic_key(row.get("topic_slug"))
        if slug is None:
            continue
        cell = result.setdefault(str(row["uid"]), {}).setdefault(
            slug, {"answered": 0, "correct": 0, "viewed_seconds": 0, "time_taken_s": 0, "hints": 0, "last_at": None})
        cell["answered"] += int(row.get("answered") or 0)
        cell["correct"] += int(row.get("correct") or 0)
        cell["viewed_seconds"] += int(row.get("viewed_seconds") or 0)
        cell["time_taken_s"] += int(row.get("time_taken_s") or 0)
        cell["hints"] += int(row.get("hints") or 0)
        cell["last_at"] = latest(cell["last_at"], row.get("last_at"))
    return result


def build_student_row(base: dict, stats: dict, topics: dict[str, dict], interviews: Optional[dict],
                      now: Optional[datetime] = None) -> dict:
    """One roster row: identity, the headline numbers and a risk flag."""
    answered = sum(c["answered"] for c in topics.values())
    correct = sum(c["correct"] for c in topics.values())
    covered = sum(1 for c in topics.values() if c["answered"] > 0 or c["viewed_seconds"] > 0)
    interviews = interviews or {}
    row = {
        "user_id": base["uid"],
        "roll_number": base.get("roll_number") or "",
        "name": base.get("name") or "",
        "email": base.get("email") or "",
        "branch": base.get("branch") or base.get("department") or "",
        "year": base.get("academic_year") or "",
        "section": base.get("section") or "",
        "top100_solved": int(stats.get("top100_solved") or 0),
        "top100_attempted": int(stats.get("top100_attempted") or 0),
        "topics_covered": covered,
        "topics_total": len(TOPICS),
        "quiz_answered": answered,
        "quiz_accuracy": pct(correct, answered),
        "tests_taken": int(stats.get("tests_taken") or 0),
        "avg_test_pct": round(_num(stats["avg_test_pct"]), 1) if stats.get("avg_test_pct") is not None else None,
        "interviews_taken": int(interviews.get("taken") or 0),
        "avg_interview_score": interviews.get("average_score"),
        "tutor_messages": int(stats.get("tutor_messages") or 0),
        "study_minutes": int(_num(stats.get("study_seconds")) // 60),
    }
    last = latest(stats.get("last_active_at"), interviews.get("last_at"))
    row["last_active_at"] = _iso(last)
    row["risk"] = risk_for(row, now)
    return row


def weakest_topics(topics_by_student: dict[str, dict[str, dict]], limit: int = 5, min_answers: int = 5) -> list[dict]:
    """Class-wide topics with the lowest quiz accuracy (enough answers to mean something)."""
    totals = build_topic_summary(topics_by_student)
    ranked = [t for t in totals if t["answered"] >= min_answers and t["accuracy"] is not None]
    ranked.sort(key=lambda t: (t["accuracy"], -t["answered"]))
    return ranked[:limit]


def build_topic_summary(topics_by_student: dict[str, dict[str, dict]]) -> list[dict]:
    """For each of the 18 topics: how many students touched it, answers, accuracy, strugglers."""
    rows = []
    for topic in TOPICS:
        slug = topic["slug"]
        cells = [cells[slug] for cells in topics_by_student.values() if slug in cells]
        answered = sum(c["answered"] for c in cells)
        correct = sum(c["correct"] for c in cells)
        struggling = sum(1 for c in cells if c["answered"] >= 3 and pct(c["correct"], c["answered"]) < 50)
        rows.append({
            **topic,
            "students_started": sum(1 for c in cells if c["answered"] > 0 or c["viewed_seconds"] > 0),
            "students_practised": sum(1 for c in cells if c["answered"] > 0),
            "students_struggling": struggling,
            "answered": answered,
            "accuracy": pct(correct, answered),
            "avg_seconds_per_question": round(sum(c["time_taken_s"] for c in cells) / answered, 1) if answered else None,
            "hint_rate": pct(sum(c["hints"] for c in cells), answered),
            "study_minutes": sum(c["viewed_seconds"] for c in cells) // 60,
        })
    return rows


def build_overview(students: list[dict], topics_by_student: dict[str, dict[str, dict]],
                   activity: list[dict], top100_difficulty: list[dict]) -> dict:
    now = datetime.now(timezone.utc)
    week_ago = now - timedelta(days=7)

    def avg(values):
        values = [v for v in values if v is not None]
        return round(sum(values) / len(values), 1) if values else None

    active_week = sum(1 for s in students if (_as_dt(s["last_active_at"]) or datetime.min.replace(tzinfo=timezone.utc)) >= week_ago)
    flagged = [s for s in students if s["risk"]["level"] != "ok"]
    flagged.sort(key=lambda s: (s["risk"]["level"] != "high", -len(s["risk"]["reasons"]), s["roll_number"]))
    coverage = [0] * (len(TOPICS) + 1)
    for s in students:
        coverage[min(s["topics_covered"], len(TOPICS))] += 1
    return {
        "kpis": {
            "students": len(students),
            "active_7d": active_week,
            "avg_top100_solved": avg([s["top100_solved"] for s in students]),
            "top100_total": 175,
            "avg_topics_covered": avg([s["topics_covered"] for s in students]),
            "topics_total": len(TOPICS),
            "quiz_accuracy": pct(
                sum(c["correct"] for cells in topics_by_student.values() for c in cells.values()),
                sum(c["answered"] for cells in topics_by_student.values() for c in cells.values())),
            "quiz_answers": sum(s["quiz_answered"] for s in students),
            "avg_test_pct": avg([s["avg_test_pct"] for s in students]),
            "tests_taken": sum(s["tests_taken"] for s in students),
            "interviews_taken": sum(s["interviews_taken"] for s in students),
            "needs_attention": sum(1 for s in students if s["risk"]["level"] == "high"),
            "watch": sum(1 for s in students if s["risk"]["level"] == "watch"),
        },
        "activity": activity,
        "weakest_topics": weakest_topics(topics_by_student),
        "needs_attention": flagged[:12],
        "top_students": sorted(students, key=lambda s: (-s["top100_solved"], -(s["quiz_accuracy"] or 0)))[:5],
        "coverage_histogram": [{"topics": i, "students": n} for i, n in enumerate(coverage)],
        "top100_by_difficulty": top100_difficulty,
    }


def build_test_summary(rows: list[dict]) -> list[dict]:
    """Per test: attempts, average, median, pass rate, score spread and proctoring events."""
    by_test: dict[str, dict] = {}
    for row in rows:
        test = by_test.setdefault(str(row["test_id"]), {
            "test_id": str(row["test_id"]), "title": row.get("title") or str(row["test_id"]),
            "scores": [], "violations": 0, "disqualified": 0, "last_at": None})
        test["scores"].append(_num(row.get("percentage")))
        test["violations"] += int(row.get("tab_switch_count") or 0) + int(row.get("fullscreen_exit_count") or 0)
        test["disqualified"] += 1 if row.get("status") == "disqualified" else 0
        test["last_at"] = latest(test["last_at"], row.get("end_time"))
    result = []
    for test in by_test.values():
        scores = test.pop("scores")
        test["taken"] = len(scores)
        test["avg_pct"] = round(sum(scores) / len(scores), 1)
        test["median_pct"] = round(median(scores), 1)
        test["best_pct"] = round(max(scores), 1)
        test["pass_rate"] = pct(sum(1 for s in scores if s >= PASS_MARK), len(scores))
        test["distribution"] = [
            {"range": f"{lo}-{min(hi, 100)}", "students": sum(1 for s in scores if lo <= s < hi)} for lo, hi in SCORE_BUCKETS]
        test["last_at"] = _iso(test["last_at"])
        result.append(test)
    result.sort(key=lambda t: t["last_at"] or "", reverse=True)
    return result


def build_top100(catalog: dict[str, dict], rows: list[dict], cohort_size: int) -> dict:
    """Per catalog problem: who attempted and solved it, plus totals by difficulty and category."""
    stats = {str(r["problem_id"]): r for r in rows}
    problems = []
    for pid, item in sorted(catalog.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 10**6):
        row = stats.get(pid, {})
        attempted = int(row.get("attempted_students") or 0)
        solved = int(row.get("solved_students") or 0)
        problems.append({
            "problem_id": pid, "title": item.get("title", ""), "difficulty": item.get("difficulty", ""),
            "category": item.get("category", ""), "attempted_students": attempted, "solved_students": solved,
            "total_attempts": int(row.get("total_attempts") or 0),
            "solve_rate": pct(solved, attempted), "reach": pct(attempted, cohort_size),
        })

    def group(key: str) -> list[dict]:
        groups: dict[str, dict] = {}
        for p in problems:
            g = groups.setdefault(p[key] or "Other", {"name": p[key] or "Other", "problems": 0, "attempts": 0, "solves": 0})
            g["problems"] += 1
            g["attempts"] += p["attempted_students"]
            g["solves"] += p["solved_students"]
        for g in groups.values():
            g["solve_rate"] = pct(g["solves"], g["attempts"])
        return list(groups.values())

    tried = [p for p in problems if p["attempted_students"] >= 3]
    hardest = sorted(tried, key=lambda p: (p["solve_rate"] or 0, -p["attempted_students"]))[:10]
    return {
        "cohort_size": cohort_size,
        "problems": problems,
        "by_difficulty": sorted(group("difficulty"), key=lambda g: ["Easy", "Medium", "Hard"].index(g["name"])
                                if g["name"] in ("Easy", "Medium", "Hard") else 9),
        "by_category": sorted(group("category"), key=lambda g: -g["problems"]),
        "hardest": hardest,
        "untouched": sum(1 for p in problems if p["attempted_students"] == 0),
    }


# ──────────────────────────────────────────────────────────────────────────────
# Database access
# ──────────────────────────────────────────────────────────────────────────────
class _Db:
    """A RealDictCursor on the analytics database, or 503 when it is not configured or reachable."""

    def __enter__(self):
        from db_pool import get_db_conn
        from psycopg2.extras import RealDictCursor
        self.conn = get_db_conn()
        if not self.conn:
            raise HTTPException(503, "Student analytics database is unavailable.")
        self.cur = self.conn.cursor(cursor_factory=RealDictCursor)
        return self

    def __exit__(self, *exc):
        from db_pool import release_db_conn
        try:
            self.cur.close()
            self.conn.rollback()
        finally:
            release_db_conn(self.conn)
        return False

    def rows(self, sql: str, params: Iterable = ()) -> list[dict]:
        self.cur.execute(sql, tuple(params))
        return [dict(r) for r in self.cur.fetchall()]

    def has_table(self, name: str) -> bool:
        self.cur.execute("SELECT to_regclass(%s) IS NOT NULL AS present", (name,))
        return bool(self.cur.fetchone()["present"])


def _students_cte(db: _Db, branch: str, year: str, section: str, search: str = "",
                  roll: str = "") -> tuple[str, list]:
    """SQL for the `students` and `keys` CTEs (a student's rows may be keyed by id or roll number)."""
    cohort = db.has_table("student_cohort_memberships")
    join = ("LEFT JOIN student_cohort_memberships cm ON UPPER(TRIM(cm.roll_number)) = UPPER(TRIM(u.roll_number))"
            if cohort else "")
    cols = "cm.academic_year, cm.department, cm.section" if cohort else \
        "NULL::text AS academic_year, NULL::text AS department, NULL::text AS section"
    where, params = ["u.role = 'student'"], []
    if branch:
        where.append("(LOWER(u.branch) LIKE %s" + (" OR LOWER(cm.department) LIKE %s)" if cohort else ")"))
        params += [f"%{branch.lower()}%"] * (2 if cohort else 1)
    if year and cohort:
        where.append("LOWER(cm.academic_year) LIKE %s")
        params.append(f"%{year.lower()}%")
    if section and cohort:
        where.append("UPPER(TRIM(cm.section)) = %s")
        params.append(section.strip().upper())
    if search:
        where.append("(UPPER(u.roll_number) LIKE %s OR LOWER(u.name) LIKE %s OR LOWER(u.email) LIKE %s)")
        params += [f"%{search.upper()}%", f"%{search.lower()}%", f"%{search.lower()}%"]
    if roll:
        where.append("UPPER(TRIM(u.roll_number)) = %s")
        params.append(roll.strip().upper())
    sql = f"""
        students AS (
            SELECT u.id AS uid, u.roll_number, u.name, u.email, u.branch, u.created_at, u.last_seen_at, {cols}
            FROM users u {join}
            WHERE {' AND '.join(where)}
            ORDER BY u.roll_number
            LIMIT {MAX_STUDENTS}
        ),
        keys AS (
            SELECT DISTINCT s.uid, UPPER(TRIM(k)) AS key
            FROM students s CROSS JOIN LATERAL unnest(ARRAY[s.uid, s.roll_number]) AS k
            WHERE k IS NOT NULL AND TRIM(k) <> ''
        )"""
    return sql, params


def _collect(db: _Db, branch="", year="", section="", search="", roll="") -> tuple[list[dict], dict, dict]:
    """Base rows, per-student stats and per-student topic cells for a cohort."""
    cte, params = _students_cte(db, branch, year, section, search, roll)
    base = db.rows(f"WITH {cte} SELECT * FROM students", params)
    if not base:
        return [], {}, {}
    status_list = ", ".join(f"'{s}'" for s in COMPLETED_TEST_STATUSES)
    stats_rows = db.rows(f"""
        WITH {cte},
        tv AS (SELECT k.uid, COALESCE(SUM(t.duration_seconds), 0) AS study_seconds, MAX(t.started_at) AS last_ts
               FROM topic_views t JOIN keys k ON UPPER(TRIM(t.user_id)) = k.key GROUP BY k.uid),
        mq AS (SELECT k.uid, MAX(m.ts) AS last_ts
               FROM mcq_attempts m JOIN keys k ON UPPER(TRIM(m.user_id)) = k.key GROUP BY k.uid),
        cs AS (SELECT k.uid, MAX(c.ts) AS last_ts
               FROM coding_submissions c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key GROUP BY k.uid),
        ch AS (SELECT k.uid, COUNT(*) FILTER (WHERE c.role = 'user') AS tutor_messages, MAX(c.ts) AS last_ts
               FROM chat_messages c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key GROUP BY k.uid),
        tp AS (SELECT k.uid, COUNT(DISTINCT p.problem_id) FILTER (WHERE LOWER(p.status) = 'solved') AS top100_solved,
                      COUNT(DISTINCT p.problem_id) AS top100_attempted, MAX(p.last_ts) AS last_ts
               FROM top100_progress p JOIN keys k ON UPPER(TRIM(p.user_id)) = k.key GROUP BY k.uid),
        ts AS (SELECT s.uid, COUNT(*) AS tests_taken, AVG(t.percentage) AS avg_test_pct, MAX(t.end_time) AS last_ts
               FROM test_sessions t JOIN students s ON UPPER(TRIM(t.student_roll_number)) = UPPER(TRIM(s.roll_number))
               WHERE t.status IN ({status_list}) GROUP BY s.uid)
        SELECT s.uid, tv.study_seconds, ch.tutor_messages, tp.top100_solved, tp.top100_attempted,
               ts.tests_taken, ts.avg_test_pct,
               GREATEST(tv.last_ts, mq.last_ts, cs.last_ts, ch.last_ts, tp.last_ts, ts.last_ts) AS last_active_at
        FROM students s
        LEFT JOIN tv ON tv.uid = s.uid LEFT JOIN mq ON mq.uid = s.uid LEFT JOIN cs ON cs.uid = s.uid
        LEFT JOIN ch ON ch.uid = s.uid LEFT JOIN tp ON tp.uid = s.uid LEFT JOIN ts ON ts.uid = s.uid
    """, params)
    topic_rows = db.rows(f"""
        WITH {cte}
        SELECT k.uid, m.topic_slug, COUNT(*) AS answered, COUNT(*) FILTER (WHERE m.is_correct) AS correct,
               COALESCE(SUM(m.time_taken_s), 0) AS time_taken_s, COUNT(*) FILTER (WHERE m.hint_used) AS hints,
               0 AS viewed_seconds, MAX(m.ts) AS last_at
        FROM mcq_attempts m JOIN keys k ON UPPER(TRIM(m.user_id)) = k.key
        GROUP BY k.uid, m.topic_slug
        UNION ALL
        SELECT k.uid, t.topic_slug, 0, 0, 0, 0, GREATEST(COALESCE(SUM(t.duration_seconds), 0), 1), MAX(t.started_at)
        FROM topic_views t JOIN keys k ON UPPER(TRIM(t.user_id)) = k.key
        GROUP BY k.uid, t.topic_slug
    """, params)
    return base, {str(r["uid"]): r for r in stats_rows}, build_topic_rows(topic_rows)


def _interviews(rolls: Optional[list[str]]) -> dict[str, dict]:
    try:
        from modules.interview import interview_summary_by_roll
        return interview_summary_by_roll(rolls)
    except Exception as exc:  # interviews live in their own store; the dashboard still works without them
        logger.warning("Interview summary unavailable (%s)", type(exc).__name__)
        return {}


def _roster(db: _Db, branch="", year="", section="", search="") -> tuple[list[dict], dict]:
    base, stats, topics = _collect(db, branch, year, section, search)
    interviews = _interviews([b["roll_number"] for b in base])
    now = datetime.now(timezone.utc)
    rows = [build_student_row(b, stats.get(str(b["uid"]), {}), topics.get(str(b["uid"]), {}),
                              interviews.get(str(b["roll_number"] or "").strip().upper()), now) for b in base]
    return rows, topics


def _guard(fn):
    """Turn database failures into a clean 503 rather than a stack trace."""
    from functools import wraps

    @wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except HTTPException:
            raise
        except Exception:
            logger.exception("[teacher] %s failed", fn.__name__)
            raise HTTPException(503, "Student analytics could not be loaded. Please retry.")
    return wrapper


# ──────────────────────────────────────────────────────────────────────────────
# Routes
# ──────────────────────────────────────────────────────────────────────────────
_Branch = Query("", max_length=60)
_Year = Query("", max_length=30)
_Section = Query("", max_length=10)


@router.get("/filters")
@_guard
def cohort_filters():
    with _Db() as db:
        branches = [r["v"] for r in db.rows(
            "SELECT DISTINCT TRIM(branch) AS v FROM users WHERE role = 'student' AND TRIM(COALESCE(branch, '')) <> '' ORDER BY 1")]
        years, sections = [], []
        if db.has_table("student_cohort_memberships"):
            years = [r["v"] for r in db.rows(
                "SELECT DISTINCT TRIM(academic_year) AS v FROM student_cohort_memberships WHERE TRIM(academic_year) <> '' ORDER BY 1")]
            sections = [r["v"] for r in db.rows(
                "SELECT DISTINCT UPPER(TRIM(section)) AS v FROM student_cohort_memberships WHERE TRIM(section) <> '' ORDER BY 1")]
    return {"branches": branches, "years": years, "sections": sections, "topics": TOPICS, "pass_mark": PASS_MARK}


@router.get("/overview")
@_guard
def cohort_overview(branch: str = _Branch, year: str = _Year, section: str = _Section):
    with _Db() as db:
        students, topics = _roster(db, branch, year, section)
        cte, params = _students_cte(db, branch, year, section)
        activity = db.rows(f"""
            WITH {cte},
            events AS (
                SELECT k.uid, t.started_at AS ts, 'study' AS kind FROM topic_views t JOIN keys k ON UPPER(TRIM(t.user_id)) = k.key
                    WHERE t.started_at >= NOW() - INTERVAL '30 days'
                UNION ALL SELECT k.uid, m.ts, 'quiz' FROM mcq_attempts m JOIN keys k ON UPPER(TRIM(m.user_id)) = k.key
                    WHERE m.ts >= NOW() - INTERVAL '30 days'
                UNION ALL SELECT k.uid, c.ts, 'code' FROM coding_submissions c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key
                    WHERE c.ts >= NOW() - INTERVAL '30 days'
                UNION ALL SELECT k.uid, c.ts, 'tutor' FROM chat_messages c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key
                    WHERE c.ts >= NOW() - INTERVAL '30 days' AND c.role = 'user'
            )
            SELECT d::date AS day,
                   COUNT(DISTINCT e.uid) AS active_students,
                   COUNT(*) FILTER (WHERE e.kind = 'quiz') AS quiz_answers,
                   COUNT(*) FILTER (WHERE e.kind = 'code') AS code_runs,
                   COUNT(*) FILTER (WHERE e.kind = 'tutor') AS tutor_messages
            FROM generate_series((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 29,
                                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date, INTERVAL '1 day') AS d
            LEFT JOIN events e ON (e.ts AT TIME ZONE 'Asia/Kolkata')::date = d::date
            GROUP BY d ORDER BY d
        """, params)
        difficulty = db.rows(f"""
            WITH {cte}
            SELECT p.difficulty AS name, COUNT(DISTINCT (k.uid, p.problem_id)) FILTER (WHERE LOWER(p.status) = 'solved') AS solves,
                   COUNT(DISTINCT (k.uid, p.problem_id)) AS attempts
            FROM top100_progress p JOIN keys k ON UPPER(TRIM(p.user_id)) = k.key GROUP BY p.difficulty
        """, params)
    for row in activity:
        row["day"] = _iso(row["day"])
        for key in ("active_students", "quiz_answers", "code_runs", "tutor_messages"):
            row[key] = int(row[key] or 0)
    for row in difficulty:
        row["solves"], row["attempts"] = int(row["solves"] or 0), int(row["attempts"] or 0)
    return build_overview(students, topics, activity, difficulty)


@router.get("/students")
@_guard
def cohort_students(branch: str = _Branch, year: str = _Year, section: str = _Section,
                    search: str = Query("", max_length=80)):
    with _Db() as db:
        students, _ = _roster(db, branch, year, section, search)
    return {"students": students, "total": len(students), "topics_total": len(TOPICS)}


@router.get("/top100")
@_guard
def cohort_top100(branch: str = _Branch, year: str = _Year, section: str = _Section):
    from modules.practice import load_top100_catalog
    with _Db() as db:
        cte, params = _students_cte(db, branch, year, section)
        size = db.rows(f"WITH {cte} SELECT COUNT(*) AS n FROM students", params)[0]["n"]
        rows = db.rows(f"""
            WITH {cte}
            SELECT p.problem_id, COUNT(DISTINCT k.uid) AS attempted_students,
                   COUNT(DISTINCT k.uid) FILTER (WHERE LOWER(p.status) = 'solved') AS solved_students,
                   COALESCE(SUM(p.attempts), 0) AS total_attempts
            FROM top100_progress p JOIN keys k ON UPPER(TRIM(p.user_id)) = k.key GROUP BY p.problem_id
        """, params)
    return build_top100(load_top100_catalog(), rows, int(size or 0))


@router.get("/top100/{problem_id}")
@_guard
def cohort_top100_problem(problem_id: str, branch: str = _Branch, year: str = _Year, section: str = _Section):
    from modules.practice import load_top100_catalog
    problem = load_top100_catalog().get(problem_id)
    if problem is None:
        raise HTTPException(404, "Top 100 question not found.")
    with _Db() as db:
        cte, params = _students_cte(db, branch, year, section)
        rows = db.rows(f"""
            WITH {cte},
            langs AS (SELECT k.uid, STRING_AGG(DISTINCT c.language, ', ') AS languages
                      FROM coding_submissions c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key
                      WHERE c.problem_id = %s GROUP BY k.uid)
            SELECT s.roll_number, s.name, s.branch, MAX(p.status) AS status, SUM(p.attempts) AS attempts,
                   MAX(p.best_verdict) AS best_verdict, MAX(p.last_ts) AS last_ts, MAX(l.languages) AS languages
            FROM top100_progress p JOIN keys k ON UPPER(TRIM(p.user_id)) = k.key
            JOIN students s ON s.uid = k.uid LEFT JOIN langs l ON l.uid = k.uid
            WHERE p.problem_id = %s
            GROUP BY s.roll_number, s.name, s.branch
            ORDER BY MAX(p.status) DESC, SUM(p.attempts)
        """, params + [problem_id, problem_id])
    students = [{
        "roll_number": r["roll_number"], "name": r["name"] or "", "branch": r["branch"] or "",
        "status": r["status"], "attempts": int(r["attempts"] or 0), "best_verdict": r["best_verdict"] or "",
        "last_ts": _iso(r["last_ts"]), "languages": r["languages"] or "",
    } for r in rows]
    return {"problem": {"problem_id": problem_id, "title": problem.get("title", ""),
                        "difficulty": problem.get("difficulty", ""), "category": problem.get("category", "")},
            "students": students}


@router.get("/quizzes")
@_guard
def cohort_quizzes(branch: str = _Branch, year: str = _Year, section: str = _Section):
    with _Db() as db:
        _, _, topics = _collect(db, branch, year, section)
        cte, params = _students_cte(db, branch, year, section)
        has_titles = db.has_table("trainer_tests")
        title_join = "LEFT JOIN trainer_tests tt ON tt.test_id = t.test_id" if has_titles else ""
        title_col = "tt.title" if has_titles else "NULL::text"
        status_list = ", ".join(f"'{s}'" for s in COMPLETED_TEST_STATUSES)
        tests = db.rows(f"""
            WITH {cte}
            SELECT t.test_id, {title_col} AS title, t.percentage, t.status, t.end_time,
                   t.tab_switch_count, t.fullscreen_exit_count
            FROM test_sessions t JOIN students s ON UPPER(TRIM(t.student_roll_number)) = UPPER(TRIM(s.roll_number))
            {title_join}
            WHERE t.status IN ({status_list})
        """, params)
    return {"topics": build_topic_summary(topics), "tests": build_test_summary(tests), "pass_mark": PASS_MARK}


@router.get("/student/{roll}")
@_guard
def student_report(roll: str):
    roll = roll.strip().upper()
    if not roll or len(roll) > 40:
        raise HTTPException(400, "Enter a roll number.")
    from modules.practice import load_top100_catalog
    with _Db() as db:
        base, stats, topics = _collect(db, roll=roll)
        if not base:
            raise HTTPException(404, f"No student found with roll number {roll}.")
        student = base[0]
        uid = str(student["uid"])
        cte, params = _students_cte(db, "", "", "", roll=roll)
        top100 = db.rows(f"""
            WITH {cte}
            SELECT p.problem_id, MAX(p.status) AS status, SUM(p.attempts) AS attempts,
                   MAX(p.best_verdict) AS best_verdict, MAX(p.last_ts) AS last_ts
            FROM top100_progress p JOIN keys k ON UPPER(TRIM(p.user_id)) = k.key GROUP BY p.problem_id
        """, params)
        quizzes = db.rows(f"""
            WITH {cte}
            SELECT m.topic_slug, m.question_id, m.is_correct, m.time_taken_s, m.hint_used, m.ts
            FROM mcq_attempts m JOIN keys k ON UPPER(TRIM(m.user_id)) = k.key ORDER BY m.ts DESC LIMIT 40
        """, params)
        tutor = db.rows(f"""
            WITH {cte}
            SELECT c.topic_slug, c.mode, COUNT(*) AS messages, MAX(c.ts) AS last_at
            FROM chat_messages c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key
            WHERE c.role = 'user' GROUP BY c.topic_slug, c.mode
        """, params)
        questions = db.rows(f"""
            WITH {cte}
            SELECT c.topic_slug, c.mode, LEFT(c.content, 240) AS content, c.ts
            FROM chat_messages c JOIN keys k ON UPPER(TRIM(c.user_id)) = k.key
            WHERE c.role = 'user' ORDER BY c.ts DESC LIMIT 12
        """, params)
        has_titles = db.has_table("trainer_tests")
        tests = db.rows(f"""
            SELECT t.session_id::text AS session_id, t.test_id, {'tt.title' if has_titles else 'NULL::text'} AS title,
                   t.status, t.percentage, t.total_marks, t.attempted, t.correct, t.wrong, t.unanswered,
                   t.total_questions, t.time_taken, t.tab_switch_count, t.fullscreen_exit_count, t.copy_attempts,
                   t.start_time, t.end_time
            FROM test_sessions t {'LEFT JOIN trainer_tests tt ON tt.test_id = t.test_id' if has_titles else ''}
            WHERE UPPER(TRIM(t.student_roll_number)) = %s
            ORDER BY t.start_time DESC LIMIT 30
        """, [roll])
        session_ids = [t["session_id"] for t in tests]
        sections, test_topics = [], []
        if session_ids:
            sections = db.rows("""
                SELECT session_id::text AS session_id, section_name, questions, attempted, correct, marks, percentage
                FROM section_results WHERE session_id::text = ANY(%s)
            """, [session_ids])
            test_topics = db.rows("""
                SELECT COALESCE(NULLIF(TRIM(topic), ''), section) AS topic, COUNT(*) AS questions,
                       COUNT(*) FILTER (WHERE is_correct) AS correct
                FROM question_responses WHERE session_id::text = ANY(%s)
                GROUP BY 1 HAVING COUNT(*) >= 2
            """, [session_ids])

    interviews_summary = _interviews([roll]).get(roll)
    try:
        from modules.interview import interview_history_for_roll
        interviews = interview_history_for_roll(roll)
    except Exception as exc:
        logger.warning("Interview history unavailable (%s)", type(exc).__name__)
        interviews = []

    cells = topics.get(uid, {})
    summary = build_student_row(student, stats.get(uid, {}), cells, interviews_summary)
    summary["joined_at"] = _iso(student.get("created_at"))
    return build_student_report(summary, cells, load_top100_catalog(), top100, quizzes, tutor, questions,
                                tests, sections, test_topics, interviews)


def build_student_report(summary, cells, catalog, top100, quizzes, tutor, questions, tests, sections,
                         test_topics, interviews) -> dict:
    topic_rows = []
    for topic in TOPICS:
        c = cells.get(topic["slug"], {"answered": 0, "correct": 0, "viewed_seconds": 0, "last_at": None})
        accuracy = pct(c["correct"], c["answered"])
        topic_rows.append({**topic, "answered": c["answered"], "correct": c["correct"], "accuracy": accuracy,
                           "study_minutes": c["viewed_seconds"] // 60, "last_at": _iso(c.get("last_at")),
                           "status": topic_status(c["answered"], accuracy, c["viewed_seconds"])})

    progress = {str(r["problem_id"]): r for r in top100}
    by_diff: dict[str, dict] = {}
    by_cat: dict[str, dict] = {}
    solved, unsolved = [], []
    for pid, item in catalog.items():
        diff, cat = item.get("difficulty") or "Other", item.get("category") or "Other"
        d = by_diff.setdefault(diff, {"name": diff, "total": 0, "solved": 0, "attempted": 0})
        k = by_cat.setdefault(cat, {"name": cat, "total": 0, "solved": 0, "attempted": 0})
        d["total"] += 1
        k["total"] += 1
        row = progress.get(str(pid))
        if not row:
            continue
        entry = {"problem_id": str(pid), "title": item.get("title", ""), "difficulty": diff, "category": cat,
                 "attempts": int(row.get("attempts") or 0), "best_verdict": row.get("best_verdict") or "",
                 "last_ts": _iso(row.get("last_ts"))}
        d["attempted"] += 1
        k["attempted"] += 1
        if str(row.get("status") or "").lower() == "solved":
            d["solved"] += 1
            k["solved"] += 1
            solved.append(entry)
        else:
            unsolved.append(entry)
    solved.sort(key=lambda e: e["last_ts"] or "", reverse=True)
    unsolved.sort(key=lambda e: -e["attempts"])

    tutor_by_mode: dict[str, int] = {}
    tutor_by_topic: dict[str, int] = {}
    for row in tutor:
        n = int(row.get("messages") or 0)
        tutor_by_mode[row.get("mode") or "socratic"] = tutor_by_mode.get(row.get("mode") or "socratic", 0) + n
        slug = topic_key(row.get("topic_slug"))
        label = TOPIC_BY_SLUG[slug]["title"] if slug else (row.get("topic_slug") or "General")
        tutor_by_topic[label] = tutor_by_topic.get(label, 0) + n

    sections_by_session: dict[str, list] = {}
    for s in sections:
        sections_by_session.setdefault(s["session_id"], []).append({
            "name": s["section_name"], "questions": int(s.get("questions") or 0),
            "attempted": int(s.get("attempted") or 0), "correct": int(s.get("correct") or 0),
            "marks": _num(s.get("marks")), "percentage": _num(s.get("percentage"))})
    test_rows = [{
        "session_id": t["session_id"], "test_id": t["test_id"], "title": t.get("title") or t["test_id"],
        "status": t["status"], "percentage": _num(t.get("percentage")), "total_marks": _num(t.get("total_marks")),
        "attempted": int(t.get("attempted") or 0), "correct": int(t.get("correct") or 0),
        "wrong": int(t.get("wrong") or 0), "unanswered": int(t.get("unanswered") or 0),
        "total_questions": int(t.get("total_questions") or 0), "time_taken_s": int(t.get("time_taken") or 0),
        "tab_switches": int(t.get("tab_switch_count") or 0), "fullscreen_exits": int(t.get("fullscreen_exit_count") or 0),
        "copy_attempts": int(t.get("copy_attempts") or 0), "started_at": _iso(t.get("start_time")),
        "ended_at": _iso(t.get("end_time")), "passed": _num(t.get("percentage")) >= PASS_MARK
        if t["status"] in COMPLETED_TEST_STATUSES else None,
        "sections": sections_by_session.get(t["session_id"], []),
    } for t in tests]

    weak = [{"topic": r["title"], "source": "Quizzes", "accuracy": r["accuracy"], "answered": r["answered"]}
            for r in topic_rows if r["answered"] >= 3 and r["accuracy"] is not None and r["accuracy"] < 60]
    weak += [{"topic": str(r["topic"]), "source": "Tests", "accuracy": pct(int(r["correct"] or 0), int(r["questions"])),
              "answered": int(r["questions"])} for r in test_topics
             if pct(int(r["correct"] or 0), int(r["questions"])) is not None
             and pct(int(r["correct"] or 0), int(r["questions"])) < 60]
    weak.sort(key=lambda w: (w["accuracy"], -w["answered"]))

    return {
        "student": summary,
        "topics": topic_rows,
        "top100": {"solved": len(solved), "attempted": len(solved) + len(unsolved), "total": len(catalog),
                   "by_difficulty": sorted(by_diff.values(), key=lambda g: ["Easy", "Medium", "Hard"].index(g["name"])
                                           if g["name"] in ("Easy", "Medium", "Hard") else 9),
                   "by_category": sorted(by_cat.values(), key=lambda g: -g["total"]),
                   "solved_problems": solved, "unsolved_problems": unsolved[:30]},
        "quizzes": [{"topic": TOPIC_BY_SLUG[topic_key(q["topic_slug"])]["title"] if topic_key(q["topic_slug"])
                     else q["topic_slug"], "question_id": q["question_id"], "is_correct": bool(q["is_correct"]),
                     "time_taken_s": int(q.get("time_taken_s") or 0), "hint_used": bool(q.get("hint_used")),
                     "ts": _iso(q.get("ts"))} for q in quizzes],
        "tests": test_rows,
        "test_topics": [{"topic": str(r["topic"]), "questions": int(r["questions"]), "correct": int(r["correct"] or 0),
                         "accuracy": pct(int(r["correct"] or 0), int(r["questions"]))} for r in test_topics],
        "tutor": {"messages": sum(tutor_by_mode.values()), "by_mode": tutor_by_mode,
                  "by_topic": sorted(({"topic": k, "messages": v} for k, v in tutor_by_topic.items()),
                                     key=lambda r: -r["messages"]),
                  "recent_questions": [{"topic": TOPIC_BY_SLUG[topic_key(q["topic_slug"])]["title"]
                                        if topic_key(q["topic_slug"]) else q["topic_slug"], "mode": q["mode"],
                                        "content": q["content"], "ts": _iso(q["ts"])} for q in questions]},
        "interviews": interviews,
        "weakest_topics": weak[:6],
        "pass_mark": PASS_MARK,
    }
