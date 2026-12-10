"""Shared rules for turning questions.json rows into gradable questions (LV2-011).

The seeding script and the fallback loader both use these, so a question's category
and answer key are worked out the same way everywhere. A row whose answer cannot be
matched to exactly one of its options is rejected rather than given a guessed key.
"""
from __future__ import annotations

import re
from typing import Optional

CATEGORY_MAP = {
    "Quantitative Aptitude (Numerical Ability)": "Aptitude",
    "Logical Reasoning (Analytical Ability)": "Aptitude",
    "Abstract Reasoning (Non-Verbal Reasoning)": "Aptitude",
    "Data Interpretation and Analysis": "Aptitude",
    "Verbal Ability (English Comprehension)": "Verbal",
    "Technical Aptitude (Basic Programming and AIML Concepts)": "Computer_Fundamentals",
}
ASSESSMENT_CATEGORIES = {"Aptitude", "Verbal", "Computer_Fundamentals", "Coding"}

_LETTER_PREFIX = re.compile(r"^\(?([A-Da-d])[\)\.\:]\s*")


def map_category(raw: object) -> str:
    text = str(raw or "").strip()
    if text in ASSESSMENT_CATEGORIES:
        return text
    return CATEGORY_MAP.get(text, "Aptitude")


def resolve_correct_option(answer: object, options: list, explicit: object = None) -> Optional[str]:
    """Return the letter of the correct option, or None when it cannot be known."""
    opts = [str(o).strip() for o in options or []]
    if not opts:
        return None
    letter = str(explicit or "").strip().upper()
    if len(letter) == 1 and "A" <= letter < chr(ord("A") + len(opts)):
        return letter

    ans = str(answer or "").strip()
    if not ans:
        return None
    if len(ans) == 1 and ans.upper() in "ABCD" and ans not in opts:
        index = ord(ans.upper()) - ord("A")
        return ans.upper() if index < len(opts) else None

    def unique_match(value: str) -> Optional[str]:
        hits = [i for i, opt in enumerate(opts) if opt == value]
        if len(hits) != 1:
            hits = [i for i, opt in enumerate(opts) if opt.casefold() == value.casefold()]
        return chr(ord("A") + hits[0]) if len(hits) == 1 else None

    if found := unique_match(ans):
        return found
    prefixed = _LETTER_PREFIX.match(ans)
    if prefixed:
        stripped = ans[prefixed.end():].strip()
        if found := unique_match(stripped):
            return found
        index = ord(prefixed.group(1).upper()) - ord("A")
        if index < len(opts) and (not stripped or stripped.casefold().startswith(opts[index].casefold() + " ")):
            # "D) Always <passage text>": the letter and its option agree.
            return prefixed.group(1).upper()
    return None
