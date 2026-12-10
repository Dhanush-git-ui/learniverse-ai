# Repository structure

This is the map of the repository: what lives where, what each backend module is for, and the rules for adding new files. Read it before moving or adding files.

## Top level

| Path | What it holds | Notes |
|---|---|---|
| `src/` | React + Vite + TypeScript frontend | Deployed to Vercel |
| `backend/` | FastAPI backend and Python services | Deployed to Render (`rootDir: backend`) |
| `data-engine/` | Astra data integration and synthetic tests | Isolated from the app; has its own ignore rules |
| `docs/` | Architecture, audits, deployment, runbooks, guides, testing | Index: `docs/README.md` |
| `e2e/` | Playwright end-to-end tests (`npm run test:e2e`) | Synthetic data only; see `docs/testing/E2E.md` |
| `scripts/` | Project tooling used by CI and by question-bank builds | CI calls some of these by path; do not rename them |
| `public/` | Static assets served by Vite | |
| `.github/workflows/` | CI pipeline (`ci.yml`) | |
| `.agents/` | Local AI-assistant skills and rules | Not part of the product |
| Root config | `package.json`, `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`, `tailwind.config.ts`, `postcss.config.js`, `vitest.config.ts`, `playwright.config.ts`, `components.json`, `vercel.mjs`, `nginx.conf`, `docker-compose.prod.yml`, `render.staging.yaml`, `pyrightconfig.json` | Tooling files must stay at the root |

Things that are intentionally **not** in the repository: student data, secrets, local databases, audit reports from the working folder (`exam-data/`, `audit/`), and anything in `.env*`. The ignore rules for these are in `.gitignore`, and `scripts/check_repository_layout.py` fails CI if one is committed.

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
- `practice/` - topic material (`topics.py`), practice code runs (`code_routes.py`, `receipts.py`, `test_cases.py`), tutor routes (`tutor_routes.py`), weakness tracking (`weakness.py`, `prereq_dag.py`). `top_100_problems.py` and `top_100_problems_api.py` are not mounted; they stay because `tests/test_top_100_problems.py` and `scripts/setup-problems.{sh,ps1}` use them.
- `analytics/` - analytics routes and persistence (`router.py`, `service.py`), portfolio pages (`portfolio.py`).
- `admin/` - governed backup/restore (`backup.py`). Not mounted as routes.
- `college_sync/` - CDC HITAM integration (`cdc.py`) and the post-submit outbox (`outbox.py`).

### Services (`backend/services/<name>/`)
A service never imports `modules/`, `db_pool`, `app` or a database driver. The core reaches it through its `client.py`.

- `code_runner/` - `engine.py` (Judge0, Piston, local execution), `policy.py` (production gate), `harness.py` and `compare.py`. `app.py` is the service, `client.py` is the core's client, and the folder has its own `Dockerfile` and `requirements.txt`.
- `ai_tutor/` - `tutor.py` (chat, debate, genealogy, topic material, code review), `rag/` (retrieval and generation), `scraper/` (textbook ingestion and the vector index; run it with `backend/scripts/build_rag_index.py`) and `eval/` (the quality check: 40 synthetic questions and a runner that needs an API key; never run in CI). `app.py` is the service, `client.py` is the core's client, `errors.py` holds `TutorUnavailable`, and the folder has its own `Dockerfile` and `requirements.txt`.
- `service_auth.py` - the shared service-token check.

### Other folders
- `utils/` - shared helpers (cache, encryption, HTTP client).
- `migrations/` - database migrations.
- `tests/` - backend tests.
- `scripts/` - operator scripts that are run by hand, never imported by the app: assessment checks and seeding, `check_rag.py`, `convert_exam_data.py`, roster and cohort helpers, and the PostgreSQL CI guard.
- `data/` - topic material (`topics/`), the practice catalog (`top100_catalog.json`) and local data files. Question banks are not here: they are read from `QUESTION_BANK_DIR` (`docs/deployment/QUESTION_BANKS.md`).
- `tests/fixtures/question_bank/` - small synthetic question banks; the tests point `QUESTION_BANK_DIR` at them.

## Frontend (`src/`)

- `pages/` - route-level views (home, topics, placement test, student dashboard, admin hub). `PlacementAssessment.tsx` only chooses the view: `StudentAssessmentPage.tsx` (the exam) or, with `?admin=true`, `AdminAssessmentConsole.tsx`.
- `components/exam/` - pieces of the student exam: question rendering (`QuestionContent.tsx`), the question palette (`QuestionNavigator.tsx`), the coding workspace (`CodingPanel.tsx`) and the score screen (`ExamResults.tsx`).
- `hooks/exam/` - exam logic: `useExamTimer` (countdown, section clock, expiry), `useDraftAutosave` (server draft sync and retry), `useSubmitAssessment` (submit once, retry, recover a lost response).
- `components/` - shared UI; sub-folders `admin/`, `auth/`, `coding/`, `conversation/`, `home/`, `ui/`.
- `services/`, `utils/`, `hooks/`, `lib/` - API clients and helpers.
- `data/`, `models/`, `types/` - static content and type definitions.
- `test/` - frontend unit tests.

## Where does a new file go?

| You are adding... | Put it in... |
|---|---|
| A backend API route | `backend/modules/<module>/`; register a new router in `app.py`; export anything other modules need in that module's `PUBLIC` |
| Code that runs code or calls the LLM | `backend/services/code_runner/` or `backend/services/ai_tutor/`, reached from the core through its `client.py` |
| A script you run by hand | `backend/scripts/` (backend) or `scripts/` (project-wide or CI) |
| A backend test | `backend/tests/`, named `test_<topic>.py` |
| A frontend page | `src/pages/`; wire it in `src/App.tsx` |
| A frontend component | `src/components/<area>/` |
| A runbook (steps to follow on the day) | `docs/runbooks/` |
| A deployment or environment note | `docs/deployment/` |
| An audit report or finding list | `docs/audit/` (raw finding lists in `docs/audit/findings/`) |
| Test evidence | `docs/testing/` |
| A question bank | Not in the repository. See "Data rules". |

## Data rules

1. Never commit real student data (names, emails, phone numbers, roll numbers, responses, rosters). Use synthetic data in tests.
2. Never commit secrets, keys, tokens or database passwords. Use environment variables and the hosting provider's secret files.
3. Never commit local databases (`*.db`, `*.sqlite3`).
4. Question banks contain answer keys. They are never committed: the core and the bank scripts read them from `QUESTION_BANK_DIR` (`docs/deployment/QUESTION_BANKS.md`), and `scripts/check_repository_layout.py` fails if one is tracked. Tests use the synthetic banks in `backend/tests/fixtures/question_bank/`.

## Planned structure (not done yet)

The backend restructuring in `TARGET_ARCHITECTURE.md` is done: modules, services and the one-off scripts moved to `backend/scripts/`. These items are still open:

1. Group `scripts/` into `scripts/ci/`, `scripts/data/` and `scripts/deploy/` once CI and docs references are updated together.
2. Decide whether to remove `modules/practice/top_100_problems_api.py` together with its test and the `scripts/setup-problems.*` installers. The other unmounted legacy files were deleted.
