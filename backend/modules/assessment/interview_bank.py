"""Approved bank questions an AI interviewer can ask aloud.

Most of the bank is multiple choice, so only questions that also make sense without their
options are used. Questions in a scheduled test that has not ended yet are never used.
"""
import json
import random
import re
from contextlib import contextmanager
from datetime import datetime, timezone

from modules.assessment import db as _db

_CORE = ("Data Structures and Algorithms", "Programming and Coding", "DBMS and SQL", "Operating Systems",
         "Computer Networks", "Object-Oriented Programming")
# Words in the role -> bank categories, and whether the core computer science categories still apply.
_ROLES = (
    (r"\b(vlsi|verilog|semiconductor)\b", ("VLSI and Verilog",), False),
    (r"\b(embedded|iot|firmware)\b", ("Embedded Systems and IoT",), False),
    (r"\b(mechanical|cad|cae|design engineer)\b", ("Mechanical CAD and CAE",), False),
    (r"\b(data|analyst|analytics)\b", ("Data Analytics", "DBMS and SQL"), True),
    (r"\b(ai|ml|aiml|machine learning)\b", ("Artificial Intelligence and Machine Learning",), True),
    (r"\b(cloud|devops)\b", ("Cloud Computing and DevOps",), True),
    (r"\b(web|front.?end|full.?stack|react)\b", ("Web Development",), True),
)
_NEEDS_OPTIONS = re.compile(
    r"which of the|which statement|which one of|of these|the following|fill in|_{3,}|select the|choose the|\boptions?\b", re.I)
_LEVELS = {"easy": {"easy", "beginner"}, "medium": {"medium", "moderate"}, "hard": {"hard", "advanced"}}


def _categories(role: str) -> tuple:
    for pattern, extra, with_core in _ROLES:
        if re.search(pattern, role or "", re.I):
            return tuple(dict.fromkeys(extra + (_CORE if with_core else ())))
    return _CORE


def _stem(text) -> str:
    return " ".join(str(text or "").casefold().split())


def _speakable(text: str) -> bool:
    """A question that can be asked aloud and answered without seeing options."""
    text = text.strip()
    return (text.endswith("?") and 15 <= len(text) <= 260 and "\n" not in text and "`" not in text
            and not _NEEDS_OPTIONS.search(text) and len(re.findall(r"\d+", text)) <= 3)


def _in_open_tests(db) -> tuple[set, set]:
    """Ids and wording of every question in a scheduled test that has not ended."""
    db.execute("SELECT questions FROM trainer_test_schedules WHERE ends_at > %s", (datetime.now(timezone.utc),))
    ids, stems = set(), set()
    for row in db.fetchall() or []:
        raw = row["questions"]
        for question in json.loads(raw) if isinstance(raw, str) else (raw or []):
            if isinstance(question, dict):
                ids.add(str(question.get("id")))
                stems.add(_stem(question.get("question")))
    return ids, stems


def _text(row: dict) -> str:
    """The checked answer: the right option's text and its explanation."""
    options = row.get("options")
    if isinstance(options, str):
        try:
            options = json.loads(options)
        except ValueError:
            options = None
    letter = str(row.get("correct_option") or "").strip().upper()
    answer = ""
    if isinstance(options, list) and len(letter) == 1 and 0 <= ord(letter) - 65 < len(options):
        answer = str(options[ord(letter) - 65])
    return " ".join(part for part in (answer, str(row.get("explanation") or "")) if part).strip()[:800]


def interview_questions(count: int, *, company: str = "", role: str = "", difficulty: str = "medium",
                        coding: int = 0, prefer_topics=()) -> list[dict]:
    """Up to `count` spoken questions and `coding` coding tasks: [{kind, topic, question, answer}].

    Company questions come first, then topics the student should revisit, then the chosen
    difficulty. The picks are spread over the categories that suit the role.
    """
    categories = _categories(role)
    marks = ",".join(["%s"] * len(categories))
    with contextmanager(_db.get_db_cursor)() as db:
        blocked_ids, blocked_stems = _in_open_tests(db)
        # Everything but the long text, then the full rows of the short list only.
        db.execute(
            f"SELECT id, category, topic, difficulty, question_type FROM questions WHERE review_status='Approved' "
            f"AND category IN ({marks}) AND LENGTH(question) <= 2500", categories)
        rows = [dict(row) for row in db.fetchall() or [] if str(row["id"]) not in blocked_ids]
        company_ids = set()
        if company:
            db.execute("SELECT qr.question_id AS id FROM question_company_roles qr JOIN question_companies c "
                       "ON c.slug=qr.company_slug WHERE LOWER(c.name)=%s", (company.strip().lower(),))
            company_ids = {str(row["id"]) for row in db.fetchall() or []}

        wanted = {_stem(topic) for topic in prefer_topics}
        levels = _LEVELS.get(difficulty, _LEVELS["medium"])
        random.shuffle(rows)
        rows.sort(key=lambda row: (str(row["id"]) not in company_ids, _stem(row["topic"]) not in wanted,
                                   str(row["difficulty"] or "").lower() not in levels))
        picked = []
        for kind, number in (("question", count), ("coding_task", coding)):
            if number <= 0:
                continue
            by_category: dict[str, list] = {}
            for row in rows:
                is_coding = str(row["question_type"] or "mcq").lower() == "coding"
                if is_coding == (kind == "coding_task") and (is_coding or str(row["question_type"] or "mcq").lower() == "mcq"):
                    by_category.setdefault(row["category"], []).append(row)
            short = [row["id"] for group in by_category.values() for row in group[:150]]
            if not short:
                continue
            db.execute(f"SELECT id, topic, question, options, correct_option, explanation FROM questions "
                       f"WHERE id IN ({','.join(['%s'] * len(short))})", tuple(short))
            full = {row["id"]: dict(row) for row in db.fetchall() or []}
            queues = []
            for group in by_category.values():
                queue = [full[row["id"]] for row in group[:150] if row["id"] in full]
                queues.append([row for row in queue if _stem(row["question"]) not in blocked_stems
                               and (kind == "coding_task" or _speakable(str(row["question"])))])
            random.shuffle(queues)
            # Categories holding a company or revisit question go first.
            first = {row["id"] for row in rows if str(row["id"]) in company_ids or _stem(row["topic"]) in wanted}
            queues.sort(key=lambda queue: not (queue and queue[0]["id"] in first))
            chosen = []
            while len(chosen) < number and any(queues):
                for queue in queues:
                    if queue and len(chosen) < number:
                        chosen.append(queue.pop(0))
            picked += [{"kind": kind, "topic": str(row["topic"] or "")[:60], "question": str(row["question"]).strip()[:2500],
                        "answer": "" if kind == "coding_task" else _text(row)} for row in chosen]
    return picked
