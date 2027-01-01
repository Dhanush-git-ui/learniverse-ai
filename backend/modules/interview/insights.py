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


def marked_interviews_by_email(emails: list[str], limit: int = 3, min_questions: int = 3) -> dict[str, list[dict]]:
    """Each student's latest AI-marked interviews, newest first: {type, overall, questions}.

    Matched by the signed-in account's email, because the roll number on an interview is typed by hand.
    An interview with fewer than min_questions marked answers says too little and is left out.
    """
    wanted = sorted({str(e or "").strip().lower() for e in emails} - {""})
    result: dict[str, list[dict]] = {}
    for start in range(0, len(wanted), 200):
        batch = wanted[start:start + 200]
        with transaction() as db:
            rows = db.execute(
                f"""SELECT LOWER(TRIM(candidate_email)) AS email, interview_type, overall_score, report
                    FROM interview_sessions
                    WHERE LOWER(TRIM(candidate_email)) IN ({','.join(['%s'] * len(batch))})
                      AND status = 'reported' AND overall_score IS NOT NULL
                    ORDER BY started_at DESC""", tuple(batch)).fetchall()
        for row in rows:
            mine = result.setdefault(row["email"], [])
            questions = (load_json(row["report"], None) or {}).get("questions") or []
            marked = [q for q in questions if isinstance(q, dict) and q.get("marks")]
            if len(mine) < limit and len(marked) >= min_questions:
                mine.append({"type": row["interview_type"], "overall": int(row["overall_score"]),
                             "questions": [{"marks": q["marks"], "score": q.get("score")} for q in marked]})
    return result
