"""Build the AI tutor's Chroma index (backend/chroma_db) from the Open Data Structures book.

Runs the scraper scripts in services/ai_tutor/scraper/ in order and checks the result:

  1. download_book.py     crawl opendatastructures.org/ods-java -> data/raw/*.html
  2. book_parser.py       data/raw/*.html -> data/ods_parsed.json
  3. chunk_book.py        -> data/chunks/dsa_chunks.json
  4. create_embeddings.py Gemini embeddings (GEMINI_API_KEY, costs API calls) -> data/embeddings/ods_embeddings.json
  5. store_embeddings.py  -> backend/chroma_db (collection "dsa_books"; replaces the old one)
  6. check                scripts/check_rag.py: the collection exists and is not empty

Usage (from backend/):
  python scripts/build_rag_index.py --dry-run         # show the steps, run nothing
  python scripts/build_rag_index.py                   # everything
  python scripts/build_rag_index.py --skip-download   # reuse data/raw
  python scripts/build_rag_index.py --from embed      # start at a step: download, parse, chunk, embed, store, check

See docs/deployment/RAG_INDEX.md.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
SCRAPER = BACKEND / "services" / "ai_tutor" / "scraper"
STEPS = [
    ("download", SCRAPER / "download_book.py"),
    ("parse", SCRAPER / "book_parser.py"),
    ("chunk", SCRAPER / "chunk_book.py"),
    ("embed", SCRAPER / "create_embeddings.py"),
    ("store", SCRAPER / "store_embeddings.py"),
    ("check", BACKEND / "scripts" / "check_rag.py"),
]
NAMES = [name for name, _ in STEPS]


def plan(start: str, skip_download: bool) -> list[tuple[str, Path]]:
    chosen = STEPS[NAMES.index(start):]
    return [(name, path) for name, path in chosen if not (skip_download and name == "download")]


def preflight(steps: list[tuple[str, Path]]) -> list[str]:
    problems = []
    names = {name for name, _ in steps}
    if "embed" in names:
        sys.path.insert(0, str(BACKEND))
        from config import settings  # loads backend/.env

        if not settings.GEMINI_API_KEY:
            problems.append("GEMINI_API_KEY is not set: the embed step needs it.")
    if "parse" in names and "download" not in names and not any((BACKEND / "data" / "raw").glob("*.html")):
        problems.append("data/raw has no HTML pages: run without --skip-download first.")
    for name, path in steps:
        if not path.is_file():
            problems.append(f"{name}: {path} is missing.")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--from", dest="start", choices=NAMES, default="download", help="first step to run")
    parser.add_argument("--skip-download", action="store_true", help="reuse the pages already in data/raw")
    parser.add_argument("--dry-run", action="store_true", help="print the steps and exit")
    args = parser.parse_args(argv)

    steps = plan(args.start, args.skip_download)
    for index, (name, path) in enumerate(steps, 1):
        print(f"{index}. {name}: {path.relative_to(BACKEND).as_posix()}")
    if args.dry_run:
        return 0

    problems = preflight(steps)
    if problems:
        print("Cannot build the index:", *problems, sep="\n  - ")
        return 1

    (BACKEND / "data" / "chunks").mkdir(parents=True, exist_ok=True)
    (BACKEND / "data" / "embeddings").mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, [str(BACKEND), os.environ.get("PYTHONPATH")]))}
    for name, path in steps:
        print(f"\n== {name} ==", flush=True)
        result = subprocess.run([sys.executable, str(path)], cwd=BACKEND, env=env)
        if result.returncode != 0:
            print(f"Step '{name}' failed (exit {result.returncode}). Fix it and rerun with --from {name}.")
            return result.returncode
    print("\nIndex built in backend/chroma_db. Restart the core (or the tutor service) to load it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
