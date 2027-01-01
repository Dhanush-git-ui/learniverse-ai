"""Fixed marking guide for AI interviews.

The model marks each answer against the guide below. Everything else is worked out
here, so two students with the same marks always get the same score: question scores,
the overall score, the skill bars and the verdict. A quote is kept only when it really
appears in the student's answer.
"""
from __future__ import annotations

import re
from typing import Any

# category -> [(key, name shown to the student, most marks, what the marks mean)]. Each adds up to 10.
GUIDE: dict[str, list[tuple[str, str, int, str]]] = {
    "technical": [
        ("correctness", "Correctness", 5, "5 fully correct; 4 one small slip; 3 main idea right with gaps; "
                                          "1-2 partly right; 0 wrong or no answer"),
        ("depth", "Depth", 3, "3 explains why, with an example or trade-off; 2 some reasoning; "
                              "1 definition only; 0 none"),
        ("clarity", "Clear explanation", 2, "2 easy to follow; 1 understandable with effort; 0 not understandable"),
    ],
    "coding": [
        ("correctness", "Correctness", 5, "5 solves the task for all inputs; 4 fails one edge case; 3 right approach "
                                          "with a bug; 1-2 partial attempt; 0 wrong or no code"),
        ("efficiency", "Efficiency and edge cases", 3, "3 good complexity and edge cases handled or discussed; "
                                                       "2 one of these; 1 brute force only; 0 none"),
        ("code_quality", "Code quality", 2, "2 readable and well organised; 1 works but untidy; 0 hard to read"),
    ],
    "behavioural": [
        ("relevance", "Relevance", 3, "3 answers the question directly; 2 mostly; 1 loosely related; 0 off topic"),
        ("structure", "Structure (STAR)", 4, "one mark each for situation, task, action and result; for questions "
                                             "that need no story, 4 means a clear point, reason, example and close"),
        ("clarity", "Clear explanation", 3, "3 specific and easy to follow; 2 mostly clear; 1 vague; 0 no answer"),
    ],
}
ID = re.compile(r"\d+")


def guide_text() -> str:
    lines = []
    for category, criteria in GUIDE.items():
        lines.append(f"{category}:")
        lines += [f'  "{key}" 0-{most}: {meaning}' for key, _name, most, meaning in criteria]
    return "\n".join(lines)


def question_groups(transcript: list[dict]) -> list[dict]:
    """Each main question with its follow-ups and everything the student said to them."""
    groups: list[dict] = []
    for turn in transcript:
        if turn.get("role") == "interviewer":
            if turn.get("kind") == "closing":
                continue
            text = str(turn.get("say") or turn.get("text") or "")
            if not groups or turn.get("kind") != "followup":
                problem = str(turn.get("coding_problem") or "")
                groups.append({"id": f"Q{len(groups) + 1}", "question": text, "topic": str(turn.get("topic") or ""),
                               "bank_id": str(turn.get("bank_id") or ""),
                               "coding": bool(problem or turn.get("ask_for_code")), "answers": []})
        elif groups:
            answer = "\n".join(str(turn.get(key) or "") for key in ("text", "code")).strip()
            if answer:
                groups[-1]["answers"].append(answer)
    return groups


def _words(text: str) -> str:
    return " ".join(re.findall(r"\w+", text.casefold()))


def real_quote(quote: Any, answers: list[str]) -> str:
    """The quote, only when the student really said it."""
    quote = quote.strip().strip("\"'“”") if isinstance(quote, str) else ""
    wanted = _words(quote)
    if not wanted:
        return ""
    return quote[:300] if any(f" {wanted} " in f" {_words(answer)} " for answer in answers) else ""


def _mark(value: Any, most: int) -> int:
    if isinstance(value, bool):
        raise ValueError("a mark is not a number")
    try:
        return max(0, min(most, int(round(float(value)))))
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("a mark is not a number") from exc


def _marked(group: dict, item: dict) -> dict:
    category = "coding" if group["coding"] else item.get("category")
    if category not in GUIDE or (category == "coding" and not group["coding"]):
        category = "technical"
    given = item.get("marks") if isinstance(item.get("marks"), dict) else {}
    marks = [{"name": name, "score": _mark(given.get(key), most), "out_of": most}
             for key, name, most, _meaning in GUIDE[category]]
    return {
        "question": item.get("question") or group["question"], "topic": group["topic"], "bank_id": group["bank_id"], "category": category,
        "marks": marks, "score": sum(mark["score"] for mark in marks),
        "quote": real_quote(item.get("quote"), group["answers"]),
        "answer_summary": item.get("answer_summary"), "feedback": item.get("feedback"),
        "model_answer": item.get("model_answer"),
    }


def _unanswered(group: dict) -> dict:
    return {"question": group["question"], "topic": group["topic"], "bank_id": group["bank_id"], "category": "", "marks": [], "score": 0,
            "quote": "", "answer_summary": "Not answered.", "feedback": "", "model_answer": ""}


def scored_report(data: dict, transcript: list[dict], *, planned: int = 0, scheduled: bool = False) -> dict:
    """The model's marks turned into a report. Raises ValueError when an answered question was not marked.

    Practice covers only the questions the student answered. In a scheduled round every student is
    ranked, so questions left unanswered, or never reached because the student stopped, count as 0.
    """
    items: dict[str, dict] = {}
    for item in data.get("questions") if isinstance(data.get("questions"), list) else []:
        found = ID.search(str(item.get("id") or "")) if isinstance(item, dict) else None
        if found:
            items.setdefault(f"Q{int(found.group())}", item)

    questions = []
    groups = question_groups(transcript)
    for group in groups:
        if group["answers"]:
            if group["id"] not in items:
                raise ValueError(f"{group['id']} was not marked")
            questions.append(_marked(group, items[group["id"]]))
        elif scheduled:
            questions.append(_unanswered(group))

    finished = any(turn.get("role") == "interviewer" and turn.get("kind") == "closing" for turn in transcript)
    counted = max(len(questions), planned) if scheduled and not finished else len(questions)
    overall = round(sum(q["score"] for q in questions) * 10 / counted) if counted else 0

    totals: dict[str, list[int]] = {}
    for question in questions:
        for mark in question["marks"]:
            total = totals.setdefault(mark["name"], [0, 0])
            total[0] += mark["score"]
            total[1] += mark["out_of"]
    comments = data.get("skill_comments") if isinstance(data.get("skill_comments"), dict) else {}
    return {
        "overall_score": overall,
        "scoring_note": (f"Planned questions that were not reached count as 0: {counted - len(questions)}."
                         if counted > len(questions) else ""),
        "summary": data.get("summary"),
        "dimensions": [{"name": name, "score": round(got * 10 / out_of), "comment": comments.get(name)}
                       for name, (got, out_of) in totals.items()],
        "strengths": data.get("strengths"), "improvements": data.get("improvements"),
        "questions": questions, "next_steps": data.get("next_steps"),
    }
