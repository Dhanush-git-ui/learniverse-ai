"""Where the answer-bearing question banks live.

The banks hold answer keys and hidden test cases, so they are not in git. They are
read from the folder named by the QUESTION_BANK_DIR environment variable. Each
bank keeps its usual file name inside that folder, for example
``$QUESTION_BANK_DIR/questions.json``. See docs/deployment/QUESTION_BANKS.md.
"""
from __future__ import annotations

import base64
import gzip
import json
import logging
import os
import zlib
from collections import Counter
from collections.abc import Iterable
from pathlib import Path
from typing import Any

ENV_VAR = "QUESTION_BANK_DIR"

# Files the running core needs on every exam day: the coding suite (two coding
# questions in every standard attempt) and the role templates for company tests.
# questions.json and placement_coding_questions.json are read only when the database
# has no questions (local development), and the admin bundles only by the import scripts.
RUNTIME_FILES = (
    "assessment_question_templates.json",
    "assessment_coding_suite.json",
)

# A compressed bank file is JSON text of the form {"encoding": "gzip+base64", "data": "..."}.
COMPRESSED_ENCODING = "gzip+base64"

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


def read_json(path: str | Path) -> Any:
    """The JSON content of a bank file, plain or compressed. Raises OSError or ValueError."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not (isinstance(data, dict) and data.get("encoding") == COMPRESSED_ENCODING):
        return data
    try:
        text = gzip.decompress(base64.b64decode(data["data"], validate=True)).decode("utf-8")
    except (KeyError, TypeError, ValueError, EOFError, OSError, zlib.error) as exc:
        raise ValueError(f"the compressed content is damaged or incomplete ({type(exc).__name__})") from exc
    return json.loads(text)


def compressed(data: Any) -> str:
    """The text of a compressed bank file that read_json() turns back into data."""
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    packed = base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")
    return json.dumps({"encoding": COMPRESSED_ENCODING, "data": packed}) + "\n"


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
