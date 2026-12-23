"""Weekly cumulative tests and student-built practice tests from a learning plan.

A learning plan lists, week by week, the topics a group of students studies. Each
topic maps to topics of the existing question bank. An academic calendar gives the
plan its week 1, its timezone and the weekend window in which each week's test is
open.

* Scheduled test: during week N the release job publishes one test covering weeks
  1..N, open in week N's weekend window. Its id is derived from the plan and week, so
  running the job again never creates a second test.
* Practice test: a student picks any released weeks and gets a private test, open
  for a week. It has its own test id, so its result never touches the scheduled one.

Both are stored as ordinary scheduled trainer tests (trainer_tests, schedule,
assignment), so the existing runner handles the timer, autosave, submission and
scoring. Each question's category is "Week N", which gives the per-week breakdown
through the usual section scoring. Only questions approved in the question bank are used.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
import json
import logging
import math
import random
import re
import uuid
from contextlib import contextmanager
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from modules.identity import User, get_current_user, require_admin

from modules.assessment import db as _db
from modules.assessment import questions as _questions
from modules.assessment.router import router

logger = logging.getLogger("learniverse.assessment.weekly")

WEEKLY_PREFIX = "scheduled-weekly-"
PRACTICE_PREFIX = "scheduled-practice-"
OWNER = "system:weekly-tests"
DAYS = ("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN")

# Questions per week. The scheduled test weights the current week twice as much.
SCHEDULED_EARLIER_WEEK = 4
SCHEDULED_CURRENT_WEEK = 8
PRACTICE_PER_WEEK = 5
MIN_PER_WEEK = 2
TARGET_MAX_QUESTIONS = 40
MINUTES_PER_QUESTION = 1.5
PRACTICE_OPEN_DAYS = 7


def is_weekly_test(test_id: str | None) -> bool:
    return str(test_id or "").startswith((WEEKLY_PREFIX, PRACTICE_PREFIX))


# ── Plan and calendar ────────────────────────────────────────────────────────

class PlanTopic(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=120)
    # Question-bank topics that count for this plan topic. Defaults to the name.
    bank_topics: list[str] = Field(default_factory=list, max_length=20)

    def sources(self) -> set[str]:
        return {t.strip().casefold() for t in (self.bank_topics or [self.name]) if t.strip()}


class PlanWeek(BaseModel):
    week: int = Field(ge=1, le=52)
    title: str = Field(default="", max_length=120)
    topics: list[PlanTopic] = Field(min_length=1, max_length=20)


class CalendarInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    timezone: str = Field(min_length=1, max_length=60)
    week1_starts_on: date
    window_opens: str = "SAT 09:00"
    window_closes: str = "SUN 21:00"

    @field_validator("timezone")
    @classmethod
    def _zone(cls, value):
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Unknown timezone.") from None
        return value

    @field_validator("window_opens", "window_closes")
    @classmethod
    def _window(cls, value):
        parse_window_point(value)
        return value.strip().upper()


class PlanInput(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    calendar_id: str = Field(min_length=1, max_length=60)
    weeks: list[PlanWeek] = Field(min_length=1, max_length=52)

    @field_validator("weeks")
    @classmethod
    def _consecutive(cls, weeks):
        if [w.week for w in weeks] != list(range(1, len(weeks) + 1)):
            raise ValueError("Number the weeks 1, 2, 3 … in order.")
        return weeks


class PlanStudentsInput(BaseModel):
    roll_numbers: list[str] = Field(min_length=1, max_length=5000)


class PracticeInput(BaseModel):
    weeks: list[int] = Field(min_length=1, max_length=52)
    request_id: uuid.UUID | None = None


def parse_window_point(value: str) -> tuple[int, time]:
    match = re.fullmatch(r"\s*([A-Za-z]{3})\s+(\d{1,2}):(\d{2})\s*", value or "")
    if not match or match.group(1).upper() not in DAYS:
        raise ValueError("Use a day and time such as 'SAT 09:00'.")
    hour, minute = int(match.group(2)), int(match.group(3))
    if hour > 23 or minute > 59:
        raise ValueError("Use a day and time such as 'SAT 09:00'.")
    return DAYS.index(match.group(1).upper()), time(hour, minute)


def _as_date(value) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value)[:10])


def current_week(calendar: dict, now: datetime) -> int:
    """The calendar week that contains `now` in the institution's timezone (0 before week 1)."""
    local = now.astimezone(ZoneInfo(calendar["timezone"])).date()
    days = (local - _as_date(calendar["week1_starts_on"])).days
    return days // 7 + 1 if days >= 0 else 0


def weekend_window(calendar: dict, week: int) -> tuple[datetime, datetime]:
    """The UTC start and end of week `week`'s test window."""
    zone = ZoneInfo(calendar["timezone"])
    week_start = _as_date(calendar["week1_starts_on"]) + timedelta(days=7 * (week - 1))
    open_day, open_time = parse_window_point(calendar["window_opens"])
    close_day, close_time = parse_window_point(calendar["window_closes"])
    open_date = week_start + timedelta(days=(open_day - week_start.weekday()) % 7)
    close_date = open_date + timedelta(days=(close_day - open_date.weekday()) % 7)
    opens = datetime.combine(open_date, open_time, zone)
    closes = datetime.combine(close_date, close_time, zone)
    if closes <= opens:
        closes += timedelta(days=7)
    return opens.astimezone(timezone.utc), closes.astimezone(timezone.utc)


def _plan_weeks(plan: dict) -> list[PlanWeek]:
    raw = plan["weeks"]
    raw = json.loads(raw) if isinstance(raw, str) else raw
    return [PlanWeek(**week) for week in raw]


def _load_plan(db, plan_id: str) -> tuple[dict, dict] | None:
    db.execute("SELECT * FROM learning_plans WHERE plan_id=%s", (plan_id,))
    plan = db.fetchone()
    if not plan:
        return None
    db.execute("SELECT * FROM academic_calendars WHERE calendar_id=%s", (plan["calendar_id"],))
    calendar = db.fetchone()
    return (dict(plan), dict(calendar)) if calendar else None


def plan_for_student(db, roll: str) -> tuple[dict, dict] | None:
    db.execute("SELECT plan_id FROM learning_plan_students WHERE roll_number=%s", (roll,))
    row = db.fetchone()
    return _load_plan(db, row["plan_id"]) if row else None


def released_weeks(plan: dict, calendar: dict, now: datetime) -> int:
    """How many of the plan's weeks have their test released (weeks 1..N)."""
    return min(current_week(calendar, now), len(_plan_weeks(plan)))


# ── Question selection (pure) ────────────────────────────────────────────────

def _usable(question: dict) -> dict | None:
    """A copy of a bank MCQ with its options as a list, or None if it cannot be graded."""
    if str(question.get("question_type") or "mcq").casefold() not in {"mcq", "multiple_choice", "multiple-choice"}:
        return None
    if str(question.get("category") or "").casefold() == "coding":
        return None
    options = question.get("options")
    if isinstance(options, str):
        try:
            options = json.loads(options)
        except ValueError:
            return None
    return _questions._prepare_candidate_question({**question, "options": options})


def bank_index(pool: list[dict]) -> dict[tuple[str, str], list[dict]]:
    """Bank questions keyed by (category, topic), both case-folded."""
    index: dict[tuple[str, str], list[dict]] = {}
    for question in pool:
        key = (str(question.get("category") or "").strip().casefold(),
               str(question.get("topic") or "").strip().casefold())
        index.setdefault(key, []).append(question)
    return index


def topic_pool(index: dict, topic: PlanTopic) -> list[dict]:
    category = topic.category.strip().casefold()
    found = []
    for source in sorted(topic.sources()):
        found.extend(index.get((category, source), []))
    return found


def week_quotas(weeks: list[PlanWeek], current: int | None) -> dict[int, int]:
    """Questions per week. `current` (scheduled test only) gets the most questions."""
    if current is None:
        base = max(MIN_PER_WEEK, min(PRACTICE_PER_WEEK, TARGET_MAX_QUESTIONS // len(weeks)))
        return {w.week: max(base, len(w.topics)) for w in weeks}
    earlier = [w for w in weeks if w.week != current]
    now_week = next(w for w in weeks if w.week == current)
    base = SCHEDULED_EARLIER_WEEK
    if earlier:
        base = max(MIN_PER_WEEK, min(base, (TARGET_MAX_QUESTIONS - SCHEDULED_CURRENT_WEEK) // len(earlier)))
    quotas = {w.week: max(base, len(w.topics)) for w in earlier}
    quotas[current] = max(SCHEDULED_CURRENT_WEEK, len(now_week.topics), max(quotas.values(), default=0) + 1)
    return quotas


def select_questions(weeks: list[PlanWeek], pool: list[dict], *, current: int | None, seed: str) -> dict:
    """Pick the questions for the given weeks.

    Every topic of every week gets at least one question, the rest are spread round-robin
    over the week's topics, and no bank question appears twice. Problems name the week
    and say what is missing; when there are any, no question list is returned.
    """
    rng = random.Random(seed)
    index = bank_index(pool)
    quotas = week_quotas(weeks, current)
    used: set[str] = set()
    picked: list[dict] = []
    problems: list[dict] = []
    summary = []
    for week in sorted(weeks, key=lambda w: w.week):
        need = quotas[week.week]
        pools = []
        for topic in week.topics:
            usable = [q for q in (_usable(raw) for raw in topic_pool(index, topic)) if q]
            unique = {}
            for question in usable:
                unique.setdefault(str(question["id"]), question)
            candidates = [q for qid, q in sorted(unique.items()) if qid not in used]
            rng.shuffle(candidates)
            pools.append((topic, candidates))
            if not candidates:
                problems.append({"week": week.week, "message":
                                 f"Week {week.week}: the question bank has no questions for “{topic.name}”."})
        available = len({str(q["id"]) for _, cands in pools for q in cands})
        if available < need and all(cands for _, cands in pools):
            names = ", ".join(t.name for t in week.topics)
            problems.append({"week": week.week, "message":
                             f"Week {week.week} needs {need} questions but the bank has only {available} "
                             f"for its topics ({names})."})
        chosen = []

        def add(topic: PlanTopic, question: dict) -> None:
            used.add(str(question["id"]))
            chosen.append({
                **question,
                "id": str(question["id"]),
                "category": f"Week {week.week}",
                "topic": topic.name,
                "week": week.week,
                "marks": 1.0,
                "question_type": "mcq",
            })

        def take(topic: PlanTopic, cands: list[dict]) -> None:
            while cands and str(cands[0]["id"]) in used:
                cands.pop(0)
            if cands:
                add(topic, cands.pop(0))

        # First one question per topic. Topics can share bank questions, so this is a
        # matching (augmenting paths): a topic may take a shared question only if every
        # topic it displaces can be given another one. Only a topic left out by a
        # maximum matching is a real coverage problem.
        options = [[q for q in cands if str(q["id"]) not in used] for _, cands in pools]
        owner: dict[str, int] = {}

        def match(i: int, seen: set[str]) -> bool:
            for question in options[i]:
                qid = str(question["id"])
                if qid in seen:
                    continue
                seen.add(qid)
                if qid not in owner or match(owner[qid], seen):
                    owner[qid] = i
                    return True
            return False

        for i in sorted(range(len(pools)), key=lambda i: len(options[i])):
            if options[i] and not match(i, set()):
                problems.append({"week": week.week, "message":
                                 f"Week {week.week}: “{pools[i][0].name}” has no question of its own; its "
                                 f"questions are all needed by other topics."})
        reserved = {i: qid for qid, i in owner.items()}
        for i, (topic, cands) in enumerate(pools):
            if i in reserved:
                question = next(q for q in cands if str(q["id"]) == reserved[i])
                cands.remove(question)
                add(topic, question)
        while len(chosen) < need and any(cands for _, cands in pools):
            for topic, cands in pools:
                if len(chosen) < need:
                    take(topic, cands)
        picked.extend(chosen)
        summary.append({"week": week.week, "title": week.title, "topics": [t.name for t in week.topics],
                        "question_count": need})
    count = sum(quotas.values())
    return {
        "weeks": summary,
        "question_count": count,
        "total_marks": count,
        "duration_minutes": max(5, math.ceil(count * MINUTES_PER_QUESTION)),
        "problems": problems,
        "questions": [] if problems else picked,
    }


def result_summary(detailed_report: list[dict], section_breakdown: dict) -> dict:
    """Per-week marks and the topics answered wrong or left blank, most missed first."""
    weeks = []
    for name, data in section_breakdown.items():
        match = re.fullmatch(r"Week (\d+)", str(name))
        if not match:
            continue
        max_marks = data.get("max_marks") or data.get("questions") or 0
        weeks.append({
            "week": int(match.group(1)), "questions": data["questions"], "correct": data["correct"],
            "wrong": data["wrong"], "marks": round(data["marks"], 2), "max_marks": round(max_marks, 2),
            "percentage": round(data["marks"] / max_marks * 100, 1) if max_marks else 0.0,
        })
    weeks.sort(key=lambda w: w["week"])
    missed: dict[tuple[int, str], dict] = {}
    for row in detailed_report:
        match = re.fullmatch(r"Week (\d+)", str(row.get("category")))
        if not match:
            continue
        key = (int(match.group(1)), str(row.get("topic") or "General"))
        entry = missed.setdefault(key, {"week": key[0], "topic": key[1], "missed": 0, "questions": 0})
        entry["questions"] += 1
        if not row.get("is_correct"):
            entry["missed"] += 1
    revise = sorted((e for e in missed.values() if e["missed"]),
                    key=lambda e: (-e["missed"] / e["questions"], -e["missed"], e["week"], e["topic"]))
    return {"weeks": weeks, "revise_topics": revise}


# ── Publishing ───────────────────────────────────────────────────────────────

def _member(db, roll: str) -> dict:
    db.execute("SELECT academic_year, department, section FROM student_cohort_memberships WHERE roll_number=%s", (roll,))
    row = db.fetchone() or {}
    return {"academic_year": row.get("academic_year") or "", "department": row.get("department") or "",
            "section": row.get("section") or ""}


def _assign(db, test_id: str, rolls: list[str]) -> None:
    for roll in rolls:
        member = _member(db, roll)
        db.execute("""
            INSERT INTO trainer_test_assignments (test_id, roll_number, academic_year, department, section)
            VALUES (%s,%s,%s,%s,%s) ON CONFLICT (test_id, roll_number) DO NOTHING
        """, (test_id, roll, member["academic_year"], member["department"], member["section"]))


def _publish(db, test_id: str, title: str, role_name: str, description: str, selection: dict,
             starts_at: datetime, ends_at: datetime, metadata: dict) -> bool:
    """Create the test, its section and schedule. False if a test with this id already exists."""
    questions = selection["questions"]
    duration = selection["duration_minutes"]
    db.execute("""
        INSERT INTO trainer_tests (test_id, owner_id, title, role_name, status, total_time, total_score, test_data)
        VALUES (%s,%s,%s,%s,'Published',%s,%s,%s) ON CONFLICT (test_id) DO NOTHING
    """, (test_id, OWNER, title, role_name, duration, float(len(questions)), json.dumps(metadata)))
    if db.rowcount != 1:
        return False
    section = {"id": f"{test_id}-mcq", "name": "Weekly questions", "type": "MCQ", "questionsCount": len(questions),
               "timeLimit": duration, "score": float(len(questions)), "questionBreakdown": []}
    db.execute("""
        INSERT INTO trainer_test_sections (section_id, test_id, name, section_type, time_limit, questions_count,
                                           score, position, section_data)
        VALUES (%s,%s,%s,'MCQ',%s,%s,%s,0,%s)
    """, (section["id"], test_id, section["name"], duration, len(questions), float(len(questions)), json.dumps(section)))
    db.execute("""
        INSERT INTO trainer_test_schedules
            (test_id, starts_at, ends_at, description, shuffle_questions, shuffle_options, question_count, questions)
        VALUES (%s,%s,%s,%s,0,0,%s,%s)
    """, (test_id, starts_at, ends_at, description, len(questions), json.dumps(questions, ensure_ascii=False)))
    return True


def weekly_test_id(plan_id: str, week: int) -> str:
    return f"{WEEKLY_PREFIX}{plan_id}-w{week}"


def _coverage_label(weeks: list[int]) -> str:
    if len(weeks) > 1 and weeks == list(range(weeks[0], weeks[-1] + 1)):
        return f"Weeks {weeks[0]}–{weeks[-1]}"
    return ("Week " if len(weeks) == 1 else "Weeks ") + ", ".join(map(str, weeks))


def release_plan(db, plan: dict, calendar: dict, now: datetime, rolls: list[str] | None = None,
                 *, commit: bool = True) -> dict:
    """Publish this week's cumulative test for a plan, once, and assign it to the plan's students.

    Safe to call any number of times: the test id is fixed by plan and week, and an
    existing test is only given to students who were added to the plan since.
    With commit=False the caller owns the transaction (for example a request that runs
    this inside a savepoint): committing there would end the savepoint's transaction.
    """
    weeks = _plan_weeks(plan)
    week = current_week(calendar, now)
    if week < 1 or week > len(weeks):
        return {"plan_id": plan["plan_id"], "status": "no-week", "week": week}
    test_id = weekly_test_id(plan["plan_id"], week)
    if rolls is None:
        db.execute("SELECT roll_number FROM learning_plan_students WHERE plan_id=%s ORDER BY roll_number",
                   (plan["plan_id"],))
        rolls = [row["roll_number"] for row in db.fetchall()]
    db.execute("SELECT 1 FROM trainer_test_schedules WHERE test_id=%s", (test_id,))
    created = False
    if not db.fetchone():
        scope = weeks[:week]
        selection = select_questions(scope, _questions.approved_question_pool(db), current=week, seed=test_id)
        if selection["problems"]:
            logger.warning("Weekly test %s not released: %s", test_id,
                           "; ".join(p["message"] for p in selection["problems"]))
            return {"plan_id": plan["plan_id"], "status": "insufficient", "week": week,
                    "problems": selection["problems"]}
        starts_at, ends_at = weekend_window(calendar, week)
        covered = list(range(1, week + 1))
        metadata = {
            "scheduled": True,
            "scheduledStartsAt": starts_at.isoformat(), "scheduledEndsAt": ends_at.isoformat(),
            "weekly": {"kind": "scheduled", "plan_id": plan["plan_id"], "plan_title": plan["title"],
                       "week": week, "timezone": calendar["timezone"], "weeks": selection["weeks"]},
        }
        created = _publish(
            db, test_id, f"Week {week} cumulative test", plan["title"],
            f"Covers {_coverage_label(covered)} of {plan['title']}.", selection, starts_at, ends_at, metadata,
        )
    _assign(db, test_id, rolls)
    if commit:
        db.commit()
    return {"plan_id": plan["plan_id"], "status": "released" if created else "exists", "week": week,
            "test_id": test_id}


def release_due_tests(db, now: datetime | None = None) -> list[dict]:
    """The release job: this week's test for every plan. Running it again changes nothing."""
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    now = now or datetime.now(timezone.utc)
    db.execute("SELECT plan_id FROM learning_plans ORDER BY plan_id")
    results = []
    for row in db.fetchall():
        loaded = _load_plan(db, row["plan_id"])
        if loaded:
            _db._lock_sqlite_writes(db)
            results.append(release_plan(db, *loaded, now))
    return results


def release_for_student(db, roll: str, now: datetime) -> None:
    """Make sure the student's current weekly test exists and is assigned to them.

    Does not commit: the caller runs this inside a savepoint and commits with its own
    transaction (get_db_cursor commits when the request finishes).
    """
    loaded = plan_for_student(db, roll)
    if not loaded:
        return
    _db._lock_sqlite_writes(db)
    release_plan(db, *loaded, now, rolls=[roll], commit=False)


def run_release_job() -> list[dict]:
    with contextmanager(_db.get_db_cursor)() as db:
        return release_due_tests(db)


# ── Student endpoints ────────────────────────────────────────────────────────

def _student_roll(user: User) -> str:
    if user.role != "student":
        raise HTTPException(403, "Weekly tests are available to student accounts.")
    return user.record_key.strip().upper()


def _student_plan(db, roll: str) -> tuple[dict, dict]:
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    loaded = plan_for_student(db, roll)
    if not loaded:
        raise HTTPException(404, "You are not assigned to a learning plan yet.")
    return loaded


def _check_weeks(plan: dict, calendar: dict, weeks: list[int], now: datetime) -> list[PlanWeek]:
    released = released_weeks(plan, calendar, now)
    chosen = sorted(set(weeks))
    if not chosen:
        raise HTTPException(422, "Choose at least one week.")
    late = [w for w in chosen if w < 1 or w > released]
    if late:
        raise HTTPException(422, f"{_coverage_label(late)} {'is' if len(late) == 1 else 'are'} not released yet.")
    by_week = {w.week: w for w in _plan_weeks(plan)}
    return [by_week[w] for w in chosen]


@router.get("/weekly/plan")
def weekly_plan_route(current_user: User = Depends(get_current_user)):
    roll = _student_roll(current_user)
    with contextmanager(_db.get_db_cursor)() as db:
        plan, calendar = _student_plan(db, roll)
        now = datetime.now(timezone.utc)
        weeks = _plan_weeks(plan)
        released = released_weeks(plan, calendar, now)
        return {
            "plan": {"id": plan["plan_id"], "title": plan["title"], "timezone": calendar["timezone"],
                     "current_week": current_week(calendar, now), "total_weeks": len(weeks)},
            "released_weeks": [{"week": w.week, "title": w.title, "topics": [t.name for t in w.topics]}
                               for w in weeks[:released]],
            "server_time": now.isoformat(),
        }


def _practice_selection(db, roll: str, weeks: list[int], seed: str) -> tuple[dict, dict, dict, list[int]]:
    plan, calendar = _student_plan(db, roll)
    chosen = _check_weeks(plan, calendar, weeks, datetime.now(timezone.utc))
    selection = select_questions(chosen, _questions.approved_question_pool(db), current=None, seed=seed)
    return plan, calendar, selection, [w.week for w in chosen]


def _public_selection(selection: dict) -> dict:
    return {key: selection[key] for key in ("weeks", "question_count", "total_marks", "duration_minutes", "problems")}


@router.post("/weekly/practice/preview")
def practice_preview_route(req: PracticeInput, current_user: User = Depends(get_current_user)):
    roll = _student_roll(current_user)
    with contextmanager(_db.get_db_cursor)() as db:
        _, _, selection, _ = _practice_selection(db, roll, req.weeks, seed="preview")
        return _public_selection(selection)


@router.post("/weekly/practice", status_code=201)
def create_practice_route(req: PracticeInput, current_user: User = Depends(get_current_user)):
    roll = _student_roll(current_user)
    request_id = req.request_id or uuid.uuid4()
    test_id = PRACTICE_PREFIX + str(uuid.uuid5(uuid.NAMESPACE_URL, f"learniverse:practice:{roll}:{request_id}"))
    with contextmanager(_db.get_db_cursor)() as db:
        plan, calendar, selection, chosen = _practice_selection(db, roll, req.weeks, seed=test_id)
        db.execute("SELECT test_id FROM practice_tests WHERE test_id=%s AND roll_number=%s", (test_id, roll))
        if db.fetchone():
            return {"test_id": test_id, **_public_selection(selection)}
        if selection["problems"]:
            raise HTTPException(422, {"message": "Some weeks do not have enough questions.",
                                      "problems": selection["problems"]})
        _db._lock_sqlite_writes(db)
        now = datetime.now(timezone.utc)
        metadata = {"weekly": {"kind": "practice", "plan_id": plan["plan_id"], "plan_title": plan["title"],
                               "timezone": calendar["timezone"], "weeks": selection["weeks"]}}
        label = _coverage_label(chosen)
        if not _publish(db, test_id, f"Practice · {label}", plan["title"], f"Practice test on {label}.",
                        selection, now, now + timedelta(days=PRACTICE_OPEN_DAYS), metadata):
            raise HTTPException(409, "This practice test was already created. Refresh your practice history.")
        _assign(db, test_id, [roll])
        db.execute("INSERT INTO practice_tests (test_id, roll_number, plan_id, weeks) VALUES (%s,%s,%s,%s)",
                   (test_id, roll, plan["plan_id"], json.dumps(chosen)))
        db.commit()
        return {"test_id": test_id, **_public_selection(selection)}


def _latest_result(db, test_id: str, roll: str) -> tuple[dict | None, dict | None]:
    db.execute("""
        SELECT ts.session_id, ts.status, ts.end_time, r.result_data FROM test_sessions ts
        LEFT JOIN trainer_test_results r ON r.session_id=ts.session_id
        WHERE ts.test_id=%s AND ts.student_roll_number=%s
        ORDER BY ts.start_time DESC LIMIT 1
    """, (test_id, roll))
    row = db.fetchone()
    if not row:
        return None, None
    data = row["result_data"]
    data = json.loads(data) if isinstance(data, str) else data
    return dict(row), data


def candidate_view(result: dict) -> dict:
    """What the student sees of a finished weekly or practice attempt."""
    score = result.get("score") or {}
    weekly = result.get("weekly") or {}
    return {
        "score": {key: score.get(key) for key in ("total", "max_marks", "percentage", "attempted", "question_count")},
        "weeks": weekly.get("weeks", []),
        "revise_topics": weekly.get("revise_topics", []),
    }


@router.get("/weekly/practice")
def practice_history_route(current_user: User = Depends(get_current_user)):
    roll = _student_roll(current_user)
    with contextmanager(_db.get_db_cursor)() as db:
        from modules.assessment.question_bank_admin import ensure_question_bank_schema
        from modules.assessment.scheduled_tests import as_utc

        ensure_question_bank_schema(db)
        db.execute("""
            SELECT p.test_id, p.weeks, p.created_at, t.title, t.total_time, t.total_score, s.question_count, s.ends_at
            FROM practice_tests p JOIN trainer_tests t ON t.test_id=p.test_id
            JOIN trainer_test_schedules s ON s.test_id=p.test_id
            WHERE p.roll_number=%s ORDER BY p.created_at DESC, p.test_id
        """, (roll,))
        items = []
        now = datetime.now(timezone.utc)
        for row in db.fetchall():
            session, result = _latest_result(db, row["test_id"], roll)
            status = "Not started"
            if session:
                status = "Submitted" if session["status"] in {"completed", "auto_submitted", "disqualified"} else "In progress"
            if status != "Submitted" and now >= as_utc(row["ends_at"]):
                status = "Expired" if not session else status
            weeks = row["weeks"]
            items.append({
                "test_id": row["test_id"], "title": row["title"],
                "weeks": json.loads(weeks) if isinstance(weeks, str) else weeks,
                "created_at": str(row["created_at"]), "ends_at": as_utc(row["ends_at"]).isoformat(),
                "question_count": row["question_count"], "total_score": row["total_score"],
                "total_time": row["total_time"], "status": status,
                **({"result": candidate_view(result)} if result else {}),
            })
        return {"items": items}


@router.get("/weekly/results/{test_id}")
def weekly_result_route(test_id: str, current_user: User = Depends(get_current_user)):
    roll = _student_roll(current_user)
    if not is_weekly_test(test_id):
        raise HTTPException(404, "Result not found.")
    with contextmanager(_db.get_db_cursor)() as db:
        from modules.assessment.question_bank_admin import ensure_question_bank_schema

        ensure_question_bank_schema(db)
        db.execute("SELECT 1 FROM trainer_test_assignments WHERE test_id=%s AND roll_number=%s", (test_id, roll))
        if not db.fetchone():
            raise HTTPException(404, "Result not found.")
        _, result = _latest_result(db, test_id, roll)
        if not result:
            raise HTTPException(404, "This test has no submitted attempt yet.")
        return {"test_id": test_id, **candidate_view(result)}


# ── Admin endpoints ──────────────────────────────────────────────────────────

_ID = re.compile(r"[a-z0-9][a-z0-9-]{1,59}")


def _check_id(value: str, label: str) -> str:
    if not _ID.fullmatch(value):
        raise HTTPException(422, f"Use 2–60 lowercase letters, digits or hyphens for the {label}.")
    return value


@router.put("/weekly/admin/calendars/{calendar_id}")
def put_calendar_route(calendar_id: str, req: CalendarInput, admin: User = Depends(require_admin)):
    _check_id(calendar_id, "calendar id")
    with contextmanager(_db.get_db_cursor)() as db:
        from modules.assessment.question_bank_admin import ensure_question_bank_schema

        ensure_question_bank_schema(db)
        db.execute("""
            INSERT INTO academic_calendars (calendar_id, name, timezone, week1_starts_on, window_opens, window_closes)
            VALUES (%s,%s,%s,%s,%s,%s)
            ON CONFLICT (calendar_id) DO UPDATE SET name=excluded.name, timezone=excluded.timezone,
                week1_starts_on=excluded.week1_starts_on, window_opens=excluded.window_opens,
                window_closes=excluded.window_closes, updated_at=CURRENT_TIMESTAMP
        """, (calendar_id, req.name, req.timezone, req.week1_starts_on.isoformat(), req.window_opens, req.window_closes))
        db.commit()
        return {"calendar_id": calendar_id, **req.model_dump(mode="json")}


@router.put("/weekly/admin/plans/{plan_id}")
def put_plan_route(plan_id: str, req: PlanInput, admin: User = Depends(require_admin)):
    _check_id(plan_id, "plan id")
    with contextmanager(_db.get_db_cursor)() as db:
        from modules.assessment.question_bank_admin import ensure_question_bank_schema

        ensure_question_bank_schema(db)
        db.execute("SELECT 1 FROM academic_calendars WHERE calendar_id=%s", (req.calendar_id,))
        if not db.fetchone():
            raise HTTPException(422, "Create the academic calendar first.")
        # Every week must be able to fill a practice test on its own.
        pool = _questions.approved_question_pool(db)
        problems = [p for week in req.weeks
                    for p in select_questions([week], pool, current=None, seed=plan_id)["problems"]]
        if problems:
            raise HTTPException(422, {"message": "Some weeks do not have enough questions in the bank.",
                                      "problems": problems})
        weeks = json.dumps([w.model_dump() for w in req.weeks], ensure_ascii=False)
        db.execute("""
            INSERT INTO learning_plans (plan_id, calendar_id, title, weeks) VALUES (%s,%s,%s,%s)
            ON CONFLICT (plan_id) DO UPDATE SET calendar_id=excluded.calendar_id, title=excluded.title,
                weeks=excluded.weeks, updated_at=CURRENT_TIMESTAMP
        """, (plan_id, req.calendar_id, req.title, weeks))
        db.commit()
        return {"plan_id": plan_id, "weeks": len(req.weeks)}


@router.put("/weekly/admin/plans/{plan_id}/students")
def put_plan_students_route(plan_id: str, req: PlanStudentsInput, admin: User = Depends(require_admin)):
    rolls = sorted({roll.strip().upper() for roll in req.roll_numbers if roll.strip()})
    if any(not re.fullmatch(r"[A-Z0-9]{8,12}", roll) for roll in rolls):
        raise HTTPException(422, "Enter valid roll numbers.")
    with contextmanager(_db.get_db_cursor)() as db:
        from modules.assessment.question_bank_admin import ensure_question_bank_schema

        ensure_question_bank_schema(db)
        if not _load_plan(db, plan_id):
            raise HTTPException(404, "Learning plan not found.")
        for roll in rolls:
            db.execute("""
                INSERT INTO learning_plan_students (roll_number, plan_id) VALUES (%s,%s)
                ON CONFLICT (roll_number) DO UPDATE SET plan_id=excluded.plan_id, assigned_at=CURRENT_TIMESTAMP
            """, (roll, plan_id))
        db.commit()
        return {"plan_id": plan_id, "assigned": len(rolls)}


@router.post("/weekly/admin/release")
def release_route(admin: User = Depends(require_admin)):
    with contextmanager(_db.get_db_cursor)() as db:
        return {"results": release_due_tests(db)}
