"""Admin-only, database-backed question bank and trainer assessment APIs."""

from __future__ import annotations

import json
import re
import threading
import uuid
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any, Dict, List, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from modules.identity import User, require_admin
from config import settings
from modules.assessment.db import PostgresCursorAdapter, SQLiteCursorAdapter, _lock_sqlite_writes, get_db_cursor
from modules.assessment.questions import _sanitize_questions_for_candidate
from modules.assessment.assessment_workbooks import LETTERS, MAX_QUESTIONS, MAX_UPLOAD_BYTES, parse_workbook, template_bytes
from modules.assessment import cdc_aptitude, cdc_training, coding_grader, college_tests, company_patterns, scheduled_tests, strike_review, test_management


router = APIRouter(
    prefix="/api/admin/question-bank",
    tags=["Admin Question Bank"],
    dependencies=[Depends(require_admin)],
)
_schema_ready = False
_schema_ready_target: str | None = None
_schema_lock = threading.Lock()


def ensure_question_bank_schema(db) -> None:
    """Apply additive, idempotent schema changes for either supported DB."""
    global _schema_ready, _schema_ready_target
    from modules.assessment import db as assessment_db

    target = str(assessment_db.SQLITE_DB_PATH) if isinstance(db, SQLiteCursorAdapter) else "postgres"
    if _schema_ready and _schema_ready_target == target:
        return
    with _schema_lock:
        if _schema_ready and _schema_ready_target == target:
            return
        _apply_question_bank_schema(db, target)


def _apply_question_bank_schema(db, target: str) -> None:
    global _schema_ready, _schema_ready_target

    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext('learniverse.qb_schema'))")

    extra_columns = {
        "option_explanations": "TEXT",
        "source": "TEXT",
        "provenance": "VARCHAR(50)",
        "verification_status": "TEXT",
        "review_status": "VARCHAR(32) NOT NULL DEFAULT 'Approved'",
        "input_format": "TEXT",
        "output_format": "TEXT",
        "constraints_text": "TEXT",
        "sample_explanation": "TEXT",
        "test_cases": "TEXT",
        "reference_solution": "TEXT",
        "time_complexity": "VARCHAR(100)",
        "space_complexity": "VARCHAR(100)",
        "supported_languages": "TEXT",
        "structural_status": "VARCHAR(40) NOT NULL DEFAULT 'Not Checked'",
        "answer_status": "VARCHAR(40) NOT NULL DEFAULT 'Unverified'",
        "source_status": "VARCHAR(40) NOT NULL DEFAULT 'Unverified'",
        "expert_review_status": "VARCHAR(40) NOT NULL DEFAULT 'Pending'",
        "verification_evidence": "TEXT",
        "author_id": "TEXT",
    }
    if isinstance(db, SQLiteCursorAdapter):
        db.execute("PRAGMA table_info(questions)")
        existing = {str(row.get("name")) for row in db.fetchall()}
        for name, definition in extra_columns.items():
            if name not in existing:
                db.execute(f"ALTER TABLE questions ADD COLUMN {name} {definition}")
    else:
        db.execute("ALTER TABLE questions ALTER COLUMN category TYPE TEXT")
        # The legacy schema used VARCHAR(20), but current import identifiers
        # and generator labels can exceed that limit.
        db.execute("ALTER TABLE questions ALTER COLUMN generator_version TYPE TEXT")
        for name, definition in extra_columns.items():
            db.execute(f"ALTER TABLE questions ADD COLUMN IF NOT EXISTS {name} {definition}")

    ddl = [
        "CREATE TABLE IF NOT EXISTS question_categories (name TEXT PRIMARY KEY, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS question_topics (category TEXT NOT NULL, topic TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(category, topic))",
        "CREATE TABLE IF NOT EXISTS question_import_batches (batch_id TEXT PRIMARY KEY, source TEXT NOT NULL, attempted_count INTEGER NOT NULL, upserted_count INTEGER NOT NULL, review_status VARCHAR(32) NOT NULL, imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS question_companies (slug TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE)",
        "CREATE TABLE IF NOT EXISTS question_roles (slug TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE)",
        "CREATE TABLE IF NOT EXISTS question_role_links (question_id VARCHAR(100) NOT NULL REFERENCES questions(id) ON DELETE CASCADE, role_slug TEXT NOT NULL REFERENCES question_roles(slug), provenance VARCHAR(50) NOT NULL DEFAULT 'Source-Verified Practice Question', source TEXT, PRIMARY KEY(question_id, role_slug))",
        "CREATE TABLE IF NOT EXISTS question_company_roles (question_id VARCHAR(100) NOT NULL REFERENCES questions(id) ON DELETE CASCADE, company_slug TEXT NOT NULL REFERENCES question_companies(slug), role_slug TEXT NOT NULL REFERENCES question_roles(slug), recruitment_stage TEXT NOT NULL DEFAULT 'General Practice', provenance VARCHAR(50) NOT NULL, source TEXT, PRIMARY KEY(question_id, company_slug, role_slug, recruitment_stage))",
        "CREATE TABLE IF NOT EXISTS question_review_events (review_id TEXT PRIMARY KEY, question_id VARCHAR(100) NOT NULL REFERENCES questions(id) ON DELETE CASCADE, status VARCHAR(32) NOT NULL, reviewer_id TEXT NOT NULL, note TEXT NOT NULL, reviewed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS question_collections (collection_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE(owner_id, name))",
        "CREATE TABLE IF NOT EXISTS question_collection_items (collection_id TEXT NOT NULL REFERENCES question_collections(collection_id) ON DELETE CASCADE, question_id VARCHAR(100) NOT NULL REFERENCES questions(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(collection_id, question_id))",
        "CREATE TABLE IF NOT EXISTS trainer_tests (test_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL, role_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Draft', total_time INTEGER NOT NULL DEFAULT 0, total_score REAL NOT NULL DEFAULT 0, test_data TEXT NOT NULL DEFAULT '{}', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS trainer_test_sections (section_id TEXT PRIMARY KEY, test_id TEXT NOT NULL REFERENCES trainer_tests(test_id) ON DELETE CASCADE, name TEXT NOT NULL, section_type TEXT NOT NULL, time_limit INTEGER NOT NULL DEFAULT 0, questions_count INTEGER NOT NULL DEFAULT 0, score REAL NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, section_data TEXT NOT NULL DEFAULT '{}')",
        "CREATE TABLE IF NOT EXISTS trainer_test_questions (test_id TEXT NOT NULL REFERENCES trainer_tests(test_id) ON DELETE CASCADE, section_id TEXT NOT NULL REFERENCES trainer_test_sections(section_id) ON DELETE CASCADE, question_id VARCHAR(100) NOT NULL REFERENCES questions(id), position INTEGER NOT NULL DEFAULT 0, marks REAL NOT NULL DEFAULT 1, PRIMARY KEY(test_id, section_id, question_id))",
        "CREATE TABLE IF NOT EXISTS student_cohort_memberships (roll_number TEXT PRIMARY KEY, academic_year TEXT NOT NULL, department TEXT NOT NULL, section TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_student_cohort_selection ON student_cohort_memberships (academic_year, department, section)",
        "CREATE TABLE IF NOT EXISTS trainer_test_schedules (test_id TEXT PRIMARY KEY REFERENCES trainer_tests(test_id) ON DELETE CASCADE, starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ NOT NULL, description TEXT NOT NULL DEFAULT '', shuffle_questions INTEGER NOT NULL DEFAULT 0, shuffle_options INTEGER NOT NULL DEFAULT 0, question_count INTEGER NOT NULL CHECK (question_count > 0), questions TEXT NOT NULL, CHECK (starts_at < ends_at))",
        "CREATE TABLE IF NOT EXISTS trainer_test_assignments (test_id TEXT NOT NULL REFERENCES trainer_test_schedules(test_id) ON DELETE CASCADE, roll_number TEXT NOT NULL, academic_year TEXT NOT NULL, department TEXT NOT NULL, section TEXT NOT NULL, PRIMARY KEY (test_id, roll_number))",
        "CREATE INDEX IF NOT EXISTS idx_trainer_assignments_roll ON trainer_test_assignments (roll_number, test_id)",
        "CREATE TABLE IF NOT EXISTS test_registrations (test_id TEXT NOT NULL REFERENCES trainer_test_schedules(test_id) ON DELETE CASCADE, roll_number TEXT NOT NULL, record_key TEXT NOT NULL UNIQUE, principal_id TEXT NOT NULL, full_name TEXT NOT NULL, email TEXT NOT NULL, department TEXT NOT NULL, section TEXT NOT NULL, academic_year TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (test_id, roll_number))",
        "CREATE INDEX IF NOT EXISTS idx_questions_review_category_topic ON questions(review_status, category, topic)",
        "CREATE INDEX IF NOT EXISTS idx_questions_author_review ON questions(author_id, review_status)",
        "CREATE INDEX IF NOT EXISTS idx_questions_type_difficulty ON questions(question_type, difficulty)",
        "CREATE INDEX IF NOT EXISTS idx_question_company_roles_filter ON question_company_roles(company_slug, role_slug, question_id)",
        "CREATE INDEX IF NOT EXISTS idx_question_role_links_filter ON question_role_links(role_slug, question_id)",
        "CREATE INDEX IF NOT EXISTS idx_question_review_history ON question_review_events(question_id, reviewed_at)",
        "CREATE INDEX IF NOT EXISTS idx_question_collections_owner ON question_collections(owner_id, updated_at)",
        "CREATE TABLE IF NOT EXISTS assessment_retake_grants (grant_id TEXT PRIMARY KEY, test_id TEXT NOT NULL, roll_number TEXT NOT NULL, granted_by TEXT NOT NULL, reason TEXT NOT NULL, granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, used_by_session_id TEXT, used_at TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS idx_retake_grants_open ON assessment_retake_grants (test_id, roll_number, used_at)",
        "CREATE TABLE IF NOT EXISTS candidate_feedback (feedback_id TEXT PRIMARY KEY, attempt_id TEXT, roll_number TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), tags TEXT NOT NULL DEFAULT '[]', comments TEXT, submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS idx_trainer_tests_owner ON trainer_tests(owner_id, updated_at)",
        # Weekly cumulative tests (weekly_tests.py): calendars, plans and who follows each plan.
        "CREATE TABLE IF NOT EXISTS academic_calendars (calendar_id TEXT PRIMARY KEY, name TEXT NOT NULL, timezone TEXT NOT NULL, week1_starts_on TEXT NOT NULL, window_opens TEXT NOT NULL, window_closes TEXT NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS learning_plans (plan_id TEXT PRIMARY KEY, calendar_id TEXT NOT NULL REFERENCES academic_calendars(calendar_id), title TEXT NOT NULL, weeks TEXT NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS learning_plan_students (roll_number TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES learning_plans(plan_id) ON DELETE CASCADE, assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS idx_learning_plan_students_plan ON learning_plan_students (plan_id, roll_number)",
        "CREATE TABLE IF NOT EXISTS practice_tests (test_id TEXT PRIMARY KEY REFERENCES trainer_tests(test_id) ON DELETE CASCADE, roll_number TEXT NOT NULL, plan_id TEXT NOT NULL, weeks TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS idx_practice_tests_roll ON practice_tests (roll_number, created_at)",
        # Who opened, closed, edited or deleted a test (test_management.record).
        "CREATE TABLE IF NOT EXISTS admin_audit_log (event_id TEXT PRIMARY KEY, test_id TEXT NOT NULL, actor TEXT NOT NULL, "
        "action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS idx_admin_audit_log_test ON admin_audit_log (test_id, created_at)",
        # A student signed in without a roster roll number claims the roll in their @hitam.org email.
        "CREATE TABLE IF NOT EXISTS trainer_test_claims (test_id TEXT NOT NULL, roll_number TEXT NOT NULL, "
        "record_key TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (test_id, roll_number))",
    ]
    for statement in ddl:
        db.execute(statement)
    review_columns = {
        "structural_status": "VARCHAR(40)", "answer_status": "VARCHAR(40)",
        "source_status": "VARCHAR(40)", "expert_review_status": "VARCHAR(40)", "evidence": "TEXT",
    }
    if isinstance(db, SQLiteCursorAdapter):
        db.execute("PRAGMA table_info(question_review_events)")
        existing_review_columns = {str(row.get("name")) for row in db.fetchall()}
        for name, definition in review_columns.items():
            if name not in existing_review_columns:
                db.execute(f"ALTER TABLE question_review_events ADD COLUMN {name} {definition}")
    else:
        for name, definition in review_columns.items():
            db.execute(f"ALTER TABLE question_review_events ADD COLUMN IF NOT EXISTS {name} {definition}")
    if isinstance(db, SQLiteCursorAdapter):
        db.execute("PRAGMA table_info(trainer_tests)")
        test_columns = {str(row.get("name")) for row in db.fetchall()}
        if "test_data" not in test_columns:
            db.execute("ALTER TABLE trainer_tests ADD COLUMN test_data TEXT NOT NULL DEFAULT '{}' ")
    else:
        db.execute("ALTER TABLE trainer_tests ADD COLUMN IF NOT EXISTS test_data TEXT NOT NULL DEFAULT '{}' ")
    if isinstance(db, SQLiteCursorAdapter):
        db.execute("PRAGMA table_info(trainer_test_sections)")
        section_columns = {str(row.get("name")) for row in db.fetchall()}
        if "section_data" not in section_columns:
            db.execute("ALTER TABLE trainer_test_sections ADD COLUMN section_data TEXT NOT NULL DEFAULT '{}' ")
    else:
        db.execute("ALTER TABLE trainer_test_sections ADD COLUMN IF NOT EXISTS section_data TEXT NOT NULL DEFAULT '{}' ")
    if isinstance(db, SQLiteCursorAdapter):
        db.execute("PRAGMA table_info(test_sessions)")
        session_columns = {str(row.get("name")) for row in db.fetchall()}
        if session_columns and "status" in session_columns:
            if "deadline_at" not in session_columns:
                db.execute("ALTER TABLE test_sessions ADD COLUMN deadline_at TIMESTAMP")
            if "draft_revision" not in session_columns:
                db.execute("ALTER TABLE test_sessions ADD COLUMN draft_revision INTEGER NOT NULL DEFAULT 0")
            db.execute("CREATE INDEX IF NOT EXISTS idx_test_sessions_scheduled_deadline ON test_sessions (deadline_at, test_id) WHERE status = 'started'")
        if session_columns:
            db.execute("CREATE TABLE IF NOT EXISTS trainer_test_results (session_id TEXT PRIMARY KEY REFERENCES test_sessions(session_id) ON DELETE CASCADE, result_data TEXT NOT NULL)")
    else:
        db.execute("SELECT 1 WHERE to_regclass('test_sessions') IS NOT NULL")
        if db.fetchone():
            db.execute("ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ")
            db.execute("ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS draft_revision INTEGER NOT NULL DEFAULT 0")
            db.execute("ALTER TABLE test_sessions ADD COLUMN IF NOT EXISTS section_finished JSONB NOT NULL DEFAULT '{}'::jsonb")
            db.execute("CREATE INDEX IF NOT EXISTS idx_test_sessions_scheduled_deadline ON test_sessions (deadline_at, test_id) WHERE status = 'started'")
            db.execute("CREATE TABLE IF NOT EXISTS trainer_test_results (session_id UUID PRIMARY KEY REFERENCES test_sessions(session_id) ON DELETE CASCADE, result_data TEXT NOT NULL)")
    db.commit()
    _schema_ready_target = target
    _schema_ready = True


def _decode_json(value: Any, fallback: Any = None) -> Any:
    if value is None:
        return fallback
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return fallback


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.strip().casefold()).strip("-")


class QuestionReviewRequest(BaseModel):
    status: str
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=12, max_length=2000)]
    structural_status: Optional[str] = None
    answer_status: Optional[str] = None
    source_status: Optional[str] = None
    expert_review_status: Optional[str] = None
    evidence: Optional[str] = Field(default=None, max_length=4000)
    correct_option: Optional[str] = Field(default=None, max_length=10)


class BulkApproveFilters(BaseModel):
    """The question list's own filters. Review status is left out: only pending questions are approved."""
    model_config = ConfigDict(extra="forbid")

    search: str = Field(default="", max_length=200)
    category: str = Field(default="", max_length=100)
    topic: str = Field(default="", max_length=100)
    difficulty: str = Field(default="", max_length=20)
    question_type: str = Field(default="", max_length=50)
    company: str = Field(default="", max_length=100)
    role: str = Field(default="", max_length=100)
    mine: bool = False


class BulkApproveSelection(BaseModel):
    """Either the ticked questions or every pending question matching the filters."""
    model_config = ConfigDict(extra="forbid")

    question_ids: Optional[Annotated[List[str], Field(min_length=1, max_length=500)]] = None
    filters: Optional[BulkApproveFilters] = None

    @model_validator(mode="after")
    def one_selection(self):
        if (self.question_ids is None) == (self.filters is None):
            raise ValueError("Send either question_ids or filters.")
        return self


class BulkApproveRequest(BulkApproveSelection):
    evidence: Annotated[str, StringConstraints(strip_whitespace=True, min_length=20, max_length=4000)]
    # The count the admin confirmed. If the bank changed since, nothing is approved.
    expected_count: int = Field(ge=1)


class CreateQuestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=3, max_length=4000)
    topic: str = Field(min_length=1, max_length=100)
    subtopic: Optional[str] = Field(default="General", max_length=100)
    difficulty: Literal["Easy", "Medium", "Hard"] = "Medium"
    category: Optional[str] = Field(default="General", max_length=100)
    options: List[str] = Field(min_length=2, max_length=10)
    correct_option: str = Field(min_length=1, max_length=10)
    explanation: Optional[str] = Field(default="", max_length=4000)
    tags: Optional[List[str]] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_mcq(self):
        self.question = self.question.strip()
        self.topic = self.topic.strip()
        self.options = [option.strip() for option in self.options]
        self.correct_option = self.correct_option.strip().upper()
        if len(self.question) < 3 or not self.topic:
            raise ValueError("Enter a question and topic.")
        if any(not option for option in self.options):
            raise ValueError("All options must contain text.")
        if len({option.casefold() for option in self.options}) != len(self.options):
            raise ValueError("Options must be distinct.")
        if len(self.correct_option) != 1 or self.correct_option not in "ABCDEFGHIJ"[:len(self.options)]:
            raise ValueError("Select exactly one correct answer from the provided options.")
        return self


class CollectionRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str = Field(default="", max_length=2000)
    question_ids: List[str] = Field(min_length=1, max_length=500)


class TrainerTestRequest(BaseModel):
    id: Optional[str] = None
    title: str = Field(min_length=2, max_length=200)
    roleName: str = Field(default="", max_length=160)
    status: str = "Draft"
    totalTime: int = Field(default=0, ge=0, le=1440)
    totalScore: float = Field(default=0, ge=0)
    sections: List[Dict[str, Any]] = Field(default_factory=list, max_length=100)
    # The draft revision the admin opened. With it, a save made after another admin's save is refused
    # instead of silently replacing their work. Older clients leave it out and are not checked.
    revision: Optional[int] = Field(default=None, ge=0)


@router.get("/custom-tests/template")
def download_assessment_template():
    return Response(
        template_bytes(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="learniverse-question-template.xlsx"'},
    )


@router.post("/custom-tests/preview")
async def preview_assessment_workbook(request: Request, filename: str = Query(max_length=250)):
    contents = bytearray()
    async for chunk in request.stream():
        if len(contents) + len(chunk) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "Upload a workbook no larger than 5 MB.")
        contents.extend(chunk)
    rows = await run_in_threadpool(parse_workbook, bytes(contents), filename)
    # Without coding rows of its own, the server adds coding questions; the form needs to know
    # for its totals and timers.
    own_coding = any(str(row.get("type") or "").strip().casefold() in {"coding", "code", "program", "programming"}
                     for row in rows)
    return {"rows": rows, "coding_questions": 0 if own_coding else settings.SCHEDULED_TEST_CODING_QUESTIONS}


@router.get("/custom-tests/audiences")
def list_assessment_audiences(db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    return {"groups": scheduled_tests.audience_groups(db)}


def _roster_names() -> dict[str, str]:
    from modules.assessment.candidates import _get_roster

    return {str(s.get("roll_number") or "").strip().upper(): s.get("name") or "" for s in _get_roster()}


@router.get("/custom-tests/audiences/students")
def list_audience_students(academic_year: str = Query(min_length=1, max_length=40), db=Depends(get_db_cursor)):
    """Every student of one academic year, by class, for picking students one at a time."""
    ensure_question_bank_schema(db)
    names = _roster_names()
    db.execute("SELECT roll_number, academic_year, department, section FROM student_cohort_memberships "
               "WHERE academic_year=%s ORDER BY department, section, roll_number", (academic_year.strip(),))
    return {"students": [{"roll_number": row["roll_number"], "name": names.get(str(row["roll_number"]).upper(), ""),
                          "academic_year": row["academic_year"], "department": row["department"],
                          "section": row["section"]} for row in db.fetchall()]}


@router.post("/custom-tests", status_code=201)
def publish_uploaded_assessment(
    payload: scheduled_tests.ScheduledTestInput, user: User = Depends(require_admin), db=Depends(get_db_cursor),
):
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"scheduled-create:{payload.request_id}",))
    return scheduled_tests.create_scheduled_test(db, user.id, payload, datetime.now(timezone.utc),
                                                 extra_metadata=_creator(user))


@router.get("/cdc-training/groups")
def list_cdc_training_groups():
    """Training groups with their question counts and test pattern; no questions or answers."""
    return {"groups": [group.summary() for group in cdc_training.training_groups()]}


@router.post("/cdc-training/tests", status_code=201)
def create_cdc_training_test(
    payload: cdc_training.TrainingTestInput, user: User = Depends(require_admin), db=Depends(get_db_cursor),
):
    scheduled, group = cdc_training.test_input(payload)
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"scheduled-create:{scheduled.request_id}",))
    created = scheduled_tests.create_scheduled_test(db, user.id, scheduled, datetime.now(timezone.utc),
                                                    extra_metadata={"cdcTrainingGroup": group.name, **_creator(user)},
                                                    pool_coding=False)
    return {**created, "group": group.name, "total_marks": group.pattern()["total_marks"],
            "duration_minutes": cdc_training.TEST_MINUTES}


@router.get("/cdc-training/aptitude")
def cdc_aptitude_overview():
    """The aptitude test pattern and the training batches it can be given to; no questions or roll numbers."""
    return {"aptitude": cdc_aptitude.aptitude_bank().summary(), "batches": cdc_aptitude.batch_summaries()}


@router.get("/cdc-training/aptitude/tests")
def list_cdc_aptitude_tests(db=Depends(get_db_cursor)):
    """Aptitude tests made from the CDC Training card, with their batches and whether they can still change."""
    ensure_question_bank_schema(db)
    return {"tests": cdc_aptitude.scheduled_tests_list(db, datetime.now(timezone.utc))}


@router.put("/cdc-training/aptitude/tests/{test_id}")
def edit_cdc_aptitude_test(test_id: str, payload: cdc_aptitude.AptitudeEditInput, user: User = Depends(require_admin),
                           db=Depends(get_db_cursor)):
    """Change an aptitude test's name, time, batches and students before it starts."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return cdc_aptitude.edit_test(db, test_id, payload, datetime.now(timezone.utc), _actor(user), lock)


@router.post("/cdc-training/aptitude/readiness")
def cdc_aptitude_readiness(payload: cdc_aptitude.Pick, db=Depends(get_db_cursor)):
    """Picked students who are not in any batch roster, or have no Learniverse test attempt yet."""
    ensure_question_bank_schema(db)
    return cdc_aptitude.readiness(db, payload)


@router.post("/cdc-training/aptitude/clashes")
def cdc_aptitude_clashes(payload: cdc_aptitude.Audience, ignore_test_id: str = Query(default="", max_length=120),
                         db=Depends(get_db_cursor)):
    """Tests in the same window that already include some of the picked students (a warning, not a block)."""
    ensure_question_bank_schema(db)
    return {"clashes": cdc_aptitude.clashes(db, payload, ignore_test_id)}


@router.get("/cdc-training/batches/{name}/students")
def cdc_batch_students(name: str):
    """A training batch's roster (roll number, name, branch) so the admin can check who takes the test."""
    return cdc_aptitude.batch_students(name)


@router.post("/cdc-training/aptitude/tests", status_code=201)
def create_cdc_aptitude_test(
    payload: cdc_aptitude.AptitudeTestInput, user: User = Depends(require_admin), db=Depends(get_db_cursor),
):
    scheduled, bank, batch_names = cdc_aptitude.test_input(payload)
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"scheduled-create:{scheduled.request_id}",))
    group = ", ".join(batch_names) or "selected students"
    created = scheduled_tests.create_scheduled_test(
        db, user.id, scheduled, datetime.now(timezone.utc),
        extra_metadata={"cdcTrainingGroup": f"{bank.name}: {group}"[:200], **cdc_aptitude.audience_metadata(payload),
                        **_creator(user)},
        pool_coding=False)
    return {**created, "group": group, "batches": batch_names, "total_marks": bank.pattern()["total_marks"],
            "duration_minutes": cdc_aptitude.TEST_MINUTES}


@router.get("/college-tests")
def college_tests_overview(db=Depends(get_db_cursor)):
    """The visiting college's batches and their patterns (no questions), and the tests made so far."""
    ensure_question_bank_schema(db)
    return {**college_tests.overview(), "tests": college_tests.tests_list(db, datetime.now(timezone.utc))}


@router.post("/college-tests", status_code=201)
def create_college_test(payload: college_tests.CollegeTestInput, user: User = Depends(require_admin),
                        db=Depends(get_db_cursor)):
    """One batch's test with a registration link that only the listed (present) roll numbers can use."""
    scheduled, batch, college = college_tests.test_input(payload)
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"scheduled-create:{scheduled.request_id}",))
    created = scheduled_tests.create_scheduled_test(
        db, user.id, scheduled, datetime.now(timezone.utc),
        extra_metadata={**college_tests.roster_metadata(batch, college, payload.students), **_creator(user)},
        pool_coding=False)
    db.commit()
    pattern = batch.pattern()
    return {**created, "batch": batch.name, "papers": batch.papers, "student_count": len(payload.students),
            "total_marks": pattern["total_marks"], "duration_minutes": pattern["minutes"],
            "sections": pattern["sections"]}


@router.post("/college-tests/{test_id}/students")
def add_college_test_students(test_id: str, payload: college_tests.AddStudentsInput, db=Depends(get_db_cursor)):
    """Let more roll numbers (latecomers) register for a college test."""
    ensure_question_bank_schema(db)
    return college_tests.add_students(db, test_id, payload, _row_lock(db))


class ResultsReleaseInput(BaseModel):
    published: bool


@router.post("/tests/{test_id}/results")
def publish_scheduled_results(test_id: str, payload: ResultsReleaseInput, user: User = Depends(require_admin),
                              db=Depends(get_db_cursor)):
    """Show (or hide again) each student's marks on a scheduled test."""
    ensure_question_bank_schema(db)
    result = scheduled_tests.set_results_published(db, test_id, payload.published)
    test_management.record(db, test_id, _actor(user), "results_published" if payload.published else "results_hidden")
    return result


@router.get("/facets")
def get_question_bank_facets(db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    # Older installations can already contain questions before the facet
    # catalog tables were introduced. Derive any missing catalog values from
    # those records so the category/topic dropdowns remain usable after deploy.
    db.execute(
        "INSERT INTO question_categories (name) SELECT DISTINCT category FROM questions WHERE category IS NOT NULL AND category <> '' ON CONFLICT(name) DO NOTHING"
    )
    db.execute(
        "INSERT INTO question_topics (category, topic) SELECT DISTINCT category, topic FROM questions WHERE category IS NOT NULL AND category <> '' AND topic IS NOT NULL AND topic <> '' ON CONFLICT(category, topic) DO NOTHING"
    )
    result = {}
    for name, sql in {
        "categories": "SELECT name AS value FROM question_categories ORDER BY name",
        "topics": "SELECT DISTINCT topic AS value FROM question_topics ORDER BY topic",
        "companies": "SELECT slug AS value, name FROM question_companies ORDER BY name",
        "roles": "SELECT slug AS value, name FROM question_roles ORDER BY name",
        "question_types": "SELECT DISTINCT question_type AS value FROM questions WHERE question_type IS NOT NULL AND question_type <> '' ORDER BY question_type",
    }.items():
        db.execute(sql)
        result[name] = db.fetchall()
    return result


def _question_filters(
    *, search: str = "", category: str = "", topic: str = "", difficulty: str = "", question_type: str = "",
    company: str = "", role: str = "", author_id: Optional[str] = None,
) -> tuple[List[str], List[Any]]:
    """WHERE conditions (on questions q) and parameters shared by the bank list and bulk approval."""
    where: List[str] = []
    params: List[Any] = []
    if author_id is not None:
        where.append("q.author_id = %s")
        params.append(author_id)
    if category:
        cats = [part.strip() for part in category.split(",") if part.strip()]
        if len(cats) == 1:
            where.append("q.category = %s")
            params.append(cats[0])
        elif len(cats) > 1:
            marks = ",".join(["%s"] * len(cats))
            where.append(f"q.category IN ({marks})")
            params.extend(cats)
    for col, val in (("q.topic", topic), ("q.difficulty", difficulty)):
        if val:
            where.append(f"{col} = %s")
            params.append(val)
    if question_type.casefold() == "mcq":
        where.append("LOWER(q.question_type) IN ('mcq', 'multiple_choice', 'multiple-choice')")
    elif question_type.casefold() in {"written", "scenario"}:
        where.append("LOWER(q.question_type) IN ('scenario', 'written', 'textual')")
    elif question_type:
        where.append("LOWER(q.question_type) = %s")
        params.append(question_type.casefold())
    if search.strip():
        where.append("(q.question ILIKE %s OR q.topic ILIKE %s OR q.category ILIKE %s OR CAST(q.tags AS TEXT) ILIKE %s)")
        needle = f"%{search.strip()}%"
        params.extend([needle, needle, needle, needle])
    if company:
        association_filter = ["qr.question_id=q.id"]
        association_filter.append("qr.company_slug=%s")
        params.append(company)
        if role:
            association_filter.append("qr.role_slug=%s")
            params.append(role)
        where.append("EXISTS (SELECT 1 FROM question_company_roles qr WHERE " + " AND ".join(association_filter) + ")")
    elif role:
        params.extend([role, role])
        where.append("(EXISTS (SELECT 1 FROM question_role_links qrl WHERE qrl.question_id=q.id AND qrl.role_slug=%s) OR EXISTS (SELECT 1 FROM question_company_roles qr WHERE qr.question_id=q.id AND qr.role_slug=%s))")
    return where, params


@router.get("/questions")
def list_questions(
    search: str = Query(default="", max_length=200),
    category: str = Query(default="", max_length=100),
    topic: str = Query(default="", max_length=100),
    difficulty: str = Query(default="", max_length=20),
    question_type: str = Query(default="", max_length=50),
    company: str = Query(default="", max_length=100),
    role: str = Query(default="", max_length=100),
    status: str = Query(default="Approved", max_length=32),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    sample: bool = False,
    exclude_ids: Annotated[list[str] | None, Query(max_length=MAX_QUESTIONS)] = None,
    mine: bool = False,
    user: User = Depends(require_admin),
    db=Depends(get_db_cursor),
):
    ensure_question_bank_schema(db)
    where, params = _question_filters(
        search=search, category=category, topic=topic, difficulty=difficulty, question_type=question_type,
        company=company, role=role, author_id=user.id if mine else None,
    )
    if sample or status != "all":
        where.append("q.review_status = %s")
        params.append("Approved" if sample else status)
    if sample and exclude_ids:
        marks = ",".join(["%s"] * len(exclude_ids))
        where.append(f"q.id NOT IN ({marks})")
        params.extend(exclude_ids)
    predicate = " WHERE " + " AND ".join(where) if where else ""

    db.execute(f"SELECT COUNT(*) AS total FROM questions q{predicate}", tuple(params))
    total = int((db.fetchone() or {}).get("total", 0))
    offset = 0 if sample else (page - 1) * page_size
    order = "RANDOM()" if sample else "q.category, q.topic, q.id"
    db.execute(
        "SELECT q.id, q.category, q.question_type, q.topic, q.subtopic, q.difficulty, q.question, q.options, q.correct_option, q.answer, q.explanation, q.option_explanations, q.tags, q.examples, q.source, q.provenance, q.verification_status, q.review_status, q.structural_status, q.answer_status, q.source_status, q.expert_review_status, q.verification_evidence, q.input_format, q.output_format, q.constraints_text, q.sample_explanation, q.test_cases, q.reference_solution, q.time_complexity, q.space_complexity, q.supported_languages "
        f"FROM questions q{predicate} ORDER BY {order} LIMIT %s OFFSET %s",
        tuple(params + [page_size, offset]),
    )
    rows = db.fetchall()
    items = []
    ids = [r["id"] for r in rows]
    associations: Dict[str, Dict[str, List[str]]] = {}
    if ids:
        marks = ",".join(["%s"] * len(ids))
        db.execute(
            f"SELECT qr.question_id, c.name AS company, r.name AS role, qr.recruitment_stage, qr.provenance AS association_provenance, qr.source AS association_source FROM question_company_roles qr JOIN question_companies c ON c.slug=qr.company_slug JOIN question_roles r ON r.slug=qr.role_slug WHERE qr.question_id IN ({marks})",
            tuple(ids),
        )
        for association in db.fetchall():
            target = associations.setdefault(association["question_id"], {"companies": [], "roles": [], "stages": [], "associations": []})
            for key, value in (("companies", association["company"]), ("roles", association["role"]), ("stages", association["recruitment_stage"])):
                if value not in target[key]:
                    target[key].append(value)
            target["associations"].append({k: association.get(k) for k in ("company", "role", "recruitment_stage", "association_provenance", "association_source")})
        db.execute(
            f"SELECT rl.question_id, r.name AS role FROM question_role_links rl JOIN question_roles r ON r.slug=rl.role_slug WHERE rl.question_id IN ({marks})",
            tuple(ids),
        )
        for role_link in db.fetchall():
            target = associations.setdefault(role_link["question_id"], {"companies": [], "roles": [], "stages": [], "associations": []})
            if role_link["role"] not in target["roles"]:
                target["roles"].append(role_link["role"])
    for row in rows:
        record = dict(row)
        for key in ("options", "option_explanations", "tags", "examples", "test_cases", "supported_languages"):
            record[key] = _decode_json(record.get(key), [] if key in ("options", "option_explanations", "tags", "examples", "test_cases", "supported_languages") else None)
        record.update(associations.get(record["id"], {"companies": [], "roles": [], "stages": [], "associations": []}))
        items.append(record)
    return {"items": items, "total": total, "page": page, "page_size": page_size, "pages": (total + page_size - 1) // page_size}


@router.patch("/questions/{question_id}/review")
def review_question(question_id: str, payload: QuestionReviewRequest, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    if payload.status not in {"Approved", "Pending Review", "Rejected"}:
        raise HTTPException(status_code=422, detail="Unsupported review status")
    allowed_values = {
        "structural_status": {"Not Checked", "Structurally Validated", "Needs Revision"},
        "answer_status": {"Unverified", "Deterministically Verified", "Answer Verified", "Incorrect"},
        "source_status": {"Unverified", "Repository Source Recorded", "Source Verified", "No External Source"},
        "expert_review_status": {"Pending", "Expert Reviewed", "Rejected"},
    }
    for field, allowed in allowed_values.items():
        value = getattr(payload, field)
        if value is not None and value not in allowed:
            raise HTTPException(status_code=422, detail=f"Unsupported {field}")
    if payload.status == "Approved" and not (
        payload.answer_status == "Answer Verified"
        and payload.expert_review_status == "Expert Reviewed"
        and payload.evidence and len(payload.evidence.strip()) >= 20
    ):
        raise HTTPException(status_code=422, detail="Approval requires Answer Verified, Expert Reviewed, and at least 20 characters of evidence")
    db.execute("SELECT question_type, options, correct_option FROM questions WHERE id=%s", (question_id,))
    existing = db.fetchone()
    if not existing:
        raise HTTPException(status_code=404, detail="Question not found")
    updated_correct = None
    updated_answer = None
    kind = str(existing.get("question_type") or "mcq").casefold()
    if kind in {"mcq", "multiple_choice", "multiple-choice"}:
        options = _decode_json(existing.get("options"), [])
        candidate_key = (payload.correct_option or existing.get("correct_option") or "").strip().upper()
        if payload.status == "Approved" or payload.correct_option is not None:
            if not isinstance(options, list) or candidate_key not in list(LETTERS[:len(options)]):
                raise HTTPException(status_code=422, detail="Approving an MCQ requires a valid correct option (A-D)")
            if payload.correct_option is not None:
                updated_correct = candidate_key
                updated_answer = str(options[LETTERS.index(candidate_key)])
    db.execute(
        "UPDATE questions SET review_status=%s, structural_status=COALESCE(%s, structural_status), answer_status=COALESCE(%s, answer_status), source_status=COALESCE(%s, source_status), expert_review_status=COALESCE(%s, expert_review_status), verification_evidence=COALESCE(%s, verification_evidence), correct_option=COALESCE(%s, correct_option), answer=COALESCE(%s, answer) WHERE id=%s",
        (payload.status, payload.structural_status, payload.answer_status, payload.source_status, payload.expert_review_status, payload.evidence.strip() if payload.evidence else None, updated_correct, updated_answer, question_id),
    )
    db.execute(
        "INSERT INTO question_review_events (review_id, question_id, status, reviewer_id, note, structural_status, answer_status, source_status, expert_review_status, evidence) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (str(uuid.uuid4()), question_id, payload.status, user.id, payload.note.strip(), payload.structural_status, payload.answer_status, payload.source_status, payload.expert_review_status, payload.evidence),
    )
    return {"question_id": question_id, "review_status": payload.status, "structural_status": payload.structural_status, "answer_status": payload.answer_status, "source_status": payload.source_status, "expert_review_status": payload.expert_review_status}


_SECTION_TYPE_BY_KIND = {
    "mcq": "MCQ", "multiple_choice": "MCQ", "multiple-choice": "MCQ", "coding": "Coding", "sql": "SQL",
    "scenario": "Written", "written": "Written", "textual": "Written",
}


def _bulk_skip_reason(row: dict) -> Optional[str]:
    """Why a question must be reviewed on its own, or None when a test could use it as it is."""
    kind = str(row.get("question_type") or "mcq").casefold()
    section_type = _SECTION_TYPE_BY_KIND.get(kind)
    if section_type is None:
        return "unsupported_type"
    try:
        _question_snapshot({**row, "question_type": kind}, {"id": "", "name": "", "type": section_type}, Decimal(1))
    except HTTPException:
        return {"MCQ": "missing_answer_key", "Coding": "missing_test_cases"}.get(section_type, "incomplete")
    return None


def _bulk_approve_candidates(db, selection: BulkApproveSelection, user: User, lock: str = "") -> tuple[List[str], dict]:
    """Ids that can be approved together, and a summary of what is left out and why."""
    if selection.filters is not None:
        filters = selection.filters.model_dump(exclude={"mine"})
        where, params = _question_filters(**filters, author_id=user.id if selection.filters.mine else None)
        requested = None
    else:
        requested = list(dict.fromkeys(selection.question_ids or []))
        where, params = [f"q.id IN ({','.join(['%s'] * len(requested))})"], list(requested)
    where.append("q.review_status = 'Pending Review'")
    db.execute(
        "SELECT q.id, q.question_type, q.question, q.options, q.correct_option, q.answer, q.test_cases "
        f"FROM questions q WHERE {' AND '.join(where)} ORDER BY q.id{lock}",
        tuple(params),
    )
    rows = db.fetchall()
    skipped: Counter = Counter()
    ready = []
    for row in rows:
        reason = _bulk_skip_reason(dict(row))
        if reason:
            skipped[reason] += 1
        else:
            ready.append(str(row["id"]))
    if requested is not None and len(requested) > len(rows):
        skipped["not_pending"] = len(requested) - len(rows)
    return ready, {"approvable": len(ready), "skipped": dict(skipped)}


@router.post("/questions/bulk-approve/preview")
def preview_bulk_approve(payload: BulkApproveSelection, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Count what a bulk approval would approve and what it would leave pending. Changes nothing."""
    ensure_question_bank_schema(db)
    return _bulk_approve_candidates(db, payload, user)[1]


@router.post("/questions/bulk-approve")
def bulk_approve_questions(payload: BulkApproveRequest, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Approve many pending questions at once, with one review event per question."""
    ensure_question_bank_schema(db)
    ready, summary = _bulk_approve_candidates(db, payload, user, _row_lock(db))
    if len(ready) != payload.expected_count:
        raise HTTPException(
            status_code=409,
            detail=f"The question bank changed: {len(ready)} questions can be approved now, not {payload.expected_count}. "
                   "Nothing was approved. Check the new count and try again.",
        )
    note = f"Bulk approval of {len(ready)} questions."
    verdict = ("Approved", "Structurally Validated", "Answer Verified", "Expert Reviewed", payload.evidence)
    for start in range(0, len(ready), 500):
        batch = ready[start:start + 500]
        db.execute(
            "UPDATE questions SET review_status=%s, structural_status=%s, answer_status=%s, expert_review_status=%s, "
            f"verification_evidence=%s WHERE id IN ({','.join(['%s'] * len(batch))})",
            (*verdict, *batch),
        )
        db.execute(
            "INSERT INTO question_review_events (review_id, question_id, reviewer_id, note, status, structural_status, "
            f"answer_status, expert_review_status, evidence) VALUES {','.join(['(%s, %s, %s, %s, %s, %s, %s, %s, %s)'] * len(batch))}",
            tuple(value for question_id in batch for value in (str(uuid.uuid4()), question_id, user.id, note, *verdict)),
        )
    return {"approved": len(ready), "skipped": summary["skipped"]}


LEGACY_SAMPLE_QUESTION_IDS = frozenset(f"q-{number}" for number in range(101, 111))


def _assert_approved_questions(db, ids: List[str]) -> None:
    if not ids:
        return

    counts = Counter(ids)
    placeholders = ",".join(["%s"] * len(counts))
    db.execute(f"SELECT id, review_status FROM questions WHERE id IN ({placeholders})", tuple(counts))
    statuses = {row["id"]: row["review_status"] for row in db.fetchall()}
    invalid = {}
    for question_id, count in counts.items():
        reasons = []
        if question_id.startswith(("custom-", "my-q-")):
            reasons.append("Legacy custom ID. Create the question in the question bank and review it first.")
        elif question_id in LEGACY_SAMPLE_QUESTION_IDS:
            reasons.append("Legacy sample ID. Select a reviewed question from the question bank.")
        elif question_id not in statuses:
            reasons.append("Question does not exist.")
        elif statuses[question_id] != "Approved":
            reasons.append(f"Question is not Approved (current status: {statuses[question_id]}).")
        if count > 1:
            reasons.append("Question ID appears more than once.")
        if reasons:
            invalid[question_id] = " ".join(reasons)

    if invalid:
        raise HTTPException(status_code=400, detail={
            "message": "Select distinct, approved questions from the question bank.",
            "invalid_questions": [{"id": question_id, "reason": reason} for question_id, reason in invalid.items()],
        })


@router.post("/questions")
def create_question(payload: CreateQuestionRequest, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    qid = f"question-{uuid.uuid4().hex}"
    answer = payload.options[ord(payload.correct_option) - ord("A")]
    db.execute(
        """
        INSERT INTO questions (
            id, category, question_type, topic, subtopic, difficulty, question,
            options, correct_option, answer, explanation, marks, negative_marks,
            review_status, tags, author_id
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'Pending Review', %s, %s)
        """,
        (
            qid, payload.category or "General", "mcq", payload.topic, payload.subtopic or "General",
            payload.difficulty, payload.question, json.dumps(payload.options), payload.correct_option,
            answer, payload.explanation or "", 1, 0,
            json.dumps(payload.tags or [payload.topic.lower()]), user.id
        )
    )
    return {"id": qid, "status": "Pending Review", "question": payload.question}


@router.post("/collections")
def create_collection(payload: CollectionRequest, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    _assert_approved_questions(db, payload.question_ids)
    collection_id = str(uuid.uuid4())
    db.execute("INSERT INTO question_collections (collection_id, owner_id, name, description) VALUES (%s, %s, %s, %s)", (collection_id, user.id, payload.name.strip(), payload.description.strip()))
    for position, question_id in enumerate(payload.question_ids):
        db.execute("INSERT INTO question_collection_items (collection_id, question_id, position) VALUES (%s, %s, %s)", (collection_id, question_id, position))
    return {"collection_id": collection_id, "name": payload.name.strip(), "question_count": len(payload.question_ids)}


@router.get("/collections")
def list_collections(user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    db.execute("SELECT c.collection_id, c.name, c.description, c.created_at, c.updated_at, COUNT(i.question_id) AS question_count FROM question_collections c LEFT JOIN question_collection_items i ON i.collection_id=c.collection_id WHERE c.owner_id=%s GROUP BY c.collection_id ORDER BY c.updated_at DESC", (user.id,))
    return {"items": db.fetchall()}


@router.get("/collections/{collection_id}")
def get_collection(collection_id: str, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    db.execute("SELECT collection_id, name, description FROM question_collections WHERE collection_id=%s AND owner_id=%s", (collection_id, user.id))
    collection = db.fetchone()
    if not collection:
        raise HTTPException(status_code=404, detail="Collection not found")
    db.execute("SELECT question_id FROM question_collection_items WHERE collection_id=%s ORDER BY position", (collection_id,))
    collection["question_ids"] = [row["question_id"] for row in db.fetchall()]
    return collection


@router.get("/company-patterns")
def list_company_patterns(db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    return company_patterns.list_company_patterns_summary(db)


@router.post("/company-patterns/{company_slug}/assemble")
def assemble_company_pattern_draft(company_slug: str, db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    return company_patterns.assemble_company_pattern(db, company_slug)


def _actor(user: User) -> str:
    """How the activity log names an admin."""
    return user.email or user.id


def _creator(user: User) -> dict:
    """Who made a test, shown to the other admins."""
    return {"createdBy": user.email} if user.email else {}


@router.get("/tests")
def list_trainer_tests(user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Every admin's tests: any admin can open, run and change a test, whoever made it."""
    ensure_question_bank_schema(db)
    db.execute("""
        SELECT t.test_id AS id, t.owner_id, t.title, t.role_name AS "roleName", t.status, t.total_time AS "totalTime",
               t.total_score AS "totalScore", t.test_data, t.created_at, t.updated_at,
               s.description, s.shuffle_questions, s.shuffle_options
        FROM trainer_tests t LEFT JOIN trainer_test_schedules s ON s.test_id=t.test_id
        WHERE t.owner_id NOT LIKE %s ORDER BY t.updated_at DESC, t.test_id
    """, (test_management.SYSTEM_OWNER_PREFIX + "%",))
    tests = db.fetchall()
    sections: dict[str, list[dict]] = {}
    if tests:
        db.execute("""
            SELECT s.test_id, s.section_data FROM trainer_test_sections s
            JOIN trainer_tests t ON t.test_id=s.test_id
            WHERE t.owner_id NOT LIKE %s ORDER BY s.test_id, s.position
        """, (test_management.SYSTEM_OWNER_PREFIX + "%",))
        for row in db.fetchall():
            sections.setdefault(row["test_id"], []).append(_decode_json(row["section_data"], {}))
    attempts = test_management.attempt_counts(db, [test["id"] for test in tests if test["id"].startswith("scheduled-")])
    for test in tests:
        metadata = _decode_json(test.pop("test_data", None), {})
        for key, value in metadata.items():
            if key not in test:
                test[key] = value
        test["sections"] = sections.get(test["id"], test.get("sections", []))
        owner = test.pop("owner_id")
        test["createdByMe"] = owner == user.id
        description = test.pop("description")
        shuffle_questions, shuffle_options = test.pop("shuffle_questions"), test.pop("shuffle_options")
        if shuffle_questions is not None:
            test.update(description=description or "", shuffleQuestions=bool(shuffle_questions),
                        shuffleOptions=bool(shuffle_options), attemptCount=attempts.get(test["id"], 0))
    return {"items": tests}


@router.put("/tests/{test_id}")
def save_trainer_test(test_id: str, payload: TrainerTestRequest, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    if test_id.startswith("scheduled-"):
        raise HTTPException(409, "An uploaded assessment is fixed after publication. Archive it or create a replacement.")
    if payload.id and payload.id != test_id:
        raise HTTPException(status_code=422, detail="Path and payload test IDs must match")
    # A test reaches students only through /publish, which gives it a schedule and a frozen copy of
    # its questions. Saving here always keeps a draft, whatever status an older client sends.
    payload.status = "Draft"
    all_ids = [str(qid) for section in payload.sections for qid in (section.get("selectedQuestionIds") or [])]
    _assert_approved_questions(db, all_ids)
    _lock_sqlite_writes(db)
    lock = " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""
    db.execute("SELECT owner_id, status, test_data FROM trainer_tests WHERE test_id=%s" + lock, (test_id,))
    existing = db.fetchone()
    if existing and str(existing["owner_id"]).startswith(test_management.SYSTEM_OWNER_PREFIX):
        raise HTTPException(status_code=404, detail="Test not found")
    if existing and existing.get("status") == "Archived":
        raise HTTPException(status_code=409, detail="Archived assessments cannot be edited.")
    # The first admin to save a draft stays its creator when others edit it.
    previous = _decode_json(existing["test_data"], {}) if existing else {}
    current_revision = int(previous.get("revision") or 0)
    if existing and payload.revision is not None and payload.revision != current_revision:
        raise HTTPException(409, "Another admin saved this draft after you opened it. Reload it to see their changes, then edit again.")
    draft_data = {**(payload.model_dump() if hasattr(payload, "model_dump") else payload.dict()),
                  **({"createdBy": previous["createdBy"]} if previous.get("createdBy") else _creator(user) if not existing else {}),
                  "revision": current_revision + 1}
    db.execute(
        "INSERT INTO trainer_tests (test_id, owner_id, title, role_name, status, total_time, total_score, test_data) VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(test_id) DO UPDATE SET title=excluded.title, role_name=excluded.role_name, status=excluded.status, total_time=excluded.total_time, total_score=excluded.total_score, test_data=excluded.test_data, updated_at=CURRENT_TIMESTAMP WHERE trainer_tests.status<>'Archived'",
        (test_id, user.id, payload.title.strip(), payload.roleName.strip(), payload.status, payload.totalTime, payload.totalScore, json.dumps(draft_data, ensure_ascii=False)),
    )
    if db.rowcount == 0:
        raise HTTPException(409, "This assessment changed. Refresh before saving again.")
    db.execute("DELETE FROM trainer_test_sections WHERE test_id=%s", (test_id,))
    for section_position, section in enumerate(payload.sections):
        section_id = str(section.get("id") or uuid.uuid4())
        section_type = str(section.get("type") or "MCQ")
        db.execute(
            "INSERT INTO trainer_test_sections (section_id, test_id, name, section_type, time_limit, questions_count, score, position, section_data) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (section_id, test_id, str(section.get("name") or section_type), section_type, int(section.get("timeLimit") or 0), int(section.get("questionsCount") or 0), float(section.get("score") or 0), section_position, json.dumps(section, ensure_ascii=False)),
        )
        selected_ids = section.get("selectedQuestionIds") or []
        for question_position, question_id in enumerate(selected_ids):
            db.execute(
                "INSERT INTO trainer_test_questions (test_id, section_id, question_id, position, marks) VALUES (%s,%s,%s,%s,%s)",
                (test_id, section_id, str(question_id), question_position, 1),
            )
    return {"id": test_id, "title": payload.title.strip(), "status": payload.status, "question_count": len(all_ids),
            "revision": draft_data["revision"]}


SUPPORTED_SECTION_TYPES = {"MCQ", "Coding", "SQL", "Written"}


def _question_snapshot(row: dict, section: dict, marks: Decimal) -> dict:
    kind = str(row.get("question_type") or "").casefold()
    timer_meta = {"section_minutes": int(section["timeLimit"])} if section.get("useSectionTimer") else {}
    snapshot = {
        "id": str(row["id"]), "section_id": section["id"], "section_name": section["name"],
        "topic": row.get("topic") or "General", "difficulty": row.get("difficulty") or "Medium",
        "question": str(row.get("question") or "").strip(), "marks": float(marks),
        **timer_meta,
    }
    if not snapshot["question"]:
        raise HTTPException(422, f"Question {row['id']} has no prompt.")
    if section["type"] == "Coding" and kind == "coding":
        source_cases = _decode_json(row.get("test_cases"), [])
        if isinstance(source_cases, list) and all(isinstance(case, dict) for case in source_cases):
            snapshot["test_cases"] = [
                {"stdin": case.get("stdin", case.get("input")),
                 "expected": case.get("expected", case.get("expected_output", case.get("output")))}
                for case in source_cases
            ]
        if not coding_grader.coding_cases(snapshot):
            raise HTTPException(422, f"Coding question {row['id']} needs verified server-grading tests.")
        examples = _decode_json(row.get("examples"), [])
        return {**snapshot, "category": "Coding", "question_type": "coding", "options": [],
                "examples": examples if isinstance(examples, list) else [], "answer": row.get("answer")}
    if section["type"] in {"SQL", "Written"} and kind in {"sql", "scenario", "written", "textual"}:
        answer_meta = _decode_json(row.get("answer"), {})
        rubrics = answer_meta.get("rubrics", []) if isinstance(answer_meta, dict) else []
        reference_sql = answer_meta.get("reference_sql") if kind == "sql" and isinstance(answer_meta, dict) else None
        # A question may bring its own tables; without them it runs on the built-in sample tables.
        schema_sql = answer_meta.get("schema_sql") if reference_sql else None
        return {**snapshot, "category": section["name"], "question_type": "scenario", "options": [],
                "rubrics": rubrics, "explanation": row.get("explanation") or "",
                **({"reference_sql": str(reference_sql)} if reference_sql else {}),
                **({"schema_sql": str(schema_sql)} if schema_sql else {})}
    if section["type"] != "MCQ" or kind not in {"mcq", "multiple_choice", "multiple-choice"}:
        raise HTTPException(422, f"Question {row['id']} does not match its section type.")
    options = _decode_json(row.get("options"), [])
    correct = str(row.get("correct_option") or "").strip().upper()
    if (not isinstance(options, list) or not 2 <= len(options) <= len(LETTERS)
            or any(not isinstance(option, str) or not option.strip() for option in options)
            or correct not in list(LETTERS[:len(options)])):
        raise HTTPException(422, f"Question {row['id']} needs valid answer options and a verified answer key.")
    return {**snapshot, "category": section["name"] or "Aptitude", "question_type": "mcq", "options": options,
            "correct_option": correct, "explanation": row.get("explanation") or ""}


def _compile_trainer_sections(db, sections: list[dict], test_id: str) -> tuple[list[dict], list[dict]]:
    if not sections or any(
        not isinstance(section, dict) or section.get("type") not in SUPPORTED_SECTION_TYPES
        or not isinstance(section.get("selectedQuestionIds"), list) or not section["selectedQuestionIds"]
        for section in sections
    ):
        raise HTTPException(422, "Add approved questions to every section before publishing.")
    ids = [str(question_id) for section in sections for question_id in section["selectedQuestionIds"]]
    if len(ids) > MAX_QUESTIONS:
        raise HTTPException(422, f"An assessment can contain at most {MAX_QUESTIONS} questions.")
    _assert_approved_questions(db, ids)
    marks = ",".join(["%s"] * len(ids))
    # Recheck review status on the same rows used to build the snapshot.
    db.execute(f"""SELECT id, category, question_type, topic, difficulty, question, options, correct_option,
                           examples, test_cases, answer, explanation
                    FROM questions WHERE id IN ({marks}) AND review_status='Approved'""", tuple(ids))
    questions_by_id = {row["id"]: row for row in db.fetchall()}
    if len(questions_by_id) != len(ids):
        raise HTTPException(409, "Question approval changed. Refresh the draft and try again.")

    snapshots = []
    compiled_sections = []
    for position, section in enumerate(sections, start=1):
        name = str(section.get("name") or "").strip()
        duration = section.get("timeLimit")
        try:
            points = Decimal(str(section.get("marksPerQuestion", 1)))
        except InvalidOperation:
            points = Decimal(0)
        if (not name or len(name) > 160 or type(duration) is not int or not 1 <= duration <= 480):
            raise HTTPException(422, "Give each section a name and a duration from 1 to 480 minutes.")
        if not points.is_finite() or not 0 < points <= 100 or points != points.quantize(Decimal("0.01")):
            raise HTTPException(422, "Marks per question must be between 0.01 and 100, using at most two decimal places.")
        compiled = {**section, "id": f"{test_id}-s{position}", "name": name,
                    "questionsCount": len(section["selectedQuestionIds"]),
                    "score": float(len(section["selectedQuestionIds"]) * points)}
        compiled_sections.append(compiled)
        snapshots.extend(_question_snapshot(questions_by_id[str(qid)], compiled, points)
                         for qid in section["selectedQuestionIds"])
    return compiled_sections, snapshots


@router.post("/tests/candidate-preview")
def preview_trainer_test(payload: TrainerTestRequest, db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    sections, snapshots = _compile_trainer_sections(db, payload.sections, "preview")
    duration = sum(section["timeLimit"] for section in sections)
    if duration > 480:
        raise HTTPException(422, "The combined section duration must be between 1 and 480 minutes.")
    return {"questions": _sanitize_questions_for_candidate(snapshots)}


@router.post("/tests/{draft_id}/publish", status_code=201)
def publish_trainer_draft(draft_id: str, payload: scheduled_tests.BankDraftScheduleInput,
                          user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    lock = " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""
    db.execute("SELECT test_id, owner_id, title, role_name, status FROM trainer_tests WHERE test_id=%s" + lock,
               (draft_id,))
    draft = db.fetchone()
    if not draft or str(draft["owner_id"]).startswith(test_management.SYSTEM_OWNER_PREFIX):
        raise HTTPException(404, "Assessment draft not found.")
    test_id = f"scheduled-{uuid.uuid5(uuid.NAMESPACE_URL, f'learniverse:trainer-draft:{draft_id}')}"
    # Another admin may have just published the same draft; return that test.
    if saved := scheduled_tests.scheduled_receipt(db, test_id, None):
        return saved
    if draft["status"] != "Draft":
        raise HTTPException(409, "Open a draft to schedule or assign it.")

    db.execute("SELECT section_data FROM trainer_test_sections WHERE test_id=%s ORDER BY position", (draft_id,))
    sections = [_decode_json(row["section_data"], {}) for row in db.fetchall()]
    compiled_sections, snapshots = _compile_trainer_sections(db, sections, test_id)
    return scheduled_tests.publish_bank_draft(
        db, user.id, test_id, draft, payload, compiled_sections, snapshots, datetime.now(timezone.utc),
        extra_metadata=_creator(user),
    )


@router.delete("/tests/{test_id}")
def delete_trainer_test(test_id: str, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    lock = " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""
    db.execute("SELECT test_id, owner_id FROM trainer_tests WHERE test_id=%s" + lock, (test_id,))
    found = db.fetchone()
    if not found or str(found["owner_id"]).startswith(test_management.SYSTEM_OWNER_PREFIX):
        raise HTTPException(status_code=404, detail="Test not found")

    db.execute("SELECT 1 FROM test_sessions WHERE test_id=%s LIMIT 1", (test_id,))
    has_sessions = db.fetchone() is not None
    if not has_sessions:
        if isinstance(db, SQLiteCursorAdapter):
            db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='test_candidate_sessions'")
        else:
            db.execute("SELECT 1 WHERE to_regclass('test_candidate_sessions') IS NOT NULL")
        if db.fetchone():
            db.execute("SELECT 1 FROM test_candidate_sessions WHERE test_id=%s LIMIT 1", (test_id,))
            has_sessions = db.fetchone() is not None
    if has_sessions:
        raise HTTPException(status_code=409, detail="This assessment has candidate sessions. Archive it to preserve their records.")

    db.execute("DELETE FROM trainer_tests WHERE test_id=%s", (test_id,))
    test_management.record(db, test_id, _actor(user), "deleted")
    # These name the test without a foreign key, so they would outlive it.
    db.execute("DELETE FROM assessment_retake_grants WHERE test_id=%s", (test_id,))
    db.execute("DELETE FROM trainer_test_claims WHERE test_id=%s", (test_id,))
    return {"deleted": True}


@router.patch("/tests/{test_id}/archive")
def archive_trainer_test(test_id: str, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    db.execute(
        "UPDATE trainer_tests SET status='Archived', updated_at=CURRENT_TIMESTAMP WHERE test_id=%s AND owner_id NOT LIKE %s",
        (test_id, test_management.SYSTEM_OWNER_PREFIX + "%"),
    )
    if db.rowcount == 0:
        raise HTTPException(status_code=404, detail="Test not found")
    test_management.record(db, test_id, _actor(user), "archived")
    return {"id": test_id, "status": "Archived"}


def _row_lock(db) -> str:
    _lock_sqlite_writes(db)
    return " FOR UPDATE" if isinstance(db, PostgresCursorAdapter) else ""


@router.patch("/tests/{test_id}/schedule")
def edit_scheduled_test(test_id: str, payload: test_management.ScheduleEditInput, user: User = Depends(require_admin),
                        db=Depends(get_db_cursor)):
    """Change a published test's name, instructions, window, shuffling or students."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    result = test_management.edit_schedule(db, test_id, payload, datetime.now(timezone.utc), lock)
    test_management.record(db, test_id, _actor(user), "details_edited",
                           {"title": payload.title, "students": payload.audience.mode,
                            **({"added": result["added"], "removed": result["removed"]}
                               if result["added"] or result["removed"] else {})})
    return result


@router.get("/tests/{test_id}/questions")
def get_scheduled_test_questions(test_id: str, db=Depends(get_db_cursor)):
    """A published test's questions with their answer keys, for the admin to check or change."""
    ensure_question_bank_schema(db)
    return test_management.question_view(db, test_id)


@router.put("/tests/{test_id}/questions")
def edit_scheduled_test_questions(test_id: str, payload: test_management.QuestionsEditInput,
                                  user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Change, add or remove a published test's questions before any student starts it."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    result = test_management.edit_questions(db, test_id, payload, lock)
    test_management.record(db, test_id, _actor(user), "questions_edited",
                           {"question_count": result["question_count"], "total_score": result["total_score"]})
    return result


@router.post("/tests/{test_id}/reconduct", status_code=201)
def reconduct_scheduled_test(test_id: str, payload: test_management.ReconductInput,
                             user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Run a published test again, with the same questions, in a new window for new or the same students."""
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"scheduled-create:{payload.request_id}",))
    result = test_management.reconduct(db, test_id, payload, user.id, user.email, datetime.now(timezone.utc))
    test_management.record(db, result["id"], _actor(user), "created_as_rerun", {"source": test_id})
    test_management.record(db, test_id, _actor(user), "reconducted", {"copy": result["id"]})
    return result


@router.post("/tests/{test_id}/open")
def open_scheduled_test(test_id: str, payload: test_management.OpenInput, user: User = Depends(require_admin),
                        db=Depends(get_db_cursor)):
    """Start a test now: an upcoming or on-hold test opens, a closed test reopens."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.open_now(db, test_id, payload, datetime.now(timezone.utc), _actor(user), lock)


@router.post("/tests/{test_id}/close")
def close_scheduled_test(test_id: str, payload: test_management.CloseInput, user: User = Depends(require_admin),
                         db=Depends(get_db_cursor)):
    """Stop a test now: a live test closes (optionally ending attempts in progress); an upcoming one goes on hold."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.close_now(db, test_id, payload, datetime.now(timezone.utc), _actor(user), lock)


@router.post("/tests/{test_id}/restore")
def restore_archived_test(test_id: str, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Bring an archived test back (a published test returns on hold)."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.restore(db, test_id, _actor(user), lock)


@router.post("/tests/{test_id}/duplicate", status_code=201)
def duplicate_scheduled_test(test_id: str, payload: test_management.DuplicateInput,
                             user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Copy a published test into a new one, on hold until an admin starts it."""
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    if isinstance(db, PostgresCursorAdapter):
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"scheduled-create:{payload.request_id}",))
    return test_management.duplicate(db, test_id, payload, user.id, user.email, datetime.now(timezone.utc))


@router.get("/tests/{test_id}/students")
def list_test_students(test_id: str, db=Depends(get_db_cursor)):
    """Every student of a test, with their class, registration and latest attempt."""
    ensure_question_bank_schema(db)
    return test_management.student_list(db, test_id, _roster_names())


@router.put("/tests/{test_id}/students")
def replace_test_students(test_id: str, payload: test_management.StudentsSetInput,
                          user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Set the students of a test to the ones picked; anyone who has started stays."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.replace_students(db, test_id, payload, _actor(user), lock)


@router.post("/tests/{test_id}/students")
def add_test_students(test_id: str, payload: test_management.StudentsAddInput, user: User = Depends(require_admin),
                      db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.add_students(db, test_id, payload, _actor(user), lock)


@router.post("/tests/{test_id}/students/remove")
def remove_test_students(test_id: str, payload: test_management.StudentsRemoveInput,
                         user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Take students who have not started off a test."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.remove_students(db, test_id, payload, _actor(user), lock)


@router.patch("/tests/{test_id}/students/{student_key}")
def edit_test_student(test_id: str, student_key: str, payload: test_management.StudentEditInput,
                      user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.edit_student(db, test_id, student_key, payload, _actor(user), lock)


@router.delete("/tests/{test_id}/students/{student_key}/retake")
def revoke_test_retake(test_id: str, student_key: str, user: User = Depends(require_admin), db=Depends(get_db_cursor)):
    """Withdraw a retake that the student has not used yet."""
    ensure_question_bank_schema(db)
    roll = scheduled_tests.attempt_key(db, test_id, student_key.strip().upper())
    db.execute("DELETE FROM assessment_retake_grants WHERE test_id=%s AND roll_number=%s AND used_at IS NULL",
               (test_id, roll))
    if db.rowcount == 0:
        raise HTTPException(404, "This student has no unused retake.")
    test_management.record(db, test_id, _actor(user), "retake_revoked", {"student": student_key})
    return {"id": test_id, "revoked": True}


@router.post("/tests/{test_id}/attempts/{session_id}/review")
def review_flagged_attempt(test_id: str, session_id: str, payload: strike_review.ReviewInput,
                           background_tasks: BackgroundTasks, user: User = Depends(require_admin),
                           db=Depends(get_db_cursor)):
    """Decide on an attempt flagged for violations: clear the flag, cancel it or mark it zero."""
    ensure_question_bank_schema(db)
    _lock_sqlite_writes(db)
    return strike_review.review_attempt(db, test_id, session_id, payload, _actor(user), background_tasks)


@router.get("/tests/{test_id}/activity")
def get_test_activity(test_id: str, db=Depends(get_db_cursor)):
    """Who opened, closed, edited, re-ran or released results of a test, newest first."""
    ensure_question_bank_schema(db)
    return test_management.activity(db, test_id)


@router.post("/tests/{test_id}/restart")
def restart_scheduled_test(test_id: str, payload: test_management.RestartInput, user: User = Depends(require_admin),
                           db=Depends(get_db_cursor)):
    """Give everyone, or the listed students, a fresh attempt; old attempts are kept aside."""
    ensure_question_bank_schema(db)
    lock = _row_lock(db)
    return test_management.restart_attempts(db, test_id, payload, datetime.now(timezone.utc), _actor(user), lock)
