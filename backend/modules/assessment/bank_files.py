"""Where the answer-bearing question banks live.

The banks hold answer keys and hidden test cases, so they are not in git. They are
read from the folder named by the QUESTION_BANK_DIR environment variable. Each
bank keeps its usual file name inside that folder, for example
``$QUESTION_BANK_DIR/questions.json``. See docs/deployment/QUESTION_BANKS.md.
"""
from __future__ import annotations

import logging
import os
from collections import Counter
from collections.abc import Iterable
from pathlib import Path

ENV_VAR = "QUESTION_BANK_DIR"

# Files the running core needs on every exam day: the coding suite (two coding
# questions in every standard attempt) and the role templates for company tests.
# questions.json and placement_coding_questions.json are read only when the database
# has no questions (local development), and the admin bundles only by the import scripts.
RUNTIME_FILES = (
    "assessment_question_templates.json",
    "assessment_coding_suite.json",
)

logger = logging.getLogger("learniverse.assessment")
_warned: set[str] = set()


class QuestionBankMissing(RuntimeError):
    """The question bank folder or one of its files is not available."""


def bank_dir() -> Path:
    raw = os.environ.get(ENV_VAR, "").strip()
    if not raw:
        raise QuestionBankMissing(
            f"{ENV_VAR} is not set. Point it at the private folder that holds the question banks "
            "(see docs/deployment/QUESTION_BANKS.md)."
        )
    path = Path(raw).expanduser()
    if not path.is_dir():
        raise QuestionBankMissing(f"{ENV_VAR} does not name a folder: {path}")
    return path


def bank_file(name: str) -> Path:
    """Return the path of one bank file, or raise QuestionBankMissing with the reason."""
    path = bank_dir() / name
    if not path.is_file():
        raise QuestionBankMissing(f"Question bank file '{name}' is missing from {ENV_VAR} ({path.parent}).")
    return path


def optional_bank_file(name: str) -> Path | None:
    """Return the path of one bank file, or None after logging the reason once."""
    try:
        return bank_file(name)
    except QuestionBankMissing as exc:
        if name not in _warned:
            _warned.add(name)
            logger.error("%s", exc)
        return None


def repeated_names(names: Iterable[str]) -> str:
    """The names that occur more than once, as a comma-separated list, or "" when all are unique."""
    return ", ".join(name for name, count in Counter(names).items() if count > 1)


def missing_runtime_files() -> list[str]:
    """Names of runtime bank files that cannot be read; empty when all are present."""
    try:
        folder = bank_dir()
    except QuestionBankMissing:
        return list(RUNTIME_FILES)
    return [name for name in RUNTIME_FILES if not (folder / name).is_file()]
