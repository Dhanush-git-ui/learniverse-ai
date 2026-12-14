"""Human sign-off for the targeted review queue built by build_review_queue.py.

    sheet  Write review_queue/signoff.csv (open in Excel) and review_queue/review_sheet.md.
           Every question has already had its answer independently re-derived; the
           sheet shows that check. Put "approve" or "reject" in the decision column.
    apply  Record the decisions through the app's own review rules
           (question_bank_admin.review_question): Answer Verified + Expert Reviewed +
           evidence, with a review event per question. Dry run unless --commit.

Usage (from learniverse-redesign/backend):
    python ../scripts/question-bank/review_signoff.py sheet
    python ../scripts/question-bank/review_signoff.py apply [--reviewer-email you@x] [--commit]
    Add --dir batch2 (before sheet/apply) to work on a batch folder under review_queue.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BACKEND / ".env")

CHECKS_DIR = ROOT / "review_queue"  # checks.json is shared by every batch
QUEUE_DIR = CHECKS_DIR  # set per batch with --dir
SHEET = QUEUE_DIR / "signoff.csv"
LETTERS = "ABCDEFGH"
FIELDS = ["decision", "id", "fills", "category", "topic", "difficulty", "question",
          "A", "B", "C", "D", "key", "answer_check"]


def _load(name: str):
    base = CHECKS_DIR if name == "checks.json" else QUEUE_DIR
    return json.loads((base / name).read_text(encoding="utf-8"))


def make_sheet(force: bool) -> None:
    if SHEET.exists() and not force:
        sys.exit(f"{SHEET} exists (it may hold your decisions). Re-run with --force to overwrite.")
    queue, checks = _load("queue.json"), _load("checks.json")
    items = [q for q in queue if checks.get(q["id"], {}).get("verdict") == "pass"]
    items.sort(key=lambda q: (q["fills"], q["category"], q["topic"]))

    with SHEET.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=FIELDS)
        writer.writeheader()
        for q in items:
            opts = list(q["options"]) + [""] * 4
            writer.writerow({
                "decision": "", "id": q["id"], "fills": q["fills"], "category": q["category"],
                "topic": q["topic"], "difficulty": q.get("difficulty") or "", "question": q["question"],
                "A": opts[0], "B": opts[1], "C": opts[2], "D": opts[3],
                "key": q["correct_option"], "answer_check": checks[q["id"]]["note"],
            })

    lines = ["# Review queue sign-off", "",
             f"{len(items)} pending questions. Each answer key was independently re-derived; the check is shown.",
             "Mark each row `approve` or `reject` in `signoff.csv`, then run `review_signoff.py apply`.", ""]
    for i, q in enumerate(items, 1):
        lines += [f"## {i}. {q['category']} / {q['topic']}  ({q['fills']})", "", q["question"], ""]
        for letter, opt in zip(LETTERS, q["options"]):
            mark = " **(key)**" if letter == str(q["correct_option"]).strip().upper() else ""
            lines.append(f"- {letter}) {opt}{mark}")
        lines += ["", f"Answer check: {checks[q['id']]['note']}", f"`{q['id']}`", ""]
    (QUEUE_DIR / "review_sheet.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {SHEET} and {QUEUE_DIR / 'review_sheet.md'} ({len(items)} questions).")


def apply(reviewer_email: str | None, commit: bool) -> None:
    import psycopg2
    import psycopg2.extras
    from fastapi import HTTPException

    from modules.assessment.db import PostgresCursorAdapter
    from modules.assessment.question_bank_admin import QuestionReviewRequest, review_question
    from modules.identity.auth import User

    checks = _load("checks.json")
    with SHEET.open(encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))
    decisions = {r["id"]: r["decision"].strip().casefold() for r in rows}
    bad = {i: d for i, d in decisions.items() if d not in {"approve", "reject", ""}}
    if bad:
        sys.exit(f"Unrecognised decisions (use approve/reject/blank): {bad}")

    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    # The app's adapter: review_question's idempotent schema check calls commit() on it,
    # before any review is written. Review updates are committed only with --commit.
    cur = PostgresCursorAdapter(conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor), conn)
    try:
        if reviewer_email:
            cur.execute("SELECT id, email FROM users WHERE role='admin' AND lower(email)=lower(%s)", (reviewer_email,))
        else:
            cur.execute("SELECT id, email FROM users WHERE role='admin'")
        admins = cur.fetchall()
        if len(admins) != 1:
            sys.exit("Pass --reviewer-email with the admin account that is signing off.")
        reviewer = User(id=str(admins[0]["id"]), email=admins[0]["email"], role="admin")

        done = {"approve": 0, "reject": 0, "skipped": 0}
        for qid, decision in decisions.items():
            if not decision:
                done["skipped"] += 1
                continue
            cur.execute("SELECT review_status FROM questions WHERE id=%s", (qid,))
            row = cur.fetchone()
            if not row or row["review_status"] != "Pending Review":
                print(f"skip {qid}: not pending ({row and row['review_status']})")
                done["skipped"] += 1
                continue
            if decision == "approve":
                if checks.get(qid, {}).get("verdict") != "pass":
                    sys.exit(f"{qid} has no passing answer check; refusing to approve.")
                payload = QuestionReviewRequest(
                    status="Approved",
                    note="Approved via targeted company-pattern review queue.",
                    structural_status="Structurally Validated",
                    answer_status="Answer Verified",
                    expert_review_status="Expert Reviewed",
                    evidence=f"Answer independently re-derived: {checks[qid]['note']} "
                             f"Signed off by {reviewer.email} from {SHEET.relative_to(ROOT).as_posix()}.",
                )
            else:
                payload = QuestionReviewRequest(
                    status="Rejected",
                    note="Rejected during targeted company-pattern review queue sign-off.",
                )
            try:
                review_question(qid, payload, reviewer, cur)
            except HTTPException as exc:
                sys.exit(f"{qid}: {exc.detail}")
            done[decision] += 1

        if commit:
            conn.commit()
            print(f"Committed: {done['approve']} approved, {done['reject']} rejected, {done['skipped']} skipped.")
        else:
            conn.rollback()
            print(f"Dry run (nothing saved): would approve {done['approve']}, reject {done['reject']}, "
                  f"skip {done['skipped']}. Re-run with --commit to save.")
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dir", default="", help="batch folder under review_queue (e.g. batch2); default: review_queue itself")
    sub = parser.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sheet")
    s.add_argument("--force", action="store_true")
    a = sub.add_parser("apply")
    a.add_argument("--reviewer-email")
    a.add_argument("--commit", action="store_true")
    args = parser.parse_args()
    global QUEUE_DIR, SHEET
    if args.dir:
        QUEUE_DIR = CHECKS_DIR / args.dir
        SHEET = QUEUE_DIR / "signoff.csv"
    if args.cmd == "sheet":
        make_sheet(args.force)
    else:
        apply(args.reviewer_email, args.commit)


if __name__ == "__main__":
    main()
