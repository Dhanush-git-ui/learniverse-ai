"""The private question bank folder for the bank scripts in this directory.

Question banks hold answer keys, so they are not in git. Every script that reads or
writes a bank uses the folder named by QUESTION_BANK_DIR. The backend reads the same
folder (backend/modules/assessment/bank_files.py). See docs/deployment/QUESTION_BANKS.md.
"""
from __future__ import annotations

import os
from pathlib import Path

ENV_VAR = "QUESTION_BANK_DIR"


def bank_dir() -> Path:
    raw = os.environ.get(ENV_VAR, "").strip()
    if not raw:
        raise SystemExit(
            f"{ENV_VAR} is not set. Point it at the private folder that holds the question banks "
            "(see docs/deployment/QUESTION_BANKS.md)."
        )
    path = Path(raw).expanduser()
    if not path.is_dir():
        raise SystemExit(f"{ENV_VAR} does not name a folder: {path}")
    return path


def bank_path(name: str) -> Path:
    """Path of a bank file inside the folder. The file may not exist yet (script outputs)."""
    return bank_dir() / name


def existing_bank_file(name: str) -> Path:
    path = bank_path(name)
    if not path.is_file():
        raise SystemExit(f"Question bank file '{name}' is missing from {ENV_VAR} ({path.parent}).")
    return path
