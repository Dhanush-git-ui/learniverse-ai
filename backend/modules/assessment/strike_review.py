"""An admin's decision on an attempt flagged for proctoring violations: clear the flag, cancel it or mark it zero."""
import json
from datetime import datetime, timezone
from typing import Literal

from fastapi import BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from modules.assessment import attempts as _attempts
from modules.assessment import rules as _rules
from modules.assessment import submit as _submit
from modules.assessment import test_management

DECISIONS = {"clear": "cleared", "cancel": "cancelled", "zero": "zeroed"}


class ReviewInput(BaseModel):
    action: Literal["clear", "cancel", "zero"]
    reason: str = Field(default="", max_length=500)


def review_attempt(db, test_id: str, session_id: str, payload: ReviewInput, actor: str,
                   background_tasks: BackgroundTasks) -> dict:
    """Cancel: the attempt ends as disqualified, so it is not ranked. Zero: it stands with 0 marks."""
    session = _attempts._find_assessment_session(db, attempt_id=session_id)
    if not session or str(session["test_id"]) != test_id or not test_id.startswith("scheduled-"):
        raise HTTPException(404, "Attempt not found.")
    state = _rules.review_state(session.get("suspicious_events"), session["status"])
    allowed = {"flagged"} if payload.action == "clear" else {"flagged", "cleared"}
    if state not in allowed:
        raise HTTPException(409, "This attempt is not waiting for a review.")

    if payload.action != "clear" and session["status"] == "started":
        # End it with the saved answers first; this step commits on its own.
        _submit._finalize_assessment(db, session, _attempts._draft_submission(session), background_tasks,
                                     "disqualified" if payload.action == "cancel" else "auto_submitted")
        session = _attempts._find_assessment_session(db, attempt_id=session_id)

    events = session.get("suspicious_events") or []
    before = {"status": session["status"], "total_marks": float(session.get("total_marks") or 0),
              "percentage": float(session.get("percentage") or 0)}
    if payload.action == "zero":
        db.execute("SELECT section_name, marks, percentage FROM section_results WHERE session_id::text=%s", (session_id,))
        before["sections"] = {row["section_name"]: {"marks": float(row["marks"] or 0),
                                                    "percentage": float(row["percentage"] or 0)} for row in db.fetchall()}
    decision = DECISIONS[payload.action]
    # The marks as they were stay in the event and the activity log, so a decision can be undone by hand.
    events.append({"type": _rules.REVIEW_EVENT, "decision": decision, "by": actor, "reason": payload.reason,
                   "violations": len(_rules.counted_events(events)), "before": before,
                   "timestamp": datetime.now(timezone.utc).isoformat()})
    status = "disqualified" if payload.action == "cancel" else session["status"]
    marks, percentage = (0, 0) if payload.action == "zero" else (session.get("total_marks"), session.get("percentage"))
    db.execute("UPDATE test_sessions SET suspicious_events=%s, status=%s, total_marks=%s, percentage=%s "
               "WHERE session_id=%s", (events, status, marks, percentage, session_id))
    if payload.action == "zero":
        # The monitor and the result sheet add up the section marks, so they must agree with the total.
        db.execute("UPDATE section_results SET marks=0, percentage=0 WHERE session_id::text=%s", (session_id,))
    if payload.action != "clear":
        _update_result(db, session_id, status, zero=payload.action == "zero")
    test_management.record(db, test_id, actor, f"attempt_{decision}",
                           {"student": session["student_roll_number"], "session_id": session_id,
                            "reason": payload.reason, "before": before})
    return {"session_id": session_id, "review": decision, "status": status}


def _update_result(db, session_id: str, status: str, zero: bool) -> None:
    """Keep the result the student may see in step with the decision."""
    db.execute("SELECT result_data FROM trainer_test_results WHERE session_id=%s", (session_id,))
    row = db.fetchone()
    if not row:
        return
    result = json.loads(row["result_data"]) if isinstance(row["result_data"], str) else row["result_data"]
    result["assessment_status"] = status
    if zero:
        # Only the marks: the maximum and the question counts describe the paper.
        score = result.get("score") or {}
        earned = {"aptitude", "verbal", "comp_fundamentals", "coding"} & score.keys()
        result["score"] = {**score, **dict.fromkeys(earned, 0), "total": 0, "percentage": 0}
        # Weekly and practice tests also show the student their marks for each week.
        for week in (result.get("weekly") or {}).get("weeks", []):
            week.update(marks=0, percentage=0)
    db.execute("UPDATE trainer_test_results SET result_data=%s WHERE session_id=%s", (json.dumps(result), session_id))
