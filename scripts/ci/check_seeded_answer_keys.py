"""Read-only check for answer keys written by the old seeding script (LV2-011).

The old seed_questions.py stored "A" as the key for every questions.json row. This
compares each stored key with the key derived from the answer text and lists the
rows that disagree. It never writes to the database.

    python scripts/ci/check_seeded_answer_keys.py              # uses DATABASE_URL
    python scripts/ci/check_seeded_answer_keys.py --sqlite PATH

Exit status: 0 when every key agrees, 1 when any key is wrong or unknown.
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend" / "modules" / "assessment"))
from question_keys import resolve_correct_option  # noqa: E402


def _rows(args) -> list[tuple[str, str]]:
    if args.sqlite:
        with sqlite3.connect(f"file:{args.sqlite}?mode=ro", uri=True) as conn:
            return [(str(i), str(k or "")) for i, k in conn.execute("SELECT id, correct_option FROM questions")]
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        sys.exit("Set DATABASE_URL or pass --sqlite PATH.")
    import psycopg2

    conn = psycopg2.connect(url)
    try:
        conn.set_session(readonly=True)
        with conn.cursor() as cur:
            cur.execute("SELECT id, correct_option FROM questions")
            return [(str(i), str(k or "")) for i, k in cur.fetchall()]
    finally:
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sqlite", help="Path to a SQLite question bank instead of DATABASE_URL")
    parser.add_argument("--json", help="Source questions.json (default: $QUESTION_BANK_DIR/questions.json)")
    args = parser.parse_args()
    if not args.json:
        sys.path.insert(0, str(ROOT / "scripts" / "question-bank"))
        from question_bank_dir import existing_bank_file

        args.json = str(existing_bank_file("questions.json"))

    source = {str(r["id"]): r for r in json.loads(Path(args.json).read_text(encoding="utf-8"))}
    wrong, unknown, checked = [], [], 0
    for qid, stored in _rows(args):
        row = source.get(qid)
        if row is None:
            continue
        checked += 1
        expected = resolve_correct_option(row.get("answer"), row.get("options"), row.get("correct_option"))
        if expected is None:
            unknown.append(qid)
        elif stored.strip().upper() != expected:
            wrong.append((qid, stored, expected))

    print(f"Checked {checked} questions that came from {Path(args.json).name}.")
    print(f"Wrong keys: {len(wrong)}   Keys that cannot be worked out: {len(unknown)}")
    for qid, stored, expected in wrong[:50]:
        print(f"  {qid}: stored {stored or '-'} but the answer is option {expected}")
    if len(wrong) > 50:
        print(f"  ... and {len(wrong) - 50} more")
    return 1 if wrong or unknown else 0


if __name__ == "__main__":
    raise SystemExit(main())
