"""Assessment API: the /api/assessment router and the names other code imports from here.

The endpoints live in start.py, submit.py, retake.py, candidates.py and admin_routes.py;
importing them below registers them on the shared router. Shared state such as DB_URL
lives in db.py and is deliberately not re-exported: patch or read it there.
"""
import time as _time  # noqa: F401  (tests patch _time.sleep / _time.monotonic through this name)
from contextlib import contextmanager  # noqa: F401

from config import settings  # noqa: F401
from modules.assessment import coding_grader, multi_tenant_service  # noqa: F401
from modules.assessment.router import router  # noqa: F401

from modules.assessment.rules import (  # noqa: F401
    FLAG_VIOLATIONS, MAX_ALLOWED_VIOLATIONS, NO_CAMERA_EVENT, counted_events, PLACEMENT_TEST_ID,
    FINAL_ASSESSMENT_STATUSES, _as_utc, SECTION_SAVE_GRACE,
)
from modules.assessment.db import (  # noqa: F401
    _RETRYABLE_PG_FRAGMENTS, _is_retryable_pg_error, _sqlite_schema_lock, _ping_conn,
    _get_pool, _get_live_conn, _init_sqlite_db, SQLiteCursorAdapter,
    _safe_execute_values, ensure_schema, PostgresCursorAdapter, get_db_cursor,
    _statement_savepoint, _lock_sqlite_writes, _make_json_serializable,
)
from modules.assessment.grading import (  # noqa: F401
    check_code_plagiarism, _score_coding_submission, _score_scenario_submission, _calculate_suspicion_score,
    _active_coding_grade, _candidate_coding_receipts,
)
from modules.assessment.results import (  # noqa: F401
    _existing_submission_result, _save_submission_file_backup,
)
from modules.assessment.candidates import (  # noqa: F401
    _normalized_candidate_identity, _assert_candidate_identity, _assert_session_owner, _authorized_lookup_identifier,
    ROSTER_PATH, _get_roster, lookup_student, lookup_candidate_route,
    lookup_candidate, candidate_heartbeat_route, candidate_heartbeat,
)
from modules.assessment.questions import (  # noqa: F401
    _load_local_json_fallback_questions, _get_all_questions_cached, reload_questions_cache, _sample_questions_by_difficulty,
    POSITION_DEPENDENT_OPTION_PATTERNS, _is_position_dependent_option, _prepare_candidate_question, _sanitize_questions_for_candidate,
)
from modules.assessment.schemas import (  # noqa: F401
    ProctoredAttemptRequest, StartAttemptRequest, ResumeAttemptRequest, LogViolationRequest,
    AutoSaveRequest, SubmitAttemptRequest, GradeCodeRequest, CandidateFeedbackRequest,
    DirectFixlySubmissionRequest, SubmitTestRequest, CreateTestRequest, RetakeGrantRequest,
    ResetCandidateRequest, HeartbeatRequest, BulkAssignRequest,
)
from modules.assessment.attempts import (  # noqa: F401
    _attempt_deadline, _section_windows, _keep_closed_sections, _find_assessment_session,
    _proctor_token_hash, _check_proctor_token, _candidate_result, _saved_result,
    _draft_submission,
)
from modules.assessment.start import (  # noqa: F401
    _attempt_response, published_tests_route, list_published_trainer_tests, start_attempt,
    _start_attempt, resume_attempt,
)
from modules.assessment import weekly_tests  # noqa: F401  (registers the /weekly endpoints)
from modules.assessment.retake import (  # noqa: F401
    _latest_finished_attempt, _open_retake_grant, grant_retake, reset_candidate_attempt,
)
from modules.assessment.submit import (  # noqa: F401
    log_violation_route, log_violation, autosave_assessment, auto_save,
    _coding_question, run_assessment_samples, grade_assessment_code, _grade_assessment_code,
    submit_assessment, submit_test, _finalize_assessment, expire_scheduled_attempts,
    feedback_route, submit_candidate_feedback,
)
from modules.assessment.admin_routes import (  # noqa: F401
    reset_attempts, get_fixly_submissions, get_fixly_submission_detail, submit_fixly_direct,
    export_fixly_excel_endpoint, session_analytics_route, get_session_analytics, get_admin_sessions,
    get_admin_session_detail, export_admin_sessions_csv, get_assessment_catalog, get_test_live_monitoring,
    get_assessment_drive_monitor, create_test_assessment, bulk_assign_candidates_endpoint, get_governance_outbox_status,
    trigger_outbox_reconciliation,
)
