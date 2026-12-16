# Backend

The FastAPI server. One process (the "core") serves every `/api` route and is the only part
that talks to PostgreSQL. Code execution and AI calls live in `services/`, which the core
calls through a small client; each can also run as its own service.

## Layout

```
backend/
├── app.py              creates the FastAPI app and mounts every module's router
├── config.py           reads all settings from the environment (see .env.example)
├── db_pool.py          shared PostgreSQL connection pool
├── health.py           /health and readiness checks
├── http_middleware.py  security headers, request size limits, logging
├── rate_limiter.py     per-route rate limits
├── log_redaction.py    keeps tokens and personal data out of logs
├── readiness_service.py
├── modules/            features (below)
├── services/           code_runner and ai_tutor (below)
├── utils/              cache_manager.py (in-memory cache), http_client.py (shared HTTP client)
├── migrations/         schema changes, applied automatically on start: see migrations/README.md
├── data/               DSA topic content (data/topics/), the practice catalog, the company-based bundle;
│                       the answer-bearing banks are read from QUESTION_BANK_DIR (docs/deployment/QUESTION_BANKS.md)
├── scripts/            operator scripts run by hand (below)
└── tests/              pytest tests
```

## Modules

Each module is one feature. A module may import another module only through that module's
`__init__.py`; `tests/test_module_boundaries.py` fails the build otherwise.

| Module | What it does | Start reading at |
|---|---|---|
| `identity/` | Google and password sign-in, tokens, sessions, admin checks | `router.py`, `auth.py` |
| `assessment/` | The placement test: starting, answering, grading and submitting attempts; scheduled tests; question bank admin; live monitor; results export | `router.py`, then `start.py`, `submit.py`, `grading.py` |
| `practice/` | Topic content, practice code runs, the AI tutor routes, "practise next" suggestions, Top 100 problems | `topics.py`, `code_routes.py`, `tutor_routes.py` |
| `interview/` | AI mock interviews and admin-scheduled interview rounds | `routes.py` |
| `analytics/` | Student dashboard data and portfolio | `router.py` |
| `college_sync/` | Sends results to the college portal (CDC HITAM) through an outbox | `cdc.py`, `outbox.py` |
| `admin/` | Backup and restore checks | `backup.py` |

## Services

| Service | What it does | Runs |
|---|---|---|
| `code_runner/` | Runs student code (Judge0 or a local runner in development) and compares output with expected answers. No database access. | Inside the core by default; set `CODE_RUNNER_URL` to use the separate service |
| `ai_tutor/` | Tutor chat, topic material, code review and the AI interviewer (`interviewer.py`), plus textbook retrieval (`rag/`) and ingestion (`scraper/`). No database access. | Inside the core by default; set `AI_TUTOR_URL` to use the separate service |

## Run it

```bash
python -m venv venv
venv\Scripts\activate                 # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
copy .env.example .env                # then fill in DATABASE_URL, API_SECRET_KEY, ...
python -m uvicorn app:app --reload --port 8000
```

API docs are at http://localhost:8000/docs in development (`ENV=development`), or anywhere with `ENABLE_API_DOCS=true`.

## Test it

```bash
python -m pytest -q                   # everything
python -m pytest -q tests/test_interview.py   # one file
```

`tests/conftest.py` clears `DATABASE_URL` before any test runs, so tests never reach a real
database even if your `.env` points at one.

## Scripts (`scripts/`)

Run from `backend/`, for example `python scripts/prepare_students.py students.xlsx`.

| Script | Use it to |
|---|---|
| `prepare_students.py` | Turn a student sheet (.xlsx/.csv) into the roster files the platform needs |
| `import_student_cohorts.py` | Load cohort details (batch, branch, section) into the database |
| `init_db.py` | Create the schema and seed placement questions on an empty database |
| `check_db_status.py` | Check that `DATABASE_URL` connects |
| `check_placement_test_pool.py`, `verify_active_test_pool.py` | Inspect the questions available to the placement test |
| `verify_full_assessment_session.py` | Check a complete exam session in the database |
| `check_rag.py` | Inspect the local textbook index (`chroma_db/`) |
| `bootstrap_topics.py` | Generate topic content files in `data/topics/` |
| `check_postgres_junit.py` | Used by CI: fail unless every PostgreSQL test ran |
| `assess_question_bank_damage.sql` | Read-only report on question bank problems |
| `remove_seeded_demo_assessments.sql` | Delete the old demo companies and tests from a database |

## Rules

- New routes go in a module, never in `app.py`. Mount the router in `app.py`.
- Settings are read in `config.py`; add new ones to `.env.example` with a comment.
- Schema changes are new files in `migrations/`; never edit an applied one.
- Never commit `.env`, databases, student rosters or answer keys.
