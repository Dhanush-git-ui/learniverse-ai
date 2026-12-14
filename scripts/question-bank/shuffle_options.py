"""Shuffle MCQ options so answer keys are spread evenly over A-D.

Targets pending questions that passed the answer check (review_queue/checks.json) in the
template families whose key is always A. Options and option_explanations are permuted
together and correct_option is moved with the correct text, so the answer never changes.
Key positions are balanced (each letter gets about a quarter), and the order is seeded,
so a re-run produces the same result.

Usage (from learniverse-redesign/backend):
    python ../scripts/question-bank/shuffle_options.py            # dry run
    python ../scripts/question-bank/shuffle_options.py --commit   # write + backup file
    python ../scripts/question-bank/shuffle_options.py --revert review_queue/triage/shuffle_backup.json --commit
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BACKEND / ".env")

import psycopg2  # noqa: E402
import psycopg2.extras  # noqa: E402

LETTERS = "ABCD"
FAMILIES = ("quantitative", "abstract", "computer", "logical", "company", "data")
CHECKS = ROOT / "review_queue" / "checks.json"
BACKUP = ROOT / "review_queue" / "triage" / "shuffle_backup.json"
UPDATE = "UPDATE questions SET options=%s, option_explanations=%s, correct_option=%s WHERE id=%s"


def _json(value, default):
    if value in (None, ""):
        return default
    return value if isinstance(value, (list, dict)) else json.loads(value)


def plan(rows: list[dict]) -> list[dict]:
    """Return one change per row: new options, explanations and key."""
    rows = sorted(rows, key=lambda r: r["id"])
    targets = [LETTERS[i % 4] for i in range(len(rows))]
    random.Random(2026).shuffle(targets)
    changes = []
    for row, target in zip(rows, targets):
        opts = _json(row["options"], [])
        expl = _json(row["option_explanations"], [])
        old = LETTERS.index(row["correct_option"])
        others = [i for i in range(len(opts)) if i != old]
        random.Random(row["id"]).shuffle(others)
        order = others[:]
        order.insert(LETTERS.index(target), old)  # order[new_pos] = old_pos
        new_opts = [opts[i] for i in order]
        new_expl = [expl[i] for i in order] if len(expl) == len(opts) else expl
        assert new_opts[LETTERS.index(target)] == opts[old]
        changes.append({"id": row["id"], "old_options": opts, "old_explanations": expl, "old_key": row["correct_option"],
                        "options": new_opts, "explanations": new_expl, "key": target})
    return changes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--commit", action="store_true")
    parser.add_argument("--revert", help="backup file written by an earlier --commit")
    args = parser.parse_args()

    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        if args.revert:
            changes = json.loads(Path(args.revert).read_text(encoding="utf-8"))
            psycopg2.extras.execute_batch(cur, UPDATE, [
                (json.dumps(c["old_options"]), json.dumps(c["old_explanations"]), c["old_key"], c["id"]) for c in changes])
            print(f"Reverting {len(changes)} questions.")
        else:
            checks = json.loads(CHECKS.read_text(encoding="utf-8"))
            cur.execute("SELECT id, options, option_explanations, correct_option, answer FROM questions "
                        "WHERE review_status='Pending Review' AND question_type='mcq' AND correct_option='A'")
            rows = [r for r in cur.fetchall()
                    if checks.get(r["id"], {}).get("verdict") == "pass" and r["id"].split("-")[0] in FAMILIES]
            changes = plan(rows)
            psycopg2.extras.execute_batch(cur, UPDATE, [
                (json.dumps(c["options"]), json.dumps(c["explanations"]), c["key"], c["id"]) for c in changes])
            print(f"{len(changes)} questions; new key spread: {dict(sorted(collections.Counter(c['key'] for c in changes).items()))}")
        if args.commit:
            if not args.revert:
                if BACKUP.exists():
                    sys.exit(f"{BACKUP} exists; refusing to overwrite an earlier backup.")
                BACKUP.parent.mkdir(parents=True, exist_ok=True)
                BACKUP.write_text(json.dumps(changes, indent=1, ensure_ascii=False), encoding="utf-8")
                print(f"Backup written to {BACKUP}")
            conn.commit()
            print("Committed.")
        else:
            conn.rollback()
            print("Dry run: nothing saved. Re-run with --commit.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
