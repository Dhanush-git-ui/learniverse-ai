"""Saved results: reading a finished submission and the local file backup of each submission."""
import logging
import os
import json
import csv
from config import settings

from modules.assessment import db as _db

logger = logging.getLogger("learniverse.assessment")



def _existing_submission_result(db, session_id: str):
    """Return a stored result so a retry after a lost response is idempotent."""
    db.execute(
        """
        SELECT total_marks, max_marks, percentage, question_answers, response_payload, status, violations_count
        FROM fixly_test_submissions
        WHERE session_id = %s
        ORDER BY submitted_at DESC
        LIMIT 1;
        """,
        (session_id,),
    )
    submission = db.fetchone()
    if not submission:
        return None

    if submission.get("response_payload"):
        return submission["response_payload"]

    question_answers = submission.get("question_answers") or []
    if isinstance(question_answers, str):
        try:
            question_answers = json.loads(question_answers)
        except (TypeError, ValueError):
            question_answers = []
    report = [
        {
            "id": item.get("question_id"),
            "category": item.get("category"),
            "topic": item.get("topic"),
            "difficulty": item.get("difficulty"),
            "question": item.get("question"),
            "options": item.get("options"),
            "correct_option": item.get("correct_option"),
            "explanation": item.get("explanation", ""),
            "user_answer": item.get("student_answer"),
            "is_correct": bool(item.get("is_correct")),
            "marks_awarded": float(item.get("marks_awarded") or 0),
            "coding_details": None,
            "question_type": item.get("question_type") or (
                "coding" if item.get("category") == "Coding" else
                "scenario" if item.get("category") == "Real-World Scenarios" else "mcq"
            ),
        }
        for item in question_answers
        if isinstance(item, dict)
    ]

    sections = {
        "Aptitude": "aptitude",
        "Verbal": "verbal",
        "Computer_Fundamentals": "comp_fundamentals",
        "Coding": "coding",
    }
    section_scores = {key: 0.0 for key in sections.values()}
    db.execute(
        "SELECT section_name, marks FROM section_results WHERE session_id::text = %s",
        (session_id,),
    )
    for section in db.fetchall() or []:
        score_key = sections.get(section.get("section_name"))
        if score_key:
            section_scores[score_key] = round(float(section.get("marks") or 0), 2)
    section_scores["total"] = round(float(submission.get("total_marks") or 0), 2)
    section_scores["percentage"] = round(float(submission.get("percentage") or 0), 2)
    return {
        "status": "success", "score": section_scores, "report": report,
        "assessment_status": submission.get("status") or "completed",
        "violation_count": submission.get("violations_count") or 0,
    }

def _save_submission_file_backup(record: dict):
    """Fail-proof disk backup for candidate submissions (explicit opt-in / admin recovery only)."""
    if not getattr(settings, "ENABLE_REQUEST_FILE_BACKUPS", False):
        return
    try:
        data_dir = os.path.join(os.path.dirname(__file__), "../../data")
        os.makedirs(data_dir, exist_ok=True)
        json_path = os.path.join(data_dir, "Fixly_Submissions_Live.json")
        
        submissions = []
        if os.path.exists(json_path):
            try:
                with open(json_path, "r", encoding="utf-8") as f:
                    submissions = json.load(f)
            except Exception:
                submissions = []
        
        clean_rec = _db._make_json_serializable(record)
        roll = str(clean_rec.get("roll_number", "")).strip().upper()
        existing_idx = next((i for i, s in enumerate(submissions) if str(s.get("roll_number", "")).strip().upper() == roll), None) if roll else None
        
        if existing_idx is not None:
            submissions[existing_idx] = clean_rec
        else:
            submissions.append(clean_rec)
            
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(submissions, f, indent=2, ensure_ascii=False)
            
        csv_path = os.path.join(data_dir, "Fixly_Submissions_Live.csv")
        fieldnames = ["id", "session_id", "student_name", "roll_number", "role", "branch", "total_marks", "max_marks", "percentage", "total_questions", "attempted", "correct_count", "wrong_count", "unanswered_count", "violations_count", "status", "submitted_at"]
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
            writer.writeheader()
            for s in submissions:
                writer.writerow(s)

        # Trigger automatic Excel & candidate TXT report generation
        try:
            import sys
            backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
            if backend_dir not in sys.path:
                sys.path.insert(0, backend_dir)
            from modules.assessment import export_results
            export_results.export_to_excel()
        except Exception as _ex:
            print(f"[EXCEL AUTO-EXPORT WARNING] {_ex}")
    except Exception as e:
        print(f"[FILE BACKUP WARNING] {e}")
