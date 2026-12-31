"""What an interview is prepared with, and how the student has moved on since the last one."""
from __future__ import annotations

import logging

from modules.assessment import interview_questions
from modules.interview.store import dump_json, load_json

logger = logging.getLogger("learniverse.interview")
WEAK = 5     # a question score out of 10 at or below this is worth revisiting


def earlier_reports(db, principal_id: str, session_id: str, kind: str = "") -> list[dict]:
    """The student's latest reports, newest first."""
    rows = db.execute(
        "SELECT report, interview_type FROM interview_sessions WHERE principal_id=%s AND session_id<>%s AND "
        "status='reported' ORDER BY started_at DESC LIMIT 8", (principal_id, session_id)).fetchall()
    reports = [load_json(row["report"], None) for row in rows if not kind or row["interview_type"] == kind]
    return [report for report in reports if isinstance(report, dict)]


def topics_to_revisit(db, principal_id: str, session_id: str, kind: str) -> list[dict]:
    """Up to three topics whose latest score was weak: [{topic, score}]."""
    latest: dict[str, dict] = {}
    for report in earlier_reports(db, principal_id, session_id, kind):
        for question in report.get("questions") or []:
            topic = str(question.get("topic") or "").strip()
            # Reports made before the marking guide have no marks and are not compared.
            if topic and question.get("marks"):
                latest.setdefault(topic.casefold(), {"topic": topic, "score": int(question.get("score") or 0)})
    return sorted((t for t in latest.values() if t["score"] <= WEAK), key=lambda t: t["score"])[:3]


def bank_questions(kind: str, count: int, company: str, role: str, difficulty: str, revisit: list[dict]) -> list[dict]:
    """Questions from the approved bank. The interview still runs without them."""
    if kind not in ("technical", "company"):
        return []
    # Company rounds mix in HR questions, and every technical round has one coding task.
    spoken = max(1, count - 2) if kind == "technical" else max(1, count // 2)
    try:
        picked = interview_questions(spoken, coding=1, company=company, role=role, difficulty=difficulty,
                                     prefer_topics=[t["topic"] for t in revisit])
    except Exception as exc:
        logger.warning("Interview started without bank questions (%s)", type(exc).__name__)
        return []
    return [{"id": f"B{number}", **question} for number, question in enumerate(picked, 1)]


def save_plan(db, session_id: str, plan: dict) -> None:
    db.execute("INSERT INTO interview_plans (session_id, plan) VALUES (%s, %s)", (session_id, dump_json(plan)))


def load_plan(db, session_id: str) -> dict:
    row = db.execute("SELECT plan FROM interview_plans WHERE session_id=%s", (session_id,)).fetchone()
    return load_json(row["plan"], {}) if row else {}


def progress(report: dict, previous: list[dict], revisited: list[dict]) -> list[dict]:
    """Then and now, out of 10: revisited topics, then skills against the last interview of this type."""
    changes = []
    scores = {str(q.get("topic") or "").casefold(): q.get("score") for q in report.get("questions") or []}
    for topic in revisited:
        if topic["topic"].casefold() in scores:
            changes.append({"name": topic["topic"], "before": topic["score"], "now": scores[topic["topic"].casefold()]})
    last = next((r for r in previous if any(q.get("marks") for q in r.get("questions") or [])), None)
    before = {d.get("name"): d.get("score") for d in (last or {}).get("dimensions") or []}
    changes += [{"name": d["name"], "before": before[d["name"]], "now": d["score"]}
                for d in report.get("dimensions") or [] if before.get(d["name"]) is not None]
    return changes[:8]
