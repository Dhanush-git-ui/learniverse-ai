# Repository structure

This is the map of the repository: what lives where, what each backend module is for, and the rules for adding new files. Read it before moving or adding files.

## Top level

| Path | What it holds | Notes |
|---|---|---|
| `src/` | React + Vite + TypeScript frontend | Deployed to Vercel |
| `backend/` | FastAPI backend and Python services | Deployed to Render (`rootDir: backend`) |
| `data-engine/` | Astra data integration and synthetic tests | Isolated from the app; has its own ignore rules |
| `docs/` | Architecture, design, deployment, runbooks, guides; past reports in `docs/archive/` | Index: `docs/README.md` |
| `scripts/` | Repository tooling: `ci/`, `question-bank/`, `deploy/`, `testing/` | Guide: `scripts/README.md`. CI calls `scripts/ci/*` by path |
| `public/` | Static assets served by Vite | |
| `.github/workflows/` | CI pipeline (`ci.yml`) | |
| `.agents/` | Local AI-assistant skills and rules | Not part of the product |
| Root config | `package.json`, `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`, `tailwind.config.ts`, `postcss.config.js`, `vitest.config.ts`, `components.json`, `vercel.mjs`, `nginx.conf`, `docker-compose.prod.yml`, `render.staging.yaml`, `pyrightconfig.json` | Tooling files must stay at the root |

Things that are intentionally **not** in the repository: student data, secrets, local databases, audit reports from the working folder (`exam-data/`, `audit/`), and anything in `.env*`. The ignore rules for these are in `.gitignore`, and `scripts/ci/check_repository_layout.py` reports any that are committed.

## Backend (`backend/`)

The backend is a modular monolith plus two services. `docs/architecture/SYSTEM_ARCHITECTURE.md` explains how they fit together, and `backend/tests/test_module_boundaries.py` enforces the import rules.

### Core API: entry point and shared infrastructure
- `app.py` - the only entry point: lifespan, background worker, router registration, SPA fallback.
- `http_middleware.py` - security headers, request body size limit and request timing.
- `health.py` - `/health` and `/readiness`; `readiness_service.py` - the probes behind them.
- `config.py` - settings read from environment variables.
- `db_pool.py` - one bounded PostgreSQL pool per worker.
- `rate_limiter.py`, `log_redaction.py` - rate limiting; student identifiers kept out of logs.
- `Dockerfile` - the core image.

### Modules (`backend/modules/<name>/`)
Each module's `__init__.py` lists its public names in `PUBLIC`. Other modules import only those.

- `identity/` - sign-in and roster check (`router.py`), JWTs (`auth.py`), sessions and refresh tokens (`sessions.py`), identity bindings and notes (`store.py`).
- `assessment/` - exams. `router.py` collects the routes. The exam flow is in `start.py`, `submit.py`, `retake.py`, `attempts.py` and `candidates.py`. The rest is split by job:
  - `grading.py`, `results.py`, `rules.py` and `coding_grader.py` - scoring and results.
  - `questions.py`, `question_lookup.py`, `question_keys.py` and `question_bank_admin.py` - questions and the question bank.
  - `scheduled_tests.py` - scheduled tests.
  - `admin_routes.py` and `monitor.py` - admin routes and live monitoring.
  - `db.py` - the assessment database connection.
  - `api.py` - a compatibility facade.
- `practice/` - topic material (`topics.py`), practice code runs (`code_routes.py`, `receipts.py`, `test_cases.py`), tutor routes (`tutor_routes.py`), weakness tracking (`weakness.py`, `prereq_dag.py`). `top_100_problems*.py` is legacy and not mounted.
- `analytics/` - analytics routes and persistence (`router.py`, `service.py`), portfolio pages (`portfolio.py`).
- `admin/` - governed backup/restore (`backup.py`).
- `interview/` - AI mock interviews and admin-scheduled rounds (`routes.py`), storage (`store.py`), resume reading (`resume.py`).
- `college_sync/` - CDC HITAM integration (`cdc.py`) and the post-submit outbox (`outbox.py`).

### Services (`backend/services/<name>/`)
A service never imports `modules/`, `db_pool`, `app` or a database driver. The core reaches it through its `client.py`.

- `code_runner/` - `engine.py` (Judge0, Piston, local execution), `policy.py` (production gate), `harness.py` and `compare.py`. `app.py` is the service, `client.py` is the core's client, and the folder has its own `Dockerfile` and `requirements.txt`.
- `ai_tutor/` - `tutor.py` (chat, debate, genealogy, topic material, code review), `interviewer.py` (the AI interviewer), `rag/` (retrieval and generation) and `scraper/` (textbook ingestion and the vector index). `app.py` is the service, `client.py` is the core's client, `errors.py` holds `TutorUnavailable`, and the folder has its own `Dockerfile` and `requirements.txt`.
- `service_auth.py` - the shared service-token check.

### Other folders
- `utils/` - shared helpers: `cache_manager.py`, `http_client.py`.
- `migrations/` - database migrations; see `backend/migrations/README.md`.
- `tests/` - backend tests.
- `scripts/` - operator scripts that are run by hand, never imported by the app; listed in `backend/README.md`.
- `data/` - question banks and local data files. Most `*.json` here is ignored by git on purpose; only the question banks listed in `.gitignore` are tracked.

## Frontend (`src/`)

See `src/README.md` for the page list and what each folder holds.

- `pages/` - one component per route; routes are in `App.tsx`.
- `components/` - grouped by feature: `layout/`, `home/`, `conversation/`, `practice/`, `coding/`, `dashboard/`, `interview/`, `admin/`, `auth/`, `brand/`, `app/`, and `ui/` for shared basics.
- `services/`, `utils/`, `hooks/`, `lib/` - API clients and helpers.
- `data/`, `types/` - static content and type definitions.
- `test/` - frontend tests.

## Where does a new file go?

| You are adding... | Put it in... |
|---|---|
| A backend API route | `backend/modules/<module>/`; register a new router in `app.py`; export anything other modules need in that module's `PUBLIC` |
| Code that runs code or calls the LLM | `backend/services/code_runner/` or `backend/services/ai_tutor/`, reached from the core through its `client.py` |
| A script you run by hand | `backend/scripts/` (database and operations) or `scripts/<ci,question-bank,deploy,testing>/` (repository-wide) |
| A backend test | `backend/tests/`, named `test_<topic>.py` |
| A frontend page | `src/pages/`; wire it in `src/App.tsx` |
| A frontend component | `src/components/<feature>/`; only shared basics go in `ui/` |
| A runbook (steps to follow on the day) | `docs/runbooks/` |
| A deployment or environment note | `docs/deployment/` |
| A finished audit or test report | `docs/archive/` (it records the state at the time it was written) |
| A database schema change | a new numbered file in `backend/migrations/` |
| A question bank | Not in the repository. See "Data rules". |

## Data rules

1. Never commit real student data (names, emails, phone numbers, roll numbers, responses, rosters). Use synthetic data in tests.
2. Never commit secrets, keys, tokens or database passwords. Use environment variables and the hosting provider's secret files.
3. Never commit local databases (`*.db`, `*.sqlite3`).
4. Question banks contain answer keys. The ones currently tracked are listed in `.gitignore`; new banks should be loaded from private storage at deploy time and not added to git.

## Still open

1. Split the exam page (`src/pages/PlacementAssessment.tsx`, over 5,000 lines) into a student exam view and a separate admin view.
2. Move `questions.json` out of the repository root once the backend reads question banks from private storage.
3. Decide whether to delete `modules/practice/top_100_problems*.py` (not mounted, but still tested).
4. Split `modules/assessment/` (30 files) into smaller sub-packages.
