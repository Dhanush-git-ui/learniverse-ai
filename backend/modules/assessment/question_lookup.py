"""Read-only lookups of stored coding questions, for the practice module's code runs."""
import json

import db_pool


def get_coding_question_examples(problem_id: str) -> list:
    """Example test cases of a stored coding question, or [] when unavailable."""
    import psycopg2
    from psycopg2.extras import RealDictCursor
    db_conn = None
    try:
        db_conn = db_pool.get_db_conn()
        if db_conn:
            db_cur = db_conn.cursor(cursor_factory=RealDictCursor)
            db_cur.execute("SELECT examples FROM questions WHERE id = %s", (problem_id,))
            row = db_cur.fetchone()
            db_cur.close()
            if row and row["examples"]:
                return json.loads(row["examples"]) if isinstance(row["examples"], str) else row["examples"]
    except Exception as e:
        print("[ERROR] Database check in run_user_code:", e)
    finally:
        if db_conn:
            db_pool.release_db_conn(db_conn)
    return []


def get_coding_question_submit_info(problem_id: str) -> tuple[list, dict, dict]:
    """Test cases plus reference solutions of a stored coding question, or ([], {}, {})."""
    import psycopg2
    from psycopg2.extras import RealDictCursor
    db_conn = None
    try:
        db_conn = db_pool.get_db_conn()
        if db_conn:
            db_cur = db_conn.cursor(cursor_factory=RealDictCursor)
            db_cur.execute("SELECT examples, answer, explanation FROM questions WHERE id = %s", (problem_id,))
            row = db_cur.fetchone()
            db_cur.close()
            if row:
                tc = json.loads(row["examples"]) if isinstance(row["examples"], str) else (row["examples"] or [])
                try:
                    sols = json.loads(row["answer"]) if row["answer"] else {}
                except:
                    sols = {}
                rs = {
                    "approach": "Standard brute force approach.",
                    "code": sols.get("brute_code", ""),
                    "time": sols.get("time_complexity", "O(N)"),
                    "space": sols.get("space_complexity", "O(N)")
                }
                osol = {
                    "approach": row["explanation"] or "Optimal approach.",
                    "code": sols.get("optimal_code", ""),
                    "time": sols.get("time_complexity", "O(N)"),
                    "space": sols.get("space_complexity", "O(N)")
                }
                return tc, rs, osol
    except Exception as e:
        print("[ERROR] Database check in submit_user_code:", e)
    finally:
        if db_conn:
            db_pool.release_db_conn(db_conn)
    return [], {}, {}

