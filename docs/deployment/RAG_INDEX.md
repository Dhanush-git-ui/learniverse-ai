# Building the AI tutor's index (Chroma)

The tutor answers from chunks of the *Open Data Structures* book (Java edition, opendatastructures.org), stored in a Chroma index at `backend/chroma_db`, collection `dsa_books`. Without the index the tutor still answers, but with no sources. `backend/chroma_db` is ignored by git, so every machine or deployment builds its own (or receives a copy).

## What you need

- Python with `backend/requirements.txt` installed (`requests`, `beautifulsoup4`, `google-generativeai`, `chromadb`).
- `GEMINI_API_KEY` in the environment or in `backend/.env`. The embed step calls the Gemini embedding API once per chunk (a few hundred calls), which costs quota or money.
- Network access to opendatastructures.org for the download step. The crawler waits 0.1 s between pages.

## Steps

From `backend/`:

```bash
python scripts/build_rag_index.py --dry-run        # 1. see the plan; nothing runs
python scripts/build_rag_index.py                  # 2. build everything
python scripts/check_rag.py                        # 3. optional: check again
```

The builder runs these in order and stops at the first failure:

| Step | Script | Output |
|---|---|---|
| download | `services/ai_tutor/scraper/download_book.py` | `data/raw/*.html` |
| parse | `services/ai_tutor/scraper/book_parser.py` | `data/ods_parsed.json` |
| chunk | `services/ai_tutor/scraper/chunk_book.py` | `data/chunks/dsa_chunks.json` |
| embed | `services/ai_tutor/scraper/create_embeddings.py` | `data/embeddings/ods_embeddings.json` |
| store | `services/ai_tutor/scraper/store_embeddings.py` | `chroma_db/` (replaces `dsa_books`) |
| check | `scripts/check_rag.py` | prints the collection size and chapters; fails if empty |

To resume after a failure, start at that step: `python scripts/build_rag_index.py --from embed`. To rebuild from pages you already downloaded: `--skip-download`. All intermediate files are under `backend/data/` and ignored by git.

The embed step uses `EMBEDDING_MODEL` and `EMBEDDING_DIMENSIONS` from `config.py`, which retrieval also uses. If you change either, rebuild the whole index from the embed step.

## After building

1. Restart the core, or the tutor service when `AI_TUTOR_URL` is set, so it opens the new index.
2. Run the quality check (`docs/testing/TUTOR_EVAL.md`) and compare with the previous report.

## Deploying the index

The tutor image (`backend/services/ai_tutor/Dockerfile`) and the core image do not contain `chroma_db` (`backend/.dockerignore`). Either build the index where the service runs (a one-off job with a persistent disk mounted at `backend/chroma_db`), or copy a built `chroma_db` folder onto that disk. Which hosting option to use (a persistent disk is a paid Render feature) is a cost decision for the project owner.
