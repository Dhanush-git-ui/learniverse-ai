# AI tutor quality check

`backend/services/ai_tutor/eval/` checks the tutor's answers against a fixed set of 40 synthetic DSA questions (stack, queue, linked list, hash table, trees, BST, AVL, heap, graphs, dynamic programming, sorting, searching, greedy).

Each question in `questions.json` lists the **key points** a good answer must mention. A key point is a list of accepted phrasings (for example `["lifo", "last in, first out"]`). It counts as covered when any phrasing appears in the answer, ignoring case. This is a cheap, repeatable signal, not a grade: a phrase can appear in a wrong answer, and a good answer can use words that are not on the list. Read the answers when a number moves.

## What a run records

For every question: key points covered and missed, whether sources (textbook chunks) came back and how many, the response time, the answer length, and the error if the call failed. The summary has overall coverage, how many answers had sources, error count, and median and p90 response time.

## Run it

It costs API calls, so it runs only when one of these is true, and never in CI unless you pass `--allow-ci`:

- `OPENROUTER_API_KEY` is set (exported, or in `backend/.env`): the tutor runs in-process. Set `GEMINI_API_KEY` too, or retrieval returns no sources.
- `AI_TUTOR_URL` points at a running tutor service (with `AI_TUTOR_SERVICE_TOKEN`).

```bash
cd backend
python -m services.ai_tutor.eval.run_eval --limit 5      # quick smoke run (5 calls)
python -m services.ai_tutor.eval.run_eval                # all 40 questions
python -m services.ai_tutor.eval.run_eval --only dp-01 graph-04
```

Options: `--mode teacher|socratic|peer` (default teacher), `--timeout 60` seconds per question, `--pause 1` second between questions (rate limits), `--out <file>`.

Without a key it prints `Skipped: …` and exits 0 without calling anything.

## Compare two runs

Reports are written to `backend/services/ai_tutor/eval/reports/tutor-eval-<time>.json` (ignored by git). After changing a prompt, a model or the index:

```bash
python -m services.ai_tutor.eval.run_eval --compare reports/before.json reports/after.json
```

It prints the summary changes and every question whose covered points or sources changed.

## Before you trust the numbers

The vector index must exist, or every answer has 0 sources. On the machine used for this change, `backend/chroma_db` had no `dsa_books` collection. Build it first: see `docs/deployment/RAG_INDEX.md`.

## Tests

`backend/tests/test_tutor_eval.py` runs in CI without any API calls. It checks the question file, the scoring, that the runner skips without a key or in CI, and that a run with a fake tutor writes a comparable report.
