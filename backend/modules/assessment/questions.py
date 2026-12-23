"""Question bank cache, difficulty sampling and the candidate-safe question view."""
import logging
import os
import json
import random
import re
from typing import Dict, List, Optional
from modules.assessment import bank_files, coding_grader

from modules.assessment import db as _db

logger = logging.getLogger("learniverse.assessment")



# ------------------------------------------------------------
# IN-MEMORY QUESTION CACHE & DIFFICULTY SAMPLING ENGINE
# ------------------------------------------------------------
_IN_MEMORY_QUESTIONS = None

def _load_local_json_fallback_questions() -> List[Dict]:
    # Answer-bearing banks are read only from QUESTION_BANK_DIR (bank_files.py).
    path = bank_files.optional_bank_file("questions.json") or bank_files.optional_bank_file(
        "placement_assessment_mongodb_dataset.json"
    )
    if not path:
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        
        flat_qs = []
        if isinstance(data, list):
            # questions.json format
            from modules.assessment.question_keys import map_category, resolve_correct_option

            for item in data:
                target_cat = map_category(item.get("category_label") or item.get("category"))
                opts = [str(o).strip() for o in (item.get("options") or [])]
                c_opt = resolve_correct_option(item.get("answer"), opts, item.get("correct_option"))
                if c_opt is None:
                    logger.warning("Skipping question %s: its answer does not match one option", item.get("id"))
                    continue

                q_dict = {
                    "id": str(item.get("id")),
                    "category": target_cat,
                    "topic": item.get("topic") or "General",
                    "subtopic": item.get("topic"),
                    "difficulty": item.get("difficulty") or "Easy",
                    "question": item.get("question", ""),
                    "options": opts,
                    "correct_option": c_opt,
                    "answer": item.get("answer"),
                    "explanation": item.get("solution") or item.get("explanation", ""),
                    "marks": item.get("marks", 1),
                    "negative_marks": item.get("negative_marks", 0.0)
                }
                flat_qs.append(q_dict)
        elif isinstance(data, dict):
            # legacy MongoDB format
            cat_map = {
                "aptitude_questions": "Aptitude",
                "verbal_questions": "Verbal",
                "computer_fundamentals_questions": "Computer_Fundamentals",
                "coding_questions": "Coding"
            }
            for key, cat_name in cat_map.items():
                for item in data.get(key, []):
                    q_dict = {
                        "id": str(item.get("_id") or item.get("id")),
                        "category": cat_name,
                        "topic": item.get("topic", "General"),
                        "difficulty": item.get("difficulty", "Easy"),
                        "question": item.get("question", ""),
                        "options": item.get("options") or [],
                        "correct_option": item.get("correctOption") or item.get("correct_option"),
                        "answer": item.get("answer"),
                        "explanation": item.get("explanation", ""),
                        "marks": item.get("marks", 1),
                        "negative_marks": item.get("negativeMarks", 0.0)
                    }
                    flat_qs.append(q_dict)

        # Load Placement Coding Problems (TCS CodeVita, HackWithInfy, Placement Sets)
        placement_coding_path = bank_files.optional_bank_file("placement_coding_questions.json")
        if placement_coding_path:
            try:
                with open(placement_coding_path, "r", encoding="utf-8") as pcf:
                    pc_data = json.load(pcf)
                    for pc in pc_data:
                        flat_qs.append(pc)
            except Exception as e:
                print(f"[OFFLINE FALLBACK] Error loading placement coding questions: {e}")

        # Load Coding problems from data/topics
        topics_dir = os.path.join(os.path.dirname(__file__), "../../data/topics")
        if os.path.exists(topics_dir):
            for fname in os.listdir(topics_dir):
                if fname.endswith(".json"):
                    try:
                        with open(os.path.join(topics_dir, fname), "r", encoding="utf-8") as tf:
                            tdata = json.load(tf)
                            for cp in tdata.get("coding_problems", []):
                                flat_qs.append({
                                    "id": str(cp.get("id")),
                                    "category": "Coding",
                                    "topic": cp.get("title") or tdata.get("topic", "Coding"),
                                    "difficulty": cp.get("difficulty", "Easy"),
                                    "question": cp.get("statement") or cp.get("description", ""),
                                    "options": [],
                                    "correct_option": None,
                                    "examples": cp.get("examples", []),
                                    "answer": json.dumps({
                                        "optimal_code": cp.get("solution_optimal", {}).get("python", "") or cp.get("solution_optimal", {}).get("code", ""),
                                        "brute_code": cp.get("solution_regular", {}).get("python", "") or cp.get("solution_regular", {}).get("code", ""),
                                        "time_complexity": cp.get("solution_optimal", {}).get("time_complexity", "O(N)") or cp.get("solution_optimal", {}).get("time", "O(N)")
                                    }),
                                    "marks": 10,
                                    "negative_marks": 0.0
                                })
                    except Exception:
                        pass

        return flat_qs
    except Exception as e:
        print(f"[OFFLINE FALLBACK] Error loading dataset: {e}")
        return []

POOL_COLUMNS = ("id, question, options, correct_option, category, topic, subtopic, difficulty, "
                "marks, negative_marks, examples, answer, explanation, generator_version")


def _get_all_questions_cached(cur=None) -> List[Dict]:
    global _IN_MEMORY_QUESTIONS
    if _IN_MEMORY_QUESTIONS is None:
        if cur is not None:
            try:
                # The fallback below deliberately swallows a failed read; scope it
                # with a savepoint so the caller's PostgreSQL transaction is usable
                # for the attempt insert that follows.
                with _db._statement_savepoint(cur, "questions_cache"):
                    cur.execute(f"SELECT {POOL_COLUMNS} FROM questions")
                    rows = cur.fetchall()
                if rows:
                    _IN_MEMORY_QUESTIONS = [_db._make_json_serializable(dict(r)) for r in rows]
            except Exception as e:
                print(f"[OFFLINE FALLBACK] DB query for questions: {e}")
        
        if not _IN_MEMORY_QUESTIONS:
            _IN_MEMORY_QUESTIONS = _load_local_json_fallback_questions()
    return _IN_MEMORY_QUESTIONS


def approved_question_pool(cur) -> List[Dict]:
    """Questions an administrator has approved, read fresh so reviews apply at once.

    A bank with no rows at all (local development, tests) falls back to the shared
    pool. A bank with rows but none approved returns nothing: unreviewed questions
    must never reach a student.
    """
    cur.execute(f"SELECT {POOL_COLUMNS}, question_type FROM questions WHERE review_status='Approved'")
    rows = [_db._make_json_serializable(dict(row)) for row in cur.fetchall()]
    if rows:
        return rows
    cur.execute("SELECT 1 FROM questions LIMIT 1")
    return [] if cur.fetchone() else _get_all_questions_cached(cur)


def reload_questions_cache(cur=None):
    global _IN_MEMORY_QUESTIONS
    _IN_MEMORY_QUESTIONS = None
    return _get_all_questions_cached(cur)


def _sample_questions_by_difficulty(questions_pool: List[Dict], category: str, count: int, easy_ratio: float = 0.65, exclude_ids: Optional[set] = None) -> List[Dict]:
    if exclude_ids is None:
        exclude_ids = set()

    cat_targets = {category, category.replace("_", " "), category.replace(" ", "_")}
    cat_qs = [q for q in questions_pool if q.get("category") in cat_targets and q.get("id") not in exclude_ids]
    if not cat_qs:
        return []
    
    easy_qs = [q for q in cat_qs if str(q.get("difficulty", "")).lower() in ("easy", "beginner")]
    easy_ids = {q.get("id") for q in easy_qs}
    hard_qs = [q for q in cat_qs if q.get("id") not in easy_ids]
    
    target_easy = round(count * easy_ratio)
    target_hard = count - target_easy
    
    selected_easy = []
    if easy_qs:
        sample_size = min(len(easy_qs), target_easy)
        selected_easy = random.sample(easy_qs, sample_size)
            
    selected_hard = []
    if hard_qs:
        sample_size = min(len(hard_qs), target_hard)
        selected_hard = random.sample(hard_qs, sample_size)
            
    result = selected_easy + selected_hard
    selected_ids = {q.get("id") for q in result}

    if len(result) < count:
        remaining_needed = count - len(result)
        available = [q for q in cat_qs if q.get("id") not in selected_ids]
        if available:
            sample_size = min(len(available), remaining_needed)
            result.extend(random.sample(available, sample_size))
            
    for q in result:
        exclude_ids.add(q.get("id"))

    random.shuffle(result)
    return result[:count]


# Options whose meaning depends on the other options ("All of the above") must stay last.
POSITION_DEPENDENT_OPTION_PATTERNS = [
    r"\bnone\s+of\s+(these|the\s+above)\b",
    r"\ball\s+of\s+(these|the\s+above)\b",
    r"\bboth\s+[a-d]\s+and\s+[a-d]\b",
    r"\bdata\s+inadequate\b",
    r"\bcannot\s+be\s+determined\b",
    r"\bcan't\s+say\b",
    r"\binsufficient\s+data\b",
]


def _is_position_dependent_option(opt_str: str) -> bool:
    s = opt_str.strip().lower()
    return any(re.search(pat, s) for pat in POSITION_DEPENDENT_OPTION_PATTERNS)


def _prepare_candidate_question(q_raw: Dict) -> Optional[Dict]:
    """Shuffle a question's own options and remap its answer key.

    The question bank is the only source of options: nothing is invented here, and
    the correct answer is never rewritten. A question whose key does not point at
    one of at least two real options is returned as None so it is never shown.
    """
    q = _db._make_json_serializable(dict(q_raw))
    if str(q.get("category", "")).lower() == "coding" or q.get("type") == "coding":
        return q

    stem = str(q.get("question", "")).strip()
    if stem:
        q["question"] = re.sub(r"\s*Placement variant\s+[A-Z\-_]+-\d+\.?", "", stem, flags=re.IGNORECASE).strip()

    raw_options = q.get("options")
    if not isinstance(raw_options, list):
        return None
    options = [str(o).strip() for o in raw_options if o is not None and str(o).strip()]
    letter = str(q.get("correct_option", "")).strip().upper()
    correct_idx = ord(letter) - ord("A") if len(letter) == 1 and "A" <= letter <= "Z" else -1
    if len(options) < 2 or len(options) != len(raw_options) or not 0 <= correct_idx < len(options):
        logger.warning("Skipping question %s: answer key does not match its options", q.get("id"))
        return None
    if len(set(o.casefold() for o in options)) != len(options):
        logger.warning("Skipping question %s: duplicate options", q.get("id"))
        return None

    indexed = list(enumerate(options))
    movable = [item for item in indexed if not _is_position_dependent_option(item[1])]
    fixed = [item for item in indexed if _is_position_dependent_option(item[1])]
    random.shuffle(movable)
    ordered = movable + fixed
    q["options"] = [text for _, text in ordered]
    q["correct_option"] = chr(ord("A") + [i for i, _ in ordered].index(correct_idx))
    return q


def _sanitize_questions_for_candidate(questions: List[Dict]) -> List[Dict]:
    """Expose only fields used in the assessment runner."""
    visible_fields = {
        "id", "category", "topic", "difficulty", "question", "options", "marks",
        "tags", "company_tags", "companyTags", "case_image",
        "diagram_url", "image_url", "question_type", "section_name", "penalty", "all_or_nothing",
    }
    sanitized = []
    for q in questions:
        public = {key: value for key, value in q.items() if key in visible_fields}
        if public.get("category") == "Coding" or public.get("question_type") == "coding":
            public["server_graded"] = bool(coding_grader.coding_cases(q))
        if isinstance(q.get("examples"), list):
            public["examples"] = [
                {key: example[key] for key in ("input", "output", "expected", "explanation") if key in example}
                for example in q["examples"] if isinstance(example, dict)
            ]
        sanitized.append(_db._make_json_serializable(public))
    return sanitized
