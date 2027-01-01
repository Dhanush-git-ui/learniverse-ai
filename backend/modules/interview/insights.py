"""Read-only interview summaries for the teacher dashboard (modules.analytics.teacher).

Works on PostgreSQL and on the SQLite development store, like the rest of the module.
Students are matched by roll number, upper-cased.
"""
from __future__ import annotations

from typing import Optional

from modules.interview.store import load_json, transaction


def _roll(value) -> str:
    return str(value or "").strip().upper()


def interview_summary_by_roll(rolls: Optional[list[str]] = None) -> dict[str, dict]:
    """Per roll number: interviews taken, finished, average and best score, last start time."""
    with transaction() as db:
        rows = db.execute(
            """SELECT UPPER(TRIM(roll_number)) AS roll, COUNT(*) AS taken,
                      SUM(CASE WHEN status IN ('ended', 'reported') THEN 1 ELSE 0 END) AS finished,
                      AVG(overall_score) AS average, MAX(overall_score) AS best, MAX(started_at) AS last_at
               FROM interview_sessions WHERE TRIM(roll_number) <> ''
               GROUP BY UPPER(TRIM(roll_number))"""
        ).fetchall()
    wanted = {_roll(r) for r in rolls} if rolls is not None else None
    result = {}
    for row in rows:
        roll = _roll(row["roll"])
        if wanted is not None and roll not in wanted:
            continue
        result[roll] = {
            "taken": int(row["taken"] or 0),
            "finished": int(row["finished"] or 0),
            "average_score": round(float(row["average"]), 1) if row["average"] is not None else None,
            "best_score": int(row["best"]) if row["best"] is not None else None,
            "last_at": str(row["last_at"]) if row["last_at"] else None,
        }
    return result


def interview_history_for_roll(roll: str, limit: int = 30) -> list[dict]:
    """Every interview one student took, newest first, without transcripts."""
    with transaction() as db:
        rows = db.execute(
            """SELECT s.session_id, s.interview_type, s.company, s.role, s.difficulty, s.status, s.overall_score,
                      s.focus_losses, s.report, s.started_at, s.finished_at, r.title AS round_title
               FROM interview_sessions s LEFT JOIN interview_rounds r ON r.round_id = s.round_id
               WHERE UPPER(TRIM(s.roll_number)) = %s ORDER BY s.started_at DESC LIMIT %s""",
            (_roll(roll), int(limit)),
        ).fetchall()
    history = []
    for row in rows:
        report = load_json(row.get("report"), None) or {}
        history.append({
            "session_id": row["session_id"], "type": row["interview_type"], "company": row["company"] or "",
            "role": row["role"] or "", "difficulty": row["difficulty"], "status": row["status"],
            "overall_score": row["overall_score"], "verdict": report.get("verdict"),
            "focus_losses": int(row.get("focus_losses") or 0), "round_title": row.get("round_title"),
            "started_at": str(row["started_at"]) if row["started_at"] else None,
            "finished_at": str(row["finished_at"]) if row.get("finished_at") else None,
        })
    return history


def recent_interview_scores(principal_id: str, limit: int = 3) -> list[int]:
    """Overall scores of the student's latest marked interviews, newest first."""
    with transaction() as db:
        rows = db.execute(
            """SELECT overall_score FROM interview_sessions
               WHERE principal_id = %s AND status = 'reported' AND overall_score IS NOT NULL
               ORDER BY started_at DESC LIMIT %s""", (principal_id, limit)).fetchall()
    return [int(row["overall_score"]) for row in rows]
