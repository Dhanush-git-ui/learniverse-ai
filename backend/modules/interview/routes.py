"""AI interview endpoints.

Students practise any time (a daily limit keeps AI costs bounded). Administrators
schedule interview rounds: one attempt per signed-in student, inside a time window,
with transcripts, reports and a CSV of results for staff.

The AI call for each turn happens outside any database transaction. Each answer
carries the transcript length the student saw, and the save only succeeds if the
session has not moved on since (revision check), so a double click or a second tab
never records an answer twice.
"""
from __future__ import annotations

import asyncio
import csv
import io
import logging
import os
import uuid
from datetime import timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from starlette.concurrency import run_in_threadpool

from modules.identity import User, get_current_user, require_admin
from modules.interview import planning, resume as resume_reader
from modules.interview.delivery import speaking_feedback
from modules.interview.store import dump_json, iso, load_json, now, parse_time, transaction
from rate_limiter import limiter
from services.ai_tutor import client as ai
from services.ai_tutor.errors import TutorUnavailable

logger = logging.getLogger("learniverse.interview")
router = APIRouter(prefix="/api/interview", tags=["interview"])

InterviewType = Literal["technical", "hr", "resume", "company"]
Difficulty = Literal["easy", "medium", "hard"]
PRACTICE_MINUTES = {"technical": 45, "hr": 25, "resume": 30, "company": 40}
MAX_CANDIDATE_TURNS = 40
MAX_RETRIES = 3  # per question in a finished practice report
AI_BUSY = "The AI interviewer is busy right now. Wait a few seconds and try again."

_semaphore: Optional[asyncio.Semaphore] = None


def _ai_slots() -> asyncio.Semaphore:
    global _semaphore
    if _semaphore is None:
        _semaphore = asyncio.Semaphore(max(1, int(os.environ.get("INTERVIEW_AI_CONCURRENCY", "30"))))
    return _semaphore


def daily_limit() -> int:
    return max(1, int(os.environ.get("INTERVIEW_DAILY_LIMIT", "5")))


async def _ai(call, config: dict, transcript: list):
    try:
        async with _ai_slots():
            return await call(config, transcript)
    except TutorUnavailable as exc:
        raise HTTPException(503, AI_BUSY, headers={"Retry-After": "3"}) from exc
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Interview AI call failed (%s)", type(exc).__name__)
        raise HTTPException(503, AI_BUSY, headers={"Retry-After": "3"}) from exc


# ── Request models ────────────────────────────────────────────────────────────
class StartRequest(BaseModel):
    type: InterviewType = "technical"
    company: str = Field("", max_length=60)
    role: str = Field("", max_length=80)
    difficulty: Difficulty = "medium"
    question_count: int = Field(6, ge=3, le=12)
    resume_text: str = Field("", max_length=8000)
    round_id: Optional[str] = Field(None, max_length=64)
    candidate_name: str = Field("", max_length=80)
    roll_number: str = Field("", max_length=40)


class AnswerRequest(BaseModel):
    turn: int = Field(ge=0, le=500)
    text: str = Field("", max_length=4000)
    code: str = Field("", max_length=20000)
    language: str = Field("", max_length=20)
    code_output: str = Field("", max_length=4000)
    speaking_seconds: float = Field(0, ge=0, le=3600)  # 0 when the answer was typed

    @model_validator(mode="after")
    def _something(self):
        if not self.text.strip() and not self.code.strip():
            raise ValueError("Type or speak an answer first.")
        return self


class RetryRequest(BaseModel):
    question: int = Field(ge=0, le=50)
    text: str = Field(min_length=1, max_length=4000)


class RoundRequest(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    type: InterviewType
    company: str = Field("", max_length=60)
    role: str = Field("", max_length=80)
    difficulty: Difficulty = "medium"
    question_count: int = Field(6, ge=3, le=12)
    minutes: int = Field(30, ge=10, le=90)
    starts_at: str = Field(max_length=40)
    ends_at: str = Field(max_length=40)

    @model_validator(mode="after")
    def _window(self):
        try:
            start, end = parse_time(self.starts_at), parse_time(self.ends_at)
        except ValueError as exc:
            raise ValueError("Give the start and end as date and time.") from exc
        if end <= start:
            raise ValueError("The window must end after it starts.")
        if end - start < timedelta(minutes=self.minutes):
            raise ValueError(f"The window must be at least {self.minutes} minutes long.")
        if self.type == "company" and not self.company.strip():
            raise ValueError("Choose the company for a company-specific round.")
        return self


# ── Helpers ───────────────────────────────────────────────────────────────────
def _config(row: dict, plan: Optional[dict] = None) -> dict:
    plan = plan or {}
    return {
        "bank_questions": plan.get("questions") or [], "revisit": plan.get("revisit") or [],
        "type": row["interview_type"], "company": row.get("company") or "", "role": row.get("role") or "",
        "difficulty": row.get("difficulty") or "medium", "question_count": int(row.get("question_count") or 6),
        "resume_text": row.get("resume_text") or "", "candidate_name": row.get("candidate_name") or "",
        "scheduled": bool(row.get("round_id")),
    }


def _round_state(row: dict) -> str:
    if row["status"] != "open":
        return "closed"
    current = now()
    if current < parse_time(row["starts_at"]):
        return "upcoming"
    if current >= parse_time(row["ends_at"]):
        return "closed"
    return "open"


def _public_round(row: dict) -> dict:
    return {
        "round_id": row["round_id"], "title": row["title"], "type": row["interview_type"],
        "company": row["company"], "role": row["role"], "difficulty": row["difficulty"],
        "question_count": row["question_count"], "minutes": row["minutes"],
        "starts_at": row["starts_at"], "ends_at": row["ends_at"], "state": _round_state(row),
    }


def _view(row: dict, *, staff: bool = False) -> dict:
    transcript = load_json(row.get("transcript"), [])
    deadline = parse_time(row["deadline_at"])
    current = now()
    last = next((t for t in reversed(transcript) if t.get("role") == "interviewer"), None)
    view = {
        "session_id": row["session_id"], "type": row["interview_type"], "company": row["company"],
        "role": row["role"], "difficulty": row["difficulty"], "question_count": row["question_count"],
        "round_id": row.get("round_id"), "status": row["status"], "transcript": transcript,
        "turn": len(transcript), "report": load_json(row.get("report"), None),
        "overall_score": row.get("overall_score"), "started_at": row["started_at"],
        "deadline_at": row["deadline_at"], "finished_at": row.get("finished_at"),
        "server_time": iso(current), "seconds_left": max(0, int((deadline - current).total_seconds())),
        "awaiting_code": bool(last and last.get("ask_for_code") and row["status"] == "active"),
        "coding_problem": (last or {}).get("coding_problem", "") if row["status"] == "active" else "",
        "has_resume": bool(row.get("resume_text")),
        "focus_losses": int(row.get("focus_losses") or 0),
    }
    if staff:
        view.update(candidate_name=row.get("candidate_name") or "", roll_number=row.get("roll_number") or "",
                    candidate_email=row.get("candidate_email") or "")
    return view


def _owned_session(db, session_id: str, user: User) -> dict:
    row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
    if not row or row["principal_id"] != user.id:
        raise HTTPException(404, "Interview not found.")
    return row


def _load_owned(session_id: str, user: User) -> dict:
    with transaction() as db:
        return _owned_session(db, session_id, user)


def _expire_if_due(db, row: dict) -> dict:
    """An active session past its deadline stops taking answers (its report can still be made)."""
    if row["status"] == "active" and now() >= parse_time(row["deadline_at"]):
        db.execute("UPDATE interview_sessions SET status='ended', finished_at=%s, revision=revision+1 "
                   "WHERE session_id=%s AND status='active'", (iso(now()), row["session_id"]))
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (row["session_id"],)).fetchone()
    return row


# ── Student endpoints ─────────────────────────────────────────────────────────
@router.post("/resume")
@limiter.limit("10/minute")
async def read_resume(request: Request, filename: str = Query(max_length=200),
                      user: User = Depends(get_current_user)):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > resume_reader.MAX_RESUME_BYTES:
            raise HTTPException(413, "Upload a resume no larger than 1.5 MB.")
        data.extend(chunk)
    text = await run_in_threadpool(resume_reader.extract_resume_text, bytes(data), filename)
    return {"text": text, "characters": len(text)}


@router.post("/start")
@limiter.limit("10/minute")
async def start_interview(request: Request, req: StartRequest, user: User = Depends(get_current_user)):
    started = now()
    session_id = uuid.uuid4().hex
    with transaction() as db:
        if req.round_id:
            rnd = db.execute("SELECT * FROM interview_rounds WHERE round_id=%s", (req.round_id,)).fetchone()
            if not rnd:
                raise HTTPException(404, "This interview link is not valid.")
            state = _round_state(rnd)
            if state != "open":
                raise HTTPException(409, "This interview round has not started yet." if state == "upcoming"
                                    else "This interview round is closed.")
            settings_row = {"interview_type": rnd["interview_type"], "company": rnd["company"], "role": rnd["role"],
                            "difficulty": rnd["difficulty"], "question_count": rnd["question_count"]}
            deadline = min(started + timedelta(minutes=int(rnd["minutes"])), parse_time(rnd["ends_at"]))
        else:
            since = iso(started - timedelta(days=1))
            used = db.execute("SELECT COUNT(*) AS n FROM interview_sessions WHERE principal_id=%s AND round_id IS NULL "
                              "AND started_at >= %s", (user.id, since)).fetchone()["n"]
            if int(used) >= daily_limit():
                raise HTTPException(429, f"You have used today's {daily_limit()} practice interviews. Come back tomorrow.")
            settings_row = {"interview_type": req.type, "company": req.company.strip(), "role": req.role.strip(),
                            "difficulty": req.difficulty, "question_count": req.question_count}
            deadline = started + timedelta(minutes=PRACTICE_MINUTES[req.type])
        kind = settings_row["interview_type"]
        if kind == "resume" and len(req.resume_text.strip()) < 80:
            raise HTTPException(422, "Upload or paste your resume to start a resume-based interview.")
        if kind == "company" and not settings_row["company"]:
            raise HTTPException(422, "Choose a company for a company-specific interview.")
        db.execute(
            """INSERT INTO interview_sessions (session_id, principal_id, candidate_email, candidate_name, roll_number,
                   round_id, interview_type, company, role, difficulty, question_count, resume_text, status,
                   transcript, started_at, deadline_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'active', '[]', %s, %s)
               ON CONFLICT DO NOTHING""",
            (session_id, user.id, user.email or "", req.candidate_name.strip(), req.roll_number.strip().upper(),
             req.round_id, kind, settings_row["company"], settings_row["role"], settings_row["difficulty"],
             int(settings_row["question_count"]), req.resume_text.strip(), iso(started), iso(deadline)),
        )
        if db.rowcount == 0:
            raise HTTPException(409, "You have already taken this interview.")
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
        # A scheduled round is the same for everyone, so it does not look at earlier practice.
        revisit = [] if req.round_id else planning.topics_to_revisit(db, user.id, session_id, kind)

    questions = await run_in_threadpool(planning.bank_questions, kind, int(row["question_count"]), row["company"],
                                        row["role"], row["difficulty"], revisit)
    plan = {"questions": questions, "revisit": revisit}
    try:
        with transaction() as db:
            planning.save_plan(db, session_id, plan)
        turn = await _ai(ai.interview_turn, _config(row, plan), [])
    except HTTPException:
        # Nothing was asked yet: give the attempt (and the daily allowance) back.
        with transaction() as db:
            db.execute("DELETE FROM interview_sessions WHERE session_id=%s AND revision=0", (session_id,))
        raise
    transcript = [{"role": "interviewer", **turn, "at": iso(now())}]
    with transaction() as db:
        db.execute("UPDATE interview_sessions SET transcript=%s, revision=1 WHERE session_id=%s AND revision=0",
                   (dump_json(transcript), session_id))
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
    return _view(row)


@router.get("/sessions")
def my_interviews(user: User = Depends(get_current_user)):
    with transaction() as db:
        rows = db.execute(
            """SELECT s.session_id, s.interview_type, s.company, s.role, s.difficulty, s.status, s.overall_score,
                      s.started_at, s.round_id, r.title AS round_title
               FROM interview_sessions s LEFT JOIN interview_rounds r ON r.round_id = s.round_id
               WHERE s.principal_id=%s ORDER BY s.started_at DESC LIMIT 50""", (user.id,)).fetchall()
    return {"sessions": [{"session_id": r["session_id"], "type": r["interview_type"], "company": r["company"],
                          "role": r["role"], "difficulty": r["difficulty"], "status": r["status"],
                          "overall_score": r["overall_score"], "started_at": r["started_at"],
                          "round_title": r["round_title"]} for r in rows],
            "daily_limit": daily_limit()}


@router.get("/sessions/{session_id}")
def get_interview(session_id: str, user: User = Depends(get_current_user)):
    with transaction() as db:
        row = _expire_if_due(db, _owned_session(db, session_id, user))
    return _view(row)


@router.post("/sessions/{session_id}/answer")
@limiter.limit("30/minute")
async def answer(request: Request, session_id: str, req: AnswerRequest, user: User = Depends(get_current_user)):
    with transaction() as db:
        row = _expire_if_due(db, _owned_session(db, session_id, user))
        plan = planning.load_plan(db, session_id)
    if row["status"] != "active":
        raise HTTPException(409, "Time is up for this interview. Your report is being prepared."
                            if row["status"] == "ended" else "This interview has finished.")
    transcript = load_json(row["transcript"], [])
    if req.turn != len(transcript):
        raise HTTPException(409, "This interview moved on in another tab. Reload to continue.")
    candidate = {"role": "candidate", "text": req.text.strip(), "at": iso(now())}
    if req.code.strip():
        candidate.update(code=req.code, language=req.language.strip()[:20], code_output=req.code_output[:4000])
    if req.speaking_seconds:
        candidate["speaking_seconds"] = round(req.speaking_seconds, 1)
    transcript = transcript + [candidate]
    answered = sum(1 for t in transcript if t.get("role") == "candidate")
    if answered >= MAX_CANDIDATE_TURNS:
        turn = {"say": "Thank you, that's all the time we have. Your report is being prepared now.",
                "kind": "closing", "ask_for_code": False, "coding_problem": "", "topic": "", "done": True}
    else:
        turn = await _ai(ai.interview_turn, _config(row, plan), transcript)
    transcript.append({"role": "interviewer", **turn, "at": iso(now())})
    status = "ended" if turn["done"] else "active"
    with transaction() as db:
        db.execute(
            "UPDATE interview_sessions SET transcript=%s, status=%s, finished_at=%s, revision=revision+1 "
            "WHERE session_id=%s AND revision=%s AND status='active'",
            (dump_json(transcript), status, iso(now()) if status == "ended" else None, session_id, row["revision"]))
        if db.rowcount == 0:
            raise HTTPException(409, "This interview moved on in another tab. Reload to continue.")
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
    return _view(row)


async def _make_report(session_id: str, row: dict) -> dict:
    if row["status"] == "reported" and row.get("report"):
        return row
    with transaction() as db:
        db.execute("UPDATE interview_sessions SET status='ended', finished_at=COALESCE(finished_at, %s), "
                   "revision=revision+1 WHERE session_id=%s AND status='active'", (iso(now()), session_id))
        plan = planning.load_plan(db, session_id)
    transcript = load_json(row["transcript"], [])
    report = await _ai(ai.interview_report, _config(row, plan), transcript)
    report["speaking"] = speaking_feedback(transcript)
    with transaction() as db:
        if not row.get("round_id"):
            previous = planning.earlier_reports(db, row["principal_id"], session_id, row["interview_type"])
            report["progress"] = planning.progress(report, previous, plan.get("revisit") or [])
        db.execute("UPDATE interview_sessions SET report=%s, overall_score=%s, status='reported', "
                   "revision=revision+1 WHERE session_id=%s",
                   (dump_json(report), int(report["overall_score"]), session_id))
        return db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()


@router.post("/sessions/{session_id}/finish")
@limiter.limit("10/minute")
async def finish(request: Request, session_id: str, user: User = Depends(get_current_user)):
    row = _load_owned(session_id, user)
    return _view(await _make_report(session_id, row))


@router.post("/sessions/{session_id}/retry")
@limiter.limit("10/minute")
async def retry_question(request: Request, session_id: str, req: RetryRequest, user: User = Depends(get_current_user)):
    """Answer one question from a practice report again. The interview's own score never changes."""
    with transaction() as db:
        row = _owned_session(db, session_id, user)
        plan = planning.load_plan(db, session_id)
    report = load_json(row.get("report"), None)
    if row["status"] != "reported" or not report:
        raise HTTPException(409, "Finish the interview before retrying a question.")
    if row.get("round_id"):
        raise HTTPException(409, "Questions from a scheduled round cannot be retried.")
    questions = report.get("questions") or []
    if req.question >= len(questions) or questions[req.question].get("category") == "coding":
        raise HTTPException(404, "This question cannot be retried.")
    if not req.text.strip():
        raise HTTPException(422, "Type or speak an answer first.")
    question = questions[req.question]
    tries = int((question.get("retry") or {}).get("tries") or 0)
    if tries >= MAX_RETRIES:
        raise HTTPException(429, f"You have retried this question {MAX_RETRIES} times. Start a new interview to practise more.")
    # The same marking as the report, for an interview of one question.
    marked = await _ai(ai.interview_report, _config(row, plan), [
        {"role": "interviewer", "say": question["question"], "kind": "question", "topic": question.get("topic") or "",
         "bank_id": question.get("bank_id") or ""},
        {"role": "candidate", "text": req.text.strip()}])
    if not marked.get("questions"):
        raise HTTPException(503, AI_BUSY, headers={"Retry-After": "3"})
    result = marked["questions"][0]
    question["retry"] = {"tries": tries + 1, "answer": req.text.strip(), "score": result["score"],
                         "marks": result.get("marks") or [], "feedback": result["feedback"]}
    with transaction() as db:
        db.execute("UPDATE interview_sessions SET report=%s, revision=revision+1 WHERE session_id=%s AND revision=%s",
                   (dump_json(report), session_id, row["revision"]))
        if db.rowcount == 0:
            raise HTTPException(409, "This report changed in another tab. Reload to continue.")
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
    return _view(row)


@router.post("/sessions/{session_id}/focus-lost")
@limiter.limit("60/minute")
def focus_lost(request: Request, session_id: str, user: User = Depends(get_current_user)):
    with transaction() as db:
        _owned_session(db, session_id, user)
        db.execute("UPDATE interview_sessions SET focus_losses=focus_losses+1 WHERE session_id=%s AND status='active'",
                   (session_id,))
    from modules.analytics import record_activity
    record_activity(user.record_key, "interview_focus_lost", {"session_id": session_id}, role=user.role or "student")
    return {"ok": True}


@router.get("/rounds/{round_id}")
def round_info(round_id: str, user: User = Depends(get_current_user)):
    with transaction() as db:
        rnd = db.execute("SELECT * FROM interview_rounds WHERE round_id=%s", (round_id,)).fetchone()
        if not rnd:
            raise HTTPException(404, "This interview link is not valid.")
        mine = db.execute("SELECT session_id, status FROM interview_sessions WHERE round_id=%s AND principal_id=%s",
                          (round_id, user.id)).fetchone()
    return {**_public_round(rnd), "my_session_id": mine["session_id"] if mine else None,
            "my_status": mine["status"] if mine else None, "server_time": iso(now())}


# ── Administrator endpoints ──────────────────────────────────────────────────
@router.post("/admin/rounds")
def create_round(req: RoundRequest, admin: User = Depends(require_admin)):
    round_id = "int-" + uuid.uuid4().hex[:12]
    with transaction() as db:
        db.execute(
            """INSERT INTO interview_rounds (round_id, title, interview_type, company, role, difficulty, question_count,
                   minutes, starts_at, ends_at, status, created_by, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'open', %s, %s)""",
            (round_id, req.title.strip(), req.type, req.company.strip(), req.role.strip(), req.difficulty,
             req.question_count, req.minutes, iso(parse_time(req.starts_at)), iso(parse_time(req.ends_at)),
             admin.id, iso(now())))
        rnd = db.execute("SELECT * FROM interview_rounds WHERE round_id=%s", (round_id,)).fetchone()
    return _public_round(rnd)


@router.get("/admin/rounds")
def list_rounds(admin: User = Depends(require_admin)):
    with transaction() as db:
        rounds = db.execute("SELECT * FROM interview_rounds ORDER BY starts_at DESC LIMIT 200").fetchall()
        stats = db.execute(
            """SELECT round_id, COUNT(*) AS taken, SUM(CASE WHEN status='reported' THEN 1 ELSE 0 END) AS reported,
                      AVG(overall_score) AS average
               FROM interview_sessions WHERE round_id IS NOT NULL GROUP BY round_id""").fetchall()
    by_round = {s["round_id"]: s for s in stats}
    result = []
    for rnd in rounds:
        s = by_round.get(rnd["round_id"], {})
        result.append({**_public_round(rnd), "taken": int(s.get("taken") or 0), "reported": int(s.get("reported") or 0),
                       "average_score": round(float(s["average"]), 1) if s.get("average") is not None else None})
    return {"rounds": result}


def _round_results(round_id: str) -> tuple[dict, list[dict]]:
    with transaction() as db:
        rnd = db.execute("SELECT * FROM interview_rounds WHERE round_id=%s", (round_id,)).fetchone()
        if not rnd:
            raise HTTPException(404, "Round not found.")
        rows = db.execute("SELECT * FROM interview_sessions WHERE round_id=%s", (round_id,)).fetchall()
    results = []
    for row in rows:
        report = load_json(row.get("report"), None) or {}
        status = row["status"]
        if status == "active" and now() >= parse_time(row["deadline_at"]):
            status = "ended"
        results.append({
            "session_id": row["session_id"], "candidate_name": row["candidate_name"], "roll_number": row["roll_number"],
            "candidate_email": row["candidate_email"], "status": status, "overall_score": row["overall_score"],
            "verdict": report.get("verdict"), "questions_answered": sum(
                1 for t in load_json(row["transcript"], []) if t.get("role") == "candidate"),
            "focus_losses": int(row.get("focus_losses") or 0), "started_at": row["started_at"],
            "finished_at": row.get("finished_at"),
        })
    results.sort(key=lambda r: (r["overall_score"] is None, -(r["overall_score"] or 0), r["candidate_name"].lower()))
    return rnd, results


@router.get("/admin/rounds/{round_id}/results")
def round_results(round_id: str, admin: User = Depends(require_admin)):
    rnd, results = _round_results(round_id)
    return {"round": _public_round(rnd), "results": results}


@router.get("/admin/rounds/{round_id}/results.csv")
def round_results_csv(round_id: str, admin: User = Depends(require_admin)):
    rnd, results = _round_results(round_id)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Rank", "Roll Number", "Name", "Email", "Status", "Score (out of 100)", "Verdict",
                     "Answers given", "Times left the page", "Started (UTC)", "Finished (UTC)"])
    rank = 0
    for row in results:
        rank += 1
        values = [rank, row["roll_number"], row["candidate_name"], row["candidate_email"], row["status"],
                  "" if row["overall_score"] is None else row["overall_score"], row["verdict"] or "",
                  row["questions_answered"], row["focus_losses"], row["started_at"], row["finished_at"] or ""]
        # Spreadsheet apps run cells that start with = + - @ as formulas.
        writer.writerow([f"'{v}" if isinstance(v, str) and v[:1] in "=+-@" else v for v in values])
    name = "".join(c if c.isalnum() else "-" for c in rnd["title"])[:60] or "interview"
    return Response("﻿" + buffer.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}-results.csv"'})


@router.get("/admin/sessions/{session_id}")
def admin_session(session_id: str, admin: User = Depends(require_admin)):
    with transaction() as db:
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Interview not found.")
    return _view(row, staff=True)


@router.post("/admin/sessions/{session_id}/report")
async def admin_make_report(session_id: str, admin: User = Depends(require_admin)):
    """Make the report for an interview the student left without finishing."""
    with transaction() as db:
        row = db.execute("SELECT * FROM interview_sessions WHERE session_id=%s", (session_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Interview not found.")
    return _view(await _make_report(session_id, row), staff=True)


@router.post("/admin/rounds/{round_id}/close")
def close_round(round_id: str, admin: User = Depends(require_admin)):
    with transaction() as db:
        db.execute("UPDATE interview_rounds SET status='closed' WHERE round_id=%s", (round_id,))
        rnd = db.execute("SELECT * FROM interview_rounds WHERE round_id=%s", (round_id,)).fetchone()
    if not rnd:
        raise HTTPException(404, "Round not found.")
    return _public_round(rnd)
