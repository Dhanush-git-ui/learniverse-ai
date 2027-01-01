"""Placement readiness index: one 0-100 number for a student, and what would raise it.

GET /api/analytics/readiness returns the signed-in student's own index. It is read only.

The index is the sum of five parts. Each part is scored 0-100, then worth up to its weight:

  tests        35  average of the last 5 tests whose marks the student may see
  coding       25  coding practice problems passed on the server (easy 1, medium 2, hard 3 points; 60 is full)
  quizzes      15  average topic quiz accuracy, scaled by topics practised (12 of 18 is full)
  interviews   15  average of the last 3 scored mock interviews
  consistency  10  days with any practice in the last 30 (12 is full)

Something not started counts as 0, because a gap in preparation is a gap in readiness. The one
exception is a student whose only tests have marks the placement team has not released: that is
not their gap, so tests are left out and the other parts carry the whole index (WEIGHTS_NO_TESTS).
Withheld marks never change the number, so the index cannot be used to work them out.

The pure functions hold the rules so they can be tested without a database.
"""
from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from modules.analytics.teacher import TOPIC_BY_SLUG, topic_key

logger = logging.getLogger("learniverse.analytics.readiness")

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])

WEIGHTS = {"tests": 35, "coding": 25, "quizzes": 15, "interviews": 15, "consistency": 10}
WEIGHTS_NO_TESTS = {"coding": 40, "quizzes": 25, "interviews": 20, "consistency": 15}
LABELS = {"tests": "Tests", "coding": "Coding practice", "quizzes": "Topic quizzes",
          "interviews": "Mock interviews", "consistency": "Regular practice"}

TESTS_COUNTED = 5
INTERVIEWS_COUNTED = 3
CODING_POINTS = {"easy": 1, "medium": 2, "hard": 3}
CODING_TARGET = 60
QUIZ_TOPICS_TARGET = 12
QUIZ_MIN_QUESTIONS = 3
ACTIVE_DAYS_TARGET = 12

# (lowest index, key, label)
BANDS = [(75, "ready", "Placement ready"), (60, "nearly", "Nearly ready"),
         (40, "building", "Building up"), (0, "starting", "Getting started")]


def _clamp(value: float) -> float:
    return max(0.0, min(100.0, float(value)))


def _average(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def _count(number: int, noun: str) -> str:
    return f"{number} {noun}" if number == 1 else f"{number} {noun}s"


def quiz_topics(rows: list[dict]) -> dict[str, dict]:
    """{slug: {answered, accuracy}} for topics with enough different questions answered."""
    totals: dict[str, list[int]] = {}
    for row in rows:
        slug = topic_key(row.get("topic_slug"))
        if slug is None:
            continue
        entry = totals.setdefault(slug, [0, 0])
        entry[0] += int(row.get("answered") or 0)
        entry[1] += int(row.get("correct") or 0)
    return {slug: {"answered": answered, "accuracy": 100.0 * correct / answered}
            for slug, (answered, correct) in totals.items() if answered >= QUIZ_MIN_QUESTIONS}


def _tests_part(marks: list[float]) -> tuple[float, str, str, str]:
    marks = [_clamp(mark) for mark in marks[:TESTS_COUNTED]]
    if not marks:
        return 0.0, "No test taken yet", "Take the placement assessment", "/assessment"
    return (_average(marks), f"Average of your last {_count(len(marks), 'test')}",
            "Score higher in your next test", "/assessment")


def _coding_part(solved: dict[str, int]) -> tuple[float, str, str, str]:
    points = sum(CODING_POINTS[level] * int(solved.get(level) or 0) for level in CODING_POINTS)
    total = sum(int(solved.get(level) or 0) for level in CODING_POINTS)
    detail = f"{_count(total, 'problem')} solved" if total else "No problem solved yet"
    level = "easy" if int(solved.get("easy") or 0) < 15 else "medium" if int(solved.get("medium") or 0) < 15 else "hard"
    return _clamp(100.0 * points / CODING_TARGET), detail, f"Solve more {level} coding problems", "/top-100-codes"


def _quizzes_part(topics: dict[str, dict]) -> tuple[float, str, str, str]:
    if not topics:
        return 0.0, "No topic practised yet", "Answer a topic quiz", "/topics"
    accuracy = _average([topic["accuracy"] for topic in topics.values()])
    score = accuracy * min(1.0, len(topics) / QUIZ_TOPICS_TARGET)
    detail = f"{round(accuracy)}% correct across {_count(len(topics), 'topic')}"
    weakest = min(topics, key=lambda slug: (topics[slug]["accuracy"], slug))
    if topics[weakest]["accuracy"] < 60:
        return score, detail, f"Revise {TOPIC_BY_SLUG[weakest]['title']}", f"/topics/{weakest}"
    if len(topics) < QUIZ_TOPICS_TARGET:
        return score, detail, "Practise quizzes in a new topic", "/topics"
    return score, detail, "Raise your quiz accuracy", "/topics"


def _interviews_part(scores: list[float]) -> tuple[float, str, str, str]:
    scores = [_clamp(score) for score in scores[:INTERVIEWS_COUNTED]]
    if not scores:
        return 0.0, "No mock interview scored yet", "Finish a mock interview", "/interview"
    return (_average(scores), f"Average of your last {_count(len(scores), 'interview')}",
            "Do another mock interview", "/interview")


def _consistency_part(days: int) -> tuple[float, str, str, str]:
    return (_clamp(100.0 * days / ACTIVE_DAYS_TARGET), f"Practised on {_count(days, 'day')} in the last 30",
            "Practise on more days each week", "/topics")


def build_readiness(*, marks: list[float], withheld_tests: int, solved: dict[str, int],
                    quizzes: dict[str, dict], interview_scores: list[float], active_days: int) -> dict[str, Any]:
    """The index, its band, each part and the three steps that could add the most points."""
    tests_pending = not marks and withheld_tests > 0
    weights = WEIGHTS_NO_TESTS if tests_pending else WEIGHTS
    parts = {
        "tests": _tests_part(marks),
        "coding": _coding_part(solved),
        "quizzes": _quizzes_part(quizzes),
        "interviews": _interviews_part(interview_scores),
        "consistency": _consistency_part(active_days),
    }
    components, steps = [], []
    for key, label in LABELS.items():
        score, detail, action, path = parts[key]
        if key not in weights:
            components.append({"key": key, "label": label, "score": None, "points": None, "max_points": None,
                               "detail": "Your test marks are not released yet, so tests are not counted"})
            continue
        weight = weights[key]
        points = round(score * weight / 100)
        components.append({"key": key, "label": label, "score": round(score), "points": points,
                           "max_points": weight, "detail": detail})
        if weight > points:
            steps.append({"key": key, "title": action, "path": path, "up_to_points": weight - points})
    index = sum(component["points"] or 0 for component in components)
    bands = BANDS[1:] if tests_pending else BANDS  # nobody is "ready" without a test mark
    _, band, band_label = next(row for row in bands if index >= row[0])
    steps.sort(key=lambda step: -step["up_to_points"])
    return {
        "index": index,
        "band": band,
        "band_label": band_label,
        "tests_pending": tests_pending,
        "components": components,
        "next_steps": steps[:3],
    }


# ──────────────────────────────────────────────────────────────────────────────
# Data
# ──────────────────────────────────────────────────────────────────────────────
def _practice_evidence(student: str) -> dict[str, Any]:
    """Coding, quiz and activity counts from the analytics tables."""
    from modules.analytics.service import AnalyticsUnavailableError, _conn, _release

    conn = _conn()
    if not conn:
        raise AnalyticsUnavailableError("Analytics database is unavailable.")
    failed = False
    try:
        from psycopg2.extras import RealDictCursor
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            # Only server-checked results: a self-reported attempt is never stored as solved.
            cur.execute("""
                SELECT LOWER(difficulty) AS level, COUNT(DISTINCT problem_id) AS solved
                FROM top100_progress
                WHERE UPPER(TRIM(user_id)) = %s
                  AND (LOWER(status) = 'solved' OR best_verdict IN ('examples_passed', 'accepted'))
                GROUP BY LOWER(difficulty);
            """, (student,))
            solved = {str(row["level"] or ""): int(row["solved"]) for row in cur.fetchall()}
            # The latest answer to each question, so revising raises it and repeating does not.
            cur.execute("""
                SELECT topic_slug, COUNT(*) AS answered, COUNT(*) FILTER (WHERE is_correct) AS correct
                FROM (SELECT DISTINCT ON (topic_slug, question_id) topic_slug, is_correct
                      FROM mcq_attempts
                      WHERE UPPER(TRIM(user_id)) = %s AND is_correct IS NOT NULL
                      ORDER BY topic_slug, question_id, ts DESC, id DESC) latest
                GROUP BY topic_slug;
            """, (student,))
            quizzes = quiz_topics([dict(row) for row in cur.fetchall()])
            cur.execute("""
                SELECT COUNT(DISTINCT (at AT TIME ZONE 'Asia/Kolkata')::date) AS days
                FROM (SELECT started_at AS at FROM topic_views WHERE UPPER(TRIM(user_id)) = %s
                      UNION ALL SELECT ts FROM mcq_attempts WHERE UPPER(TRIM(user_id)) = %s
                      UNION ALL SELECT ts FROM coding_submissions WHERE UPPER(TRIM(user_id)) = %s) activity
                WHERE at >= (((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 29)::timestamp AT TIME ZONE 'Asia/Kolkata')
                  AND at <= NOW();
            """, (student, student, student))
            days = int(cur.fetchone()["days"] or 0)
        return {"solved": solved, "quizzes": quizzes, "active_days": days}
    except Exception as error:
        failed = True
        raise AnalyticsUnavailableError("Could not read practice records.") from error
    finally:
        _release(conn, close=failed)


def readiness_for(student: str, principal_id: str) -> dict[str, Any]:
    from modules.assessment import student_test_marks
    from modules.interview import recent_interview_scores

    practice = _practice_evidence(student)
    tests = student_test_marks(student, limit=TESTS_COUNTED)
    return build_readiness(
        marks=tests["marks"], withheld_tests=tests["withheld"],
        interview_scores=recent_interview_scores(principal_id, limit=INTERVIEWS_COUNTED), **practice)


@router.get("/readiness")
def get_readiness(request: Request):
    from modules.analytics.router import _require_analytics_student

    payload, record_key, principal_id = _require_analytics_student(request)
    if payload.get("role") == "admin":
        raise HTTPException(403, "The readiness index is for student accounts.")
    try:
        return {"status": "ok", "data": readiness_for(record_key.strip().upper(), principal_id)}
    except Exception as error:
        logger.error("[analytics/readiness] %s", type(error).__name__)
        raise HTTPException(503, "Your readiness index could not be loaded. Please retry.",
                            headers={"Retry-After": "2"}) from error
