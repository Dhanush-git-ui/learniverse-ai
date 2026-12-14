"""Build a targeted review queue: the fewest pending questions that fill company-pattern gaps.

Read-only against the database. Simulates approval in memory, re-assembling every company
pattern until each section is full (or has no pending candidates left), then writes the
chosen questions to review_queue/queue.json for answer checking and human sign-off.

Usage (from learniverse-redesign/backend):
    python ../scripts/question-bank/build_review_queue.py [--buffer 0.3]
    python ../scripts/question-bank/build_review_queue.py --batch 150 --dir batch2
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BACKEND / ".env")

import psycopg2  # noqa: E402
import psycopg2.extras  # noqa: E402

from modules.assessment import company_patterns as cp  # noqa: E402

OUT_DIR = ROOT / "review_queue"
VALID_KEYS = {"A", "B", "C", "D"}


FILLER_OPTION_MARKERS = ("none of the above", "... and alternative", "insufficient data")
MISSING_DATA_MARKERS = ("data context:", "passage (questions")


def screen_defects(question: str, options: list) -> list[str]:
    """Cheap structural screens for defects seen in the generated pending pool."""
    problems = []
    opts = [str(o).strip().casefold() for o in options or []]
    if sum(any(m in o for m in FILLER_OPTION_MARKERS) for o in opts) >= 2:
        problems.append("filler options")
    text = (question or "").casefold() + " " + " ".join(opts)
    if any(m in text for m in MISSING_DATA_MARKERS):
        problems.append("missing or leaked data context")
    if len(set(opts)) < len(opts):
        problems.append("duplicate options")
    return problems


def _load_checks() -> dict[str, dict]:
    path = OUT_DIR / "checks.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _usable_pending(row: dict) -> bool:
    if row.get("review_status") != "Pending Review":
        return False
    if row.get("_defects") or row.get("_check") == "fail":
        return False
    return row["_publishable"]


def _diverse_pick(candidates: list[dict], count: int, company_slugs: set[str], prefer_topics: set[str]) -> list[dict]:
    """Prefer company-linked and preferred-topic rows, round-robin across topics for variety."""
    rng = random.Random(42)
    by_topic: dict[str, list[dict]] = defaultdict(list)
    for row in candidates:
        by_topic[str(row.get("topic") or "General")].append(row)

    def rank(row: dict) -> tuple:
        return (
            1 if row["_companies"] & company_slugs else 0,
            1 if str(row.get("topic") or "").strip().casefold() in prefer_topics else 0,
            rng.random(),
        )

    for rows in by_topic.values():
        rows.sort(key=rank, reverse=True)
    topics = sorted(by_topic, key=lambda t: rank(by_topic[t][0]), reverse=True)
    picked: list[dict] = []
    while len(picked) < count and any(by_topic[t] for t in topics):
        for topic in topics:
            if by_topic[topic] and len(picked) < count:
                picked.append(by_topic[topic].pop(0))
    return picked


def build_queue(rows: list[dict], buffer: float) -> tuple[list[dict], dict]:
    """Return (queued rows with 'fills' notes, before/after summary). Mutates statuses in `rows` copy."""
    original_loader = cp._load_pool_snapshot
    cp._load_pool_snapshot = lambda _db: (rows, {})
    queued: dict[str, dict] = {}
    try:
        before = {slug: cp.assemble_company_pattern(None, slug)["assembly_summary"] for slug in cp.PATTERNS_BY_SLUG}
        # Questions already answer-checked as passing stay in the queue and count first.
        for row in rows:
            if row.get("review_status") == "Pending Review" and row.get("_check") == "pass":
                row["review_status"] = "Approved"  # simulated only
                queued[str(row["id"])] = {"row": row, "fills": row.get("_check_fills") or "checked earlier"}
        for _ in range(6):
            progress = False
            for slug, pattern in cp.PATTERNS_BY_SLUG.items():
                summary = cp.assemble_company_pattern(None, slug)["assembly_summary"]
                for sec, info in zip(pattern.sections, summary):
                    shortage = info["shortage"]
                    if shortage <= 0:
                        continue
                    want = shortage + math.ceil(shortage * buffer)
                    specs = [(q.categories, set(t.casefold() for t in (q.prefer_topics or sec.prefer_topics)))
                             for q in sec.sub_quotas] or [(sec.categories, set(t.casefold() for t in sec.prefer_topics))]
                    if sec.sub_quotas:
                        specs.append((sec.categories, set(t.casefold() for t in sec.prefer_topics)))
                    for categories, prefer in specs:
                        if want <= 0:
                            break
                        cands = [r for r in cp._matching_candidates(rows, sec.question_type, categories)
                                 if _usable_pending(r) and str(r["id"]) not in queued]
                        for row in _diverse_pick(cands, want, set(pattern.company_slugs), prefer):
                            row["review_status"] = "Approved"  # simulated only
                            queued[str(row["id"])] = {"row": row, "fills": f"{pattern.company}: {sec.name}"}
                            want -= 1
                            progress = True
            if not progress:
                break
        after = {slug: cp.assemble_company_pattern(None, slug)["assembly_summary"] for slug in cp.PATTERNS_BY_SLUG}
    finally:
        cp._load_pool_snapshot = original_loader
    return list(queued.values()), {"before": before, "after": after}


def top_up(rows: list[dict], queued: list[dict], batch: int) -> list[dict]:
    """Batch mode: gap-fillers first, then the rest of the usable pending pool, round-robin
    across category/topic so each batch is varied. Capped at `batch` questions."""
    queued = queued[:batch]
    taken = {str(q["row"]["id"]) for q in queued}
    by_group: dict[tuple, list[dict]] = defaultdict(list)
    for row in sorted(rows, key=lambda r: str(r["id"])):
        if str(row["id"]) not in taken and _usable_pending(row):
            by_group[(str(row.get("category") or ""), str(row.get("topic") or ""))].append(row)
    groups = sorted(by_group)
    while len(queued) < batch and any(by_group[g] for g in groups):
        for g in groups:
            if by_group[g] and len(queued) < batch:
                queued.append({"row": by_group[g].pop(0), "fills": "general pool"})
    return queued


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--buffer", type=float, default=0.3, help="extra fraction queued per gap to absorb rejections")
    parser.add_argument("--batch", type=int, default=0,
                        help="queue up to N questions: gap-fillers first, then the rest of the pending pool")
    parser.add_argument("--dir", default="",
                        help="write this batch under review_queue/<dir> (e.g. batch2); checks.json stays shared")
    args = parser.parse_args()
    out_dir = OUT_DIR / args.dir if args.dir else OUT_DIR

    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        rows, _ = cp._load_pool_snapshot(cur)
        checks = _load_checks()
        cur.execute("SELECT id, question, options FROM questions WHERE review_status = 'Pending Review'")
        texts = {str(r["id"]): r for r in cur.fetchall()}
        screened = 0
        for row in rows:
            rid = str(row["id"])
            if rid in checks:
                row["_check"] = checks[rid]["verdict"]
                row["_check_fills"] = checks[rid].get("fills")
            if rid in texts:
                opts = texts[rid]["options"]
                opts = opts if isinstance(opts, list) else json.loads(opts or "[]")
                row["_defects"] = screen_defects(texts[rid]["question"], opts)
                screened += bool(row["_defects"])
        print(f"Screened out {screened} pending questions with structural defects; "
              f"{sum(c['verdict'] == 'fail' for c in checks.values())} failed answer checks excluded.")
        queued, summary = build_queue(rows, args.buffer)
        if args.batch:
            # Questions that already passed a check sit on an earlier batch's sheet: they still
            # count toward the gaps above, but are not queued again.
            queued = top_up(rows, [q for q in queued if q["row"].get("_check") != "pass"], args.batch)
            left = sum(_usable_pending(r) for r in rows) - sum(q["row"].get("review_status") == "Pending Review" for q in queued)
            print(f"Batch mode: {len(queued)} queued; about {max(left, 0)} usable pending left for later batches.")
        ids = [str(q["row"]["id"]) for q in queued]
        details: dict[str, dict] = {}
        if ids:
            cur.execute(
                "SELECT id, category, topic, subtopic, difficulty, question_type, question, options, "
                "correct_option, answer, explanation, source FROM questions WHERE id = ANY(%s)",
                (ids,),
            )
            details = {str(r["id"]): dict(r) for r in cur.fetchall()}
    finally:
        conn.rollback()
        conn.close()

    items = []
    for q in queued:
        d = details[str(q["row"]["id"])]
        opts = d["options"] if isinstance(d["options"], list) else json.loads(d["options"] or "[]")
        items.append({**d, "options": opts, "fills": q["fills"], "pool": sorted(q["row"]["_categories"]),
                      "check": q["row"].get("_check", "unchecked")})

    out_dir.mkdir(parents=True, exist_ok=True)
    # Keep the previous round's queue and sign-off sheet; checks.json carries over.
    old = [out_dir / n for n in ("queue.json", "signoff.csv", "review_sheet.md") if (out_dir / n).exists()]
    if old:
        from datetime import datetime
        archive = out_dir / "archive" / datetime.now().strftime("%Y%m%d-%H%M%S")
        archive.mkdir(parents=True)
        for path in old:
            path.rename(archive / path.name)
        print(f"Archived previous round to {archive}")
    (out_dir / "queue.json").write_text(json.dumps(items, indent=2, ensure_ascii=False, default=str), encoding="utf-8")

    print(f"Queued {len(items)} pending questions -> {out_dir / 'queue.json'}\n")
    for slug in cp.PATTERNS_BY_SLUG:
        b = sum(s["filled_count"] for s in summary["before"][slug])
        a = sum(s["filled_count"] for s in summary["after"][slug])
        t = sum(s["target_count"] for s in summary["after"][slug])
        left = [f'{s["section_name"]} {s["shortage"]}' for s in summary["after"][slug] if s["shortage"]]
        print(f"{slug:12} {b:3} -> {a:3} / {t:3}" + (f"   still short: {', '.join(left)}" if left else ""))


if __name__ == "__main__":
    main()
