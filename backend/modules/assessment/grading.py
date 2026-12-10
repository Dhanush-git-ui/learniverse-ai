"""Scoring helpers: MCQ, coding and scenario marks, plagiarism and suspicion scores."""
import logging
import os
import re
from datetime import datetime, timezone
from typing import Dict, List, Any
from difflib import SequenceMatcher

from modules.assessment import rules as _rules

logger = logging.getLogger("learniverse.assessment")


def check_code_plagiarism(submission_code: str, existing_submissions: List[str]) -> Dict[str, Any]:
    """
    Computes code similarity ratio against other candidate submissions for the same problem.
    Similarity >= 70% is flagged for recruiter / proctor review.
    """
    if not submission_code or len(submission_code.strip()) < 30 or not existing_submissions:
        return {"score": 0.0, "flagged": False, "warning": ""}
    
    clean_sub = re.sub(r'#.*|//.*|/\*[\s\S]*?\*/|\s+', ' ', submission_code).strip()
    max_similarity = 0.0
    
    for other in existing_submissions:
        if not other or len(other.strip()) < 30:
            continue
        clean_other = re.sub(r'#.*|//.*|/\*[\s\S]*?\*/|\s+', ' ', other).strip()
        ratio = SequenceMatcher(None, clean_sub, clean_other).ratio() * 100.0
        if ratio > max_similarity:
            max_similarity = ratio
            
    max_similarity = round(max_similarity, 1)
    flagged = max_similarity >= 70.0
    warning = f"Code similarity: {max_similarity}% (possible plagiarism detected)" if flagged else ""
    return {
        "score": max_similarity,
        "flagged": flagged,
        "warning": warning
    }


def _score_coding_submission(submission, grade=None, marks=0, all_or_nothing=False):
    code = grade["code"] if grade else submission.get("code", "")
    attempted = bool(isinstance(code, str) and code.strip())
    passed = grade["passed_cases"] if grade else 0
    total = grade["total_cases"] if grade else 0
    solved = total > 0 and passed == total
    if all_or_nothing:
        awarded = float(marks) if solved else 0.0
    elif total >= 3 and passed <= 1:
        # Every hidden case has a different answer, so printing a guessed constant can
        # match one of them. One match alone is not evidence of a solution (LV2-022).
        awarded = 0.0
    else:
        awarded = round(float(marks) * passed / total, 2) if total else 0.0
    return attempted, passed, total, solved, awarded


def _score_scenario_submission(answer: Any, question: dict):
    """Score only against explicit machine-checkable rubric signals.

    Legacy prose-only rubrics are left unscored for reviewer grading; answer
    length alone never earns marks.
    """
    text = str(answer or "").casefold()
    attempted = bool(text.strip())
    rubrics = question.get("rubrics") or question.get("rubric") or []
    if isinstance(rubrics, dict):
        rubrics = rubrics.get("criteria", [])
    if not isinstance(rubrics, list) or not rubrics:
        return attempted, 0.0, False, True

    max_marks = 0.0
    awarded = 0.0
    has_machine_rules = False
    has_unscored_criteria = False
    for criterion in rubrics:
        if not isinstance(criterion, dict):
            continue
        try:
            points = max(0.0, float(criterion.get("marks", 0)))
        except (TypeError, ValueError):
            continue
        signals = criterion.get("signals")
        if not isinstance(signals, list) or not signals:
            has_unscored_criteria = True
            continue
        has_machine_rules = True
        normalized_signals = [str(signal).strip().casefold() for signal in signals if str(signal).strip()]
        if normalized_signals:
            max_marks += points
            hits = sum(signal in text for signal in normalized_signals)
            awarded += points * hits / len(normalized_signals)
        else:
            has_unscored_criteria = True

    if not has_machine_rules or max_marks <= 0:
        return attempted, 0.0, False, True
    try:
        question_max = max(0.0, float(question.get("marks", max_marks)))
    except (TypeError, ValueError):
        question_max = max_marks
    awarded = min(awarded, max_marks, question_max)
    return attempted, round(awarded, 2), awarded > 0, has_unscored_criteria


def _calculate_suspicion_score(events: List[Dict], violation_count: int) -> float:
    """Compute a composite suspicion score (0-100) based on cheating event telemetry."""
    score = 0.0
    for e in _rules.counted_events(events):
        t = str(e.get("type", "")).lower()
        if "tab" in t:
            score += 15.0
        elif "blur" in t:
            score += 10.0
        elif "fullscreen" in t:
            score += 20.0
        elif "devtools" in t or "shortcut" in t:
            score += 30.0
        elif "copy" in t or "paste" in t:
            score += 15.0
        elif "screen" in t:
            score += 20.0
        else:
            score += 10.0
    score += violation_count * 10.0
    return min(100.0, round(score, 2))

def _active_coding_grade(grading):
    pending = grading.get("pending")
    if pending and _rules._as_utc(pending["expires_at"]) > datetime.now(timezone.utc):
        return pending
    return None


def _candidate_coding_receipts(grading):
    return {
        question_id: {"code": grade["code"], "language": grade["language"]}
        for question_id, grade in grading.get("grades", {}).items()
    }
