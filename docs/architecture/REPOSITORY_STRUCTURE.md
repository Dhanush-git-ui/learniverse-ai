# Repository structure

This is the map of the repository: what lives where, what each backend module is for, and the rules for adding new files. Read it before moving or adding files.

## Top level

| Path | What it holds | Notes |
|---|---|---|
| `src/` | React + Vite + TypeScript frontend | Deployed to Vercel |
| `backend/` | FastAPI backend and Python services | Deployed to Render (`rootDir: backend`) |
| `data-engine/` | Astra data integration and synthetic tests | Isolated from the app; has its own ignore rules |
| `docs/` | Architecture, audits, deployment, runbooks, guides, testing | Index: `docs/README.md` |
| `scripts/` | Project tooling used by CI and by question-bank builds | CI calls some of these by path; do not rename them |
| `public/` | Static assets served by Vite | |
| `.github/workflows/` | CI pipeline (`ci.yml`) | |
| `.agents/` | Local AI-assistant skills and rules | Not part of the product |
| Root config | `package.json`, `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`, `tailwind.config.ts`, `postcss.config.js`, `vitest.config.ts`, `components.json`, `vercel.mjs`, `nginx.conf`, `docker-compose.prod.yml`, `render.staging.yaml`, `pyrightconfig.json` | Tooling files must stay at the root |

Things that are intentionally **not** in the repository: student data, secrets, local databases, audit reports from the working folder (`exam-data/`, `audit/`), and anything in `.env*`. The ignore rules for these are in `.gitignore`, and `scripts/check_repository_layout.py` fails CI if one is committed.

## Backend modules (`backend/`)

The backend is currently a flat set of modules. The map below groups them by job so you can find things. Moving them into packages is a separate, test-guarded refactor (see "Planned structure").

### Application and configuration
- `app.py` - application composition, shared middleware, and the main API routes.
- `config.py` - settings read from environment variables.
- `rate_limiter.py` - request rate limiting.
- `log_redaction.py` - keeps student identifiers out of ordinary logs.

### Identity and sessions
- `auth.py` - token creation and validation.
- `auth_api.py` - sign-in, refresh and logout routes (Google sign-in and the roster check).
- `auth_service.py` - JWT-based user management.
- `identity_store.py` - durable student identity bindings and owner-scoped notes.
- `session_store.py` - server-side sessions and rotating refresh tokens.
- `institutional_api.py` - institutional admin API (users, problems, analytics).

### Assessments and coding
- `placement_assessment_system/` - assessment routes, scoring, scheduled tests, the question-bank admin, and database setup. It also holds one-off check and seed scripts (see "Planned structure").
- `code_runner_policy.py` - execution security policy and the production gate for running code.
- `execution_receipts.py` - server-owned coding execution receipts and replay protection.
- `top_100_problems.py`, `top_100_problems_api.py` - the Top 100 problems database and its endpoints.
- `problems_dashboard_api.py`, `problems_integration.py` - tracking of solved problems and hints.

### Data, reliability and analytics
- `db_pool.py` - one bounded PostgreSQL pool per worker.
- `db_schema_integration.py` - database schema integration.
- `outbox_service.py` - durable post-commit submission outbox and reconciliation worker.
- `readiness_service.py` - readiness and health checks for core and optional features.
- `backup_restore.py` - governed backup and restore verification.
- `analytics_api.py`, `analytics_service.py` - analytics endpoints and persistence.
- `cdc_integration.py` - two-way integration with the CDC HITAM site.
- `export_results.py` - results export utility used by the assessment routes.

### Sub-packages
- `rag/` - retrieval-augmented tutor pipeline.
- `scraper/` - textbook ingestion and embedding scripts.
- `utils/` - shared helpers (cache, data loader, encryption, HTTP client).
- `migrations/` - database migrations.
- `tests/` - backend tests.
- `scripts/` - operator scripts that are run by hand, never imported by the app (`check_rag.py`, `convert_exam_data.py`, roster and cohort helpers, PostgreSQL CI guard).
- `data/` - question banks and local data files. Most `*.json` here is ignored by git on purpose; only the question banks listed in `.gitignore` are tracked.

## Frontend (`src/`)

- `pages/` - route-level views (home, topics, placement test, student dashboard, admin hub).
- `components/` - shared UI; sub-folders `admin/`, `auth/`, `coding/`, `conversation/`, `home/`, `ui/`.
- `services/`, `utils/`, `hooks/`, `lib/` - API clients and helpers.
- `data/`, `models/`, `types/` - static content and type definitions.
- `test/` - frontend unit tests.

## Where does a new file go?

| You are adding... | Put it in... |
|---|---|
| A backend API route or service | `backend/` next to the module it extends, and register it in `app.py` |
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
4. Question banks contain answer keys. The ones currently tracked are listed in `.gitignore`; new banks should be loaded from private storage at deploy time and not added to git.

## Planned structure (not done yet)

These changes are deliberately not part of the current tidy-up, because each one changes import paths and needs the test suite as a safety net:

1. Group `backend/` modules into packages: `auth/`, `assessment/`, `coding/`, `analytics/`, `platform/` (config, pool, health, backup). Keep `app.py` as the only entry point.
2. Move the one-off scripts in `placement_assessment_system/` (`check_*.py`, `verify_*.py`, `init_db.py`, `isolate_curated_all.py`, `open_registration.py`) into `backend/scripts/`.
3. Split the exam page (`src/pages/PlacementAssessment.tsx`, over 5,000 lines) into a student exam view and a separate admin view.
4. Group `scripts/` into `scripts/ci/`, `scripts/data/` and `scripts/deploy/` once CI and docs references are updated together.
5. Remove the question files at the repository root (`questions.csv`, `questions.json`, `questions.xlsx`) once `seed_questions.py` reads from private storage.
