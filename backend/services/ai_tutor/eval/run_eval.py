"""Run the AI tutor quality check (docs/testing/TUTOR_EVAL.md).

Sends each synthetic question in questions.json through services/ai_tutor/client.py
(in the core process, or the tutor service when AI_TUTOR_URL is set) and records,
per question: the key points covered, whether sources came back, and the time taken.

It costs API calls, so it runs only when OPENROUTER_API_KEY is set (or AI_TUTOR_URL
points at a running tutor service), and it refuses to run in CI unless --allow-ci.

    cd backend
    python -m services.ai_tutor.eval.run_eval                       # all 40 questions
    python -m services.ai_tutor.eval.run_eval --limit 5             # a quick smoke run
    python -m services.ai_tutor.eval.run_eval --compare old.json new.json
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[3]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from services.ai_tutor.eval.scoring import compare, load_questions, score_result, summarise  # noqa: E402

REPORTS_DIR = Path(__file__).with_name("reports")


def can_run() -> tuple[bool, str]:
    import config  # noqa: F401  loads backend/.env first, so its keys count like exported ones

    if os.environ.get("CI") and not os.environ.get("TUTOR_EVAL_ALLOW_CI"):
        return False, "CI is set: the tutor evaluation costs API calls and does not run in CI by default."
    if os.environ.get("AI_TUTOR_URL", "").strip():
        return True, "using the tutor service at AI_TUTOR_URL"
    if os.environ.get("OPENROUTER_API_KEY", "").strip():
        if not (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")):
            print("Warning: GEMINI_API_KEY is not set, so retrieval returns no sources.", file=sys.stderr)
        return True, "using the in-process tutor"
    return False, "OPENROUTER_API_KEY is not set (and no AI_TUTOR_URL): nothing to evaluate."


async def _ask(question: dict, mode: str, timeout: float) -> dict:
    from services.ai_tutor import client

    started = time.perf_counter()
    try:
        reply = await asyncio.wait_for(
            client.chat(question["question"], question["topic"], question["category"], [], mode), timeout,
        )
        answer = str(reply.get("answer") or reply.get("teacher_answer") or "")
        return score_result(question, answer, reply.get("sources") or [], time.perf_counter() - started)
    except Exception as error:  # a failed question is recorded, the run continues
        return score_result(question, "", [], time.perf_counter() - started, error=type(error).__name__)


async def run(questions: list[dict], mode: str, timeout: float, pause: float) -> list[dict]:
    results = []
    for index, question in enumerate(questions, 1):
        result = await _ask(question, mode, timeout)
        status = result["error"] or f"{result['points_covered']}/{result['points_total']} points, {result['sources_returned']} sources"
        print(f"[{index}/{len(questions)}] {question['id']}: {status}, {result['seconds']}s")
        results.append(result)
        if pause:
            await asyncio.sleep(pause)
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--limit", type=int, help="ask only the first N questions")
    parser.add_argument("--only", nargs="*", help="ask only these question ids")
    parser.add_argument("--mode", default="teacher", choices=["teacher", "socratic", "peer"])
    parser.add_argument("--timeout", type=float, default=60.0, help="seconds per question")
    parser.add_argument("--pause", type=float, default=1.0, help="seconds between questions (rate limits)")
    parser.add_argument("--out", type=Path, help="report file (default: eval/reports/tutor-eval-<time>.json)")
    parser.add_argument("--allow-ci", action="store_true", help="run even when CI is set")
    parser.add_argument("--compare", nargs=2, type=Path, metavar=("OLD", "NEW"), help="compare two saved reports and exit")
    args = parser.parse_args(argv)

    if args.compare:
        old, new = (json.loads(path.read_text(encoding="utf-8")) for path in args.compare)
        print("\n".join(compare(old, new)))
        return 0

    if args.allow_ci:
        os.environ["TUTOR_EVAL_ALLOW_CI"] = "1"
    ok, reason = can_run()
    if not ok:
        print(f"Skipped: {reason}")
        return 0
    print(f"Tutor evaluation: {reason}")

    questions = load_questions()
    if args.only:
        questions = [q for q in questions if q["id"] in set(args.only)]
    if args.limit:
        questions = questions[: args.limit]

    results = asyncio.run(run(questions, args.mode, args.timeout, args.pause))
    report = {
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "mode": args.mode,
        "remote": bool(os.environ.get("AI_TUTOR_URL", "").strip()),
        "model": os.environ.get("OPENROUTER_MODEL_NAME") or None,
        "summary": summarise(results),
        "results": results,
    }
    out = args.out or REPORTS_DIR / f"tutor-eval-{datetime.now().strftime('%Y%m%d-%H%M%S')}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    summary = report["summary"]
    print(f"\nCoverage {summary['points_covered']}/{summary['points_total']} ({summary['coverage']:.0%}), "
          f"{summary['with_sources']}/{summary['questions']} with sources, {summary['errors']} errors, "
          f"median {summary['median_seconds']}s, p90 {summary['p90_seconds']}s")
    print(f"Report: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
