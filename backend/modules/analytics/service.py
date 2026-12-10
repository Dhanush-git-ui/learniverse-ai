"""Analytics persistence and dashboard queries."""
from contextlib import contextmanager
import logging
import uuid
from datetime import datetime, timezone
from fastapi import HTTPException

logger = logging.getLogger("learniverse.analytics")


class AnalyticsUnavailableError(RuntimeError):
    """Raised when durable analytics persistence or retrieval cannot reach the database."""


# ──────────────────────────────────────────────────────────────────────────────
# Internal: get a connection from the shared pool in app.py
# ──────────────────────────────────────────────────────────────────────────────
def _conn():
    """Returns a raw psycopg2 connection from the app-level pool, or None."""
    try:
        from db_pool import get_db_conn
        return get_db_conn()
    except Exception:
        return None


def _release(conn, close: bool = False):
    try:
        from db_pool import release_db_conn
        release_db_conn(conn, close=close)
    except Exception:
        pass


# ──────────────────────────────────────────────────────────────────────────────
# 1. Upsert user row (called on every authenticated request)
# ──────────────────────────────────────────────────────────────────────────────
@contextmanager
def durable_analytics_write():
    conn = _conn()
    if conn is None:
        raise _analytics_write_unavailable()
    try:
        with conn, conn.cursor() as cursor:
            yield cursor
    except HTTPException:
        raise
    except Exception as error:
        logger.warning("Durable analytics write failed (%s)", type(error).__name__)
        raise _analytics_write_unavailable() from error
    finally:
        _release(conn)


def _analytics_write_unavailable():
    return HTTPException(503, "Could not save progress. Please try again.", headers={"Retry-After": "2"})


def upsert_user(user_id: str, roll_number: str, name: str = "",
                email: str = "", role: str = "student", branch: str = "", college: str = "HITAM Hyderabad"):
    try:
        with durable_analytics_write() as cursor:
            upsert_user_record(cursor, user_id, roll_number, name, email, role, branch, college)
    except HTTPException:
        logger.debug("Could not update analytics profile")


def upsert_user_record(cur, user_id, roll_number, name, email, role, branch, college):
    cur.execute("""
        INSERT INTO users (id, roll_number, name, email, role, branch, college, last_seen_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
        ON CONFLICT (id) DO UPDATE
            SET name         = EXCLUDED.name,
                email        = EXCLUDED.email,
                branch       = EXCLUDED.branch,
                last_seen_at = NOW();
    """, (user_id, roll_number.upper(), name, email.lower(), role, branch, college))

# ──────────────────────────────────────────────────────────────────────────────
# 2. Log a topic view
# ──────────────────────────────────────────────────────────────────────────────
def log_topic_view(user_id: str, topic_slug: str, topic_name: str = "",
                   tab: str = "overview", duration_seconds: int = 0) -> bool:
    conn = _conn()
    if not conn:
        return False
    try:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO topic_views (user_id, topic_slug, topic_name, tab, duration_seconds)
            VALUES (%s, %s, %s, %s, %s);
        """, (user_id, topic_slug, topic_name, tab, duration_seconds))
        conn.commit()
        cur.close()
        return True
    except Exception as e:
        logger.warning("[ANALYTICS log_topic_view] %s", type(e).__name__)
        try: conn.rollback()
        except Exception: pass
        return False
    finally:
        _release(conn)


# ──────────────────────────────────────────────────────────────────────────────
# 3. Log a chat message
# ──────────────────────────────────────────────────────────────────────────────
def log_chat_message(user_id: str, topic_slug: str, mode: str,
                     role: str, content: str) -> bool:
    conn = _conn()
    if not conn:
        return False
    try:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO chat_messages (user_id, topic_slug, mode, role, content)
            VALUES (%s, %s, %s, %s, %s);
        """, (user_id, topic_slug, mode[:20], role[:20], content[:4000]))
        conn.commit()
        cur.close()
        return True
    except Exception as e:
        logger.warning("[ANALYTICS log_chat_message] %s", type(e).__name__)
        try: conn.rollback()
        except Exception: pass
        return False
    finally:
        _release(conn)


# ──────────────────────────────────────────────────────────────────────────────
# 4. Log an MCQ attempt
# ──────────────────────────────────────────────────────────────────────────────
def insert_mcq_attempt(cur, user_id: str, topic_slug: str, question_id: str,
                    selected_idx: int, correct_idx: int, is_correct: bool,
                    time_taken_s: int = 0, hint_used: bool = False,
                    selected_answer: str = "", correct_answer: str = "",
                    question_text: str = "", explanation: str = "") -> None:
    cur.execute("""
        INSERT INTO mcq_attempts
            (user_id, topic_slug, question_id, selected_idx, correct_idx,
             is_correct, time_taken_s, hint_used, selected_answer, correct_answer, question_text, explanation)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
    """, (user_id, topic_slug, question_id, selected_idx, correct_idx,
          is_correct, time_taken_s, hint_used,
          (selected_answer or "")[:2000], (correct_answer or "")[:2000],
          (question_text or "")[:4000], (explanation or "")[:4000]))

# ──────────────────────────────────────────────────────────────────────────────
# 5. Log a coding submission
# ──────────────────────────────────────────────────────────────────────────────
def log_coding_submission(user_id: str, problem_id: str, problem_title: str,
                          topic_slug: str, language: str, code: str,
                          action: str, verdict: str,
                          passed: int = 0, total: int = 0,
                          runtime_ms: int = 0, memory_kb: int = 0, *, assessment_graded: bool = False) -> bool:
    conn = _conn()
    if not conn:
        return False
    try:
        cur = conn.cursor()
        insert_coding_submission(cur, user_id, problem_id, problem_title, topic_slug,
                                 language, code, action, verdict, passed, total, runtime_ms, memory_kb,
                                 assessment_graded=assessment_graded)
        conn.commit()
        cur.close()
        return True
    except Exception as e:
        logger.warning("[ANALYTICS log_coding_submission] %s", type(e).__name__)
        try: conn.rollback()
        except Exception: pass
        return False
    finally:
        _release(conn)


def insert_coding_submission(cur, user_id, problem_id, problem_title, topic_slug,
                             language, code, action, verdict, passed, total, runtime_ms, memory_kb,
                             *, execution_attempt_id=None, assessment_graded=False):
    cur.execute("""
        INSERT INTO coding_submissions
            (user_id, problem_id, problem_title, topic_slug, language, code,
             action, verdict, passed, total, runtime_ms, memory_kb, execution_attempt_id, assessment_graded)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
    """, (user_id, problem_id, problem_title, topic_slug, language,
          code[:20000], action, verdict, passed, total, runtime_ms, memory_kb, execution_attempt_id, assessment_graded))


# ──────────────────────────────────────────────────────────────────────────────
# 6. Upsert Top 100 progress
# ──────────────────────────────────────────────────────────────────────────────
def upsert_top100_progress(cur, user_id: str, problem_id: str, problem_title: str,
                           difficulty: str, status: str, best_verdict: str) -> None:
    cur.execute("""
        INSERT INTO top100_progress
            (user_id, problem_id, problem_title, difficulty, status, best_verdict, attempts, last_ts)
        VALUES (%s, %s, %s, %s, %s, %s, 1, NOW())
        ON CONFLICT (user_id, problem_id) DO UPDATE
            SET problem_title = EXCLUDED.problem_title,
                difficulty   = EXCLUDED.difficulty,
                status       = CASE WHEN EXCLUDED.status = 'solved' THEN 'solved'
                                    WHEN top100_progress.status = 'solved'
                                      OR top100_progress.best_verdict = 'examples_passed' THEN 'solved'
                                    ELSE EXCLUDED.status END,
                best_verdict = CASE WHEN EXCLUDED.best_verdict = 'accepted' THEN 'accepted'
                                    WHEN top100_progress.best_verdict = 'accepted' THEN 'accepted'
                                    WHEN EXCLUDED.best_verdict = 'examples_passed'
                                      OR top100_progress.best_verdict = 'examples_passed' THEN 'examples_passed'
                                    ELSE EXCLUDED.best_verdict END,
                attempts     = top100_progress.attempts + 1,
                last_ts      = NOW();
    """, (user_id, problem_id, problem_title, difficulty, status, best_verdict))

def get_top100_progress_for_user(user_id: str, roll_number: str = "") -> dict:
    conn = _conn()
    if not conn:
        raise AnalyticsUnavailableError("Top 100 progress database is unavailable.")
    failed = False
    try:
        from psycopg2.extras import RealDictCursor
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("""
            SELECT DISTINCT ON (problem_id) problem_id, problem_title, difficulty,
                   CASE WHEN best_verdict = 'examples_passed' THEN 'solved' ELSE status END AS status,
                   best_verdict,
                   CASE
                     WHEN best_verdict = 'accepted' THEN 'legacy_completion'
                     WHEN best_verdict = 'examples_passed' THEN 'practice_examples'
                     WHEN best_verdict IN ('self_reported', 'attempted') THEN 'self_reported'
                     ELSE 'practice_attempt'
                   END AS verification_scope,
                   attempts, last_ts
            FROM top100_progress
            WHERE user_id = %s OR (%s <> '' AND UPPER(TRIM(user_id)) = %s)
            ORDER BY problem_id, (top100_progress.status = 'solved' OR best_verdict = 'examples_passed') DESC NULLS LAST,
                     last_ts DESC NULLS LAST;
        """, (user_id, roll_number, roll_number))
        rows = cur.fetchall()
        cur.close()
        return {str(r["problem_id"]): dict(r) for r in rows}
    except Exception as e:
        failed = True
        logger.warning("[ANALYTICS get_top100_progress_for_user] %s", type(e).__name__)
        raise AnalyticsUnavailableError("Could not read Top 100 progress.") from e
    finally:
        _release(conn, close=failed)


# ──────────────────────────────────────────────────────────────────────────────
# 7. Get dashboard summary for a single user
# ──────────────────────────────────────────────────────────────────────────────
def get_dashboard_summary(user_id: str, *, include_submission_code: bool = False,
                          restrict_to_student_record: bool = False) -> dict:
    conn = _conn()
    if not conn:
        raise AnalyticsUnavailableError("Analytics database is unavailable.")
    failed = False
    try:
        from psycopg2.extras import RealDictCursor
        cur = conn.cursor(cursor_factory=RealDictCursor)

        clean_uid = str(user_id or "").strip()
        user_ids = {clean_uid}
        roll_num = clean_uid.upper()
        if not restrict_to_student_record:
            cur.execute("""
                SELECT id, roll_number FROM users
                WHERE id = %s OR UPPER(TRIM(roll_number)) = UPPER(TRIM(%s))
                   OR LOWER(TRIM(email)) = LOWER(TRIM(%s))
                LIMIT 1;
            """, (clean_uid, clean_uid, clean_uid))
            u_row = cur.fetchone()
            if u_row:
                if u_row.get("id"):
                    user_ids.add(str(u_row["id"]).strip())
                if u_row.get("roll_number"):
                    user_ids.add(str(u_row["roll_number"]).strip())
                    roll_num = str(u_row["roll_number"]).strip().upper()

        user_ids_list = list(user_ids)

        # Main aggregates from view
        cur.execute("""
            SELECT * FROM v_student_dashboard 
            WHERE (user_id = ANY(%s) OR UPPER(TRIM(roll_number)) = %s)
              AND (NOT %s OR UPPER(TRIM(user_id)) = %s)
            LIMIT 1;
        """, (user_ids_list, roll_num, restrict_to_student_record, roll_num))
        row = cur.fetchone()
        result = dict(row) if row else {
            "empty": True,
            "coding_solved": 0,
            "verified_coding_solved": 0,
            "practice_examples_passed_total": 0,
            "mcq_attempts": 0,
            "mcq_topics_attempted": 0,
            "mcq_accuracy_pct": 0.0,
        }

        # Per-topic MCQ accuracy
        cur.execute("""
            SELECT topic_slug,
                   ROUND(100.0 * COUNT(*) FILTER (WHERE is_correct) / COUNT(*), 1) AS accuracy_pct,
                   COUNT(*) AS questions_attempted,
                   COUNT(*) FILTER (WHERE is_correct) AS correct_count,
                   MAX(ts) AS last_attempted
            FROM mcq_attempts
            WHERE (user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s) AND is_correct IS NOT NULL
            GROUP BY topic_slug
            ORDER BY last_attempted DESC
            LIMIT 10;
        """, (user_ids_list, roll_num))
        result["mcq_by_topic"] = [dict(r) for r in cur.fetchall()]

        # Weak topics (accuracy < 60%)
        cur.execute("""
            SELECT topic_slug, accuracy_pct
            FROM v_mcq_topic_accuracy
            WHERE (user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s) AND questions_attempted >= 3
              AND accuracy_pct < 60
            ORDER BY accuracy_pct ASC
            LIMIT 5;
        """, (user_ids_list, roll_num))
        result["weak_topics"] = [dict(r) for r in cur.fetchall()]

        # Recent coding submissions with completion provenance
        cur.execute("""
            SELECT id, problem_id, problem_title, topic_slug, language, action, verdict, passed, total, ts, runtime_ms,
                   CASE
                     WHEN assessment_graded AND LOWER(verdict) = 'accepted' THEN 'verified_completion'
                     WHEN execution_attempt_id IS NOT NULL THEN 'practice_examples'
                     WHEN LOWER(verdict) IN ('accepted', 'examples_passed') THEN 'legacy_completion'
                     WHEN LOWER(verdict) = 'self_reported' THEN 'self_reported'
                     ELSE 'practice_attempt'
                   END AS completion_type,
                   CASE WHEN %s THEN code END AS code,
                   execution_attempt_id,
                   (SELECT attempt.executed_at FROM verified_execution_attempts AS attempt
                    WHERE attempt.attempt_id = coding_submissions.execution_attempt_id) AS executed_at
            FROM coding_submissions
            WHERE user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s
            ORDER BY ts DESC, id DESC
            LIMIT 10;
        """, (include_submission_code, user_ids_list, roll_num))
        result["recent_submissions"] = [dict(r) for r in cur.fetchall()]

        # Verified coding completion count (strictly server-graded full submissions)
        cur.execute("""
            SELECT COUNT(DISTINCT problem_id) FILTER (WHERE assessment_graded AND LOWER(verdict) = 'accepted') AS solved_count,
                   COUNT(DISTINCT problem_id) FILTER (
                       WHERE execution_attempt_id IS NOT NULL AND verdict = 'examples_passed'
                   ) AS practice_examples_passed_total
            FROM coding_submissions
            WHERE user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s;
        """, (user_ids_list, roll_num))
        cs_row = cur.fetchone()
        result["verified_coding_solved"] = cs_row["solved_count"] if cs_row and cs_row.get("solved_count") is not None else 0
        result["practice_examples_passed_total"] = cs_row["practice_examples_passed_total"] if cs_row else 0
        if not result.get("coding_solved"):
            result["coding_solved"] = result["verified_coding_solved"]

        # Recent MCQ attempts (questions and answers)
        cur.execute("""
            SELECT topic_slug, question_id, is_correct, ts,
                   to_jsonb(attempt)->>'selected_answer' AS selected_answer,
                   to_jsonb(attempt)->>'correct_answer' AS correct_answer,
                   to_jsonb(attempt)->>'question_text' AS question_text,
                   to_jsonb(attempt)->>'explanation' AS explanation
            FROM mcq_attempts AS attempt
            WHERE user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s
            ORDER BY ts DESC
            LIMIT 10;
        """, (user_ids_list, roll_num))
        result["recent_mcq_attempts"] = [dict(r) for r in cur.fetchall()]

        # Top 100 Codes breakdown: separate full verified submissions vs practice examples vs self-reported
        cur.execute("""
            WITH progress AS (
                SELECT problem_id, difficulty, status, best_verdict,
                       (LOWER(status) = 'solved' OR best_verdict IN ('examples_passed', 'accepted')) AS completed
                FROM top100_progress
                WHERE user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s
            )
            SELECT
                COUNT(DISTINCT problem_id) FILTER (WHERE completed) AS solved_total,
                0 AS verified_solved_total,
                COUNT(DISTINCT problem_id) FILTER (WHERE best_verdict = 'examples_passed') AS practice_examples_passed_total,
                COUNT(DISTINCT problem_id) FILTER (WHERE best_verdict IN ('self_reported', 'attempted')) AS self_reported_total,
                COUNT(DISTINCT problem_id) FILTER (WHERE status <> 'not_attempted') AS attempted_total,
                COUNT(DISTINCT problem_id) FILTER (WHERE difficulty ILIKE 'Easy' AND completed) AS easy_solved,
                COUNT(DISTINCT problem_id) FILTER (WHERE difficulty ILIKE 'Medium' AND completed) AS medium_solved,
                COUNT(DISTINCT problem_id) FILTER (WHERE difficulty ILIKE 'Hard' AND completed) AS hard_solved
            FROM progress;
        """, (user_ids_list, roll_num))
        trow = cur.fetchone()
        result["top100_summary"] = dict(trow) if trow else {
            "solved_total": 0,
            "verified_solved_total": 0,
            "practice_examples_passed_total": 0,
            "self_reported_total": 0,
            "attempted_total": 0,
            "easy_solved": 0,
            "medium_solved": 0,
            "hard_solved": 0,
        }
        result["top100_solved"] = result["top100_summary"]["solved_total"]

        # Recent topics visited
        cur.execute("""
            SELECT topic_slug, topic_name, tab, duration_seconds, started_at
            FROM topic_views
            WHERE user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s
            ORDER BY started_at DESC
            LIMIT 8;
        """, (user_ids_list, roll_num))
        result["recent_topics_visited"] = [dict(r) for r in cur.fetchall()]

        # Count calendar days with a topic view, including today in IST.
        cur.execute("""
            SELECT COUNT(DISTINCT (started_at AT TIME ZONE 'Asia/Kolkata')::date) AS streak_days
            FROM topic_views
            WHERE (user_id = ANY(%s) OR UPPER(TRIM(user_id)) = %s)
              AND started_at >= (((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 29)::timestamp AT TIME ZONE 'Asia/Kolkata')
              AND started_at <= NOW();
        """, (user_ids_list, roll_num))
        streak_row = cur.fetchone()
        result["streak_days"] = streak_row["streak_days"] if streak_row else 0

        # Placement score (from fixly_test_submissions)
        try:
            cur.execute("""
                SELECT id, session_id, student_name, roll_number, role, branch,
                       total_marks, max_marks, percentage, total_questions, attempted,
                       correct_count, wrong_count, unanswered_count, violations_count,
                       status, submitted_at, question_answers
                FROM fixly_test_submissions
                WHERE UPPER(TRIM(roll_number)) = %s
                   OR UPPER(TRIM(roll_number)) IN (SELECT UPPER(TRIM(roll_number)) FROM users WHERE id = ANY(%s))
                   OR session_id = ANY(%s)
                ORDER BY submitted_at DESC LIMIT 1;
            """, (roll_num, user_ids_list, user_ids_list))
            prow = cur.fetchone()
            if prow:
                p_dict = dict(prow)
                pct = float(p_dict.get("percentage") or 0.0)
                v_count = int(p_dict.get("violations_count") or 0)
                disqualified = p_dict.get("status") == "disqualified" or v_count >= 3
                
                if disqualified:
                    tier = "Disqualified / Review Required"
                    band = "Proctoring review required"
                    recruiters = []
                elif pct >= 80:
                    tier = "Tier 1: Super Dream (12+ LPA)"
                    band = "Product & AI High-Frequency Engineering"
                    recruiters = ["Google", "Microsoft", "Amazon", "Directi", "Goldman Sachs", "ServiceNow"]
                elif pct >= 65:
                    tier = "Tier 2: Dream (7 - 12 LPA)"
                    band = "Specialized Product & FinTech"
                    recruiters = ["TCS Digital", "Infosys DSE", "Cognizant GenC Next", "Accenture Advanced", "Oracle"]
                elif pct >= 45:
                    tier = "Tier 3: Service & Core (4.5 - 7 LPA)"
                    band = "Enterprise Application Engineering"
                    recruiters = ["TCS Ninja", "Infosys SE", "Wipro Elite", "Cognizant GenC", "Capgemini"]
                else:
                    tier = "Foundation Remedial Training (< 4.5 LPA)"
                    band = "Intensive Skill Bootcamps Required"
                    recruiters = ["Intensive Placement Bootcamp", "Core DSA Remedial", "Assessment Re-attempt"]

                p_dict["placement_tier"] = tier
                p_dict["readiness_band"] = band
                p_dict["target_recruiters"] = recruiters
                if disqualified:
                    p_dict["proctoring_clearance"] = "DISQUALIFIED"
                else:
                    p_dict["proctoring_clearance"] = "FLAGGED" if v_count else "PASSED"
                result["placement"] = p_dict
            else:
                result["placement"] = None
        except Exception as e:
            logger.debug("[ANALYTICS placement lookup] %s", e)
            result["placement"] = None
            result["placement"] = None

        # Generate personalized AI recommendations
        recs = []
        weak = result.get("weak_topics", [])
        if weak:
            top_weak = weak[0].get("topic_slug", "").replace("-", " ").title()
            recs.append(f"Strengthen {top_weak}: Your accuracy is under 60%. Review peer debates and interactive step panels.")
        
        top100 = result.get("top100_summary", {})
        solved_count = top100.get("solved_total", 0)
        if solved_count < 15:
            recs.append(f"Top 100 Codes: {solved_count}/100 completed. Target 5 more Easy problems to build algorithmic muscle memory.")
        elif top100.get("medium_solved", 0) < 10:
            recs.append("Interview Readiness: Solve 5 more Medium Top 100 codes to unlock the 7+ LPA technical assessment tier.")

        placement = result.get("placement")
        if placement:
            pct = float(placement.get("percentage") or 0)
            if pct < 50:
                recs.append("Diagnostic Assessment: Score below 50%. Focus on foundational DSA and Aptitude modules before your placement drive.")
            else:
                recs.append(f"Placement Clearance: Verified score of {pct:.1f}%. High readiness for product and service interviews.")
        else:
            recs.append("Take the Diagnostic Placement Assessment to benchmark your company readiness band and generate your proctored CDC report.")

        result["ai_recommendations"] = recs

        cur.close()
        return result
    except Exception as e:
        failed = True
        logger.warning("[ANALYTICS get_dashboard_summary] %s", type(e).__name__)
        raise AnalyticsUnavailableError("Could not load analytics summary.") from e
    finally:
        _release(conn, close=failed)
