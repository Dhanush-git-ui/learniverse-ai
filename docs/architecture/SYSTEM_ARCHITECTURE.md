# Learniverse AI system architecture

**Reviewed:** 2026-12-10, after the move to the target architecture (`TARGET_ARCHITECTURE.md`, phases 0–6).

Learniverse is a modular monolith plus two small services. One core API holds every module and is the only part that touches the database. Code execution and the AI tutor can run as separate services. By default they still run inside the core, and each is switched to its service with one environment variable.

## Runtime shape

```mermaid
flowchart TD
  FE[React 18 + Vite SPA on Vercel] -->|/api rewrites| CORE
  subgraph CORE[Core API - backend/app.py]
    ID[identity] --- AS[assessment] --- PR[practice]
    AD[admin] --- AN[analytics] --- SY[college_sync]
  end
  CORE --> DB[(PostgreSQL / Neon)]
  CORE -->|CODE_RUNNER_URL + token| CR[Code runner service]
  CORE -->|AI_TUTOR_URL + token| AI[AI tutor service]
  CR --> J0[Judge0]
  CR -. optional explicit fallback .-> Piston[Piston API]
  AI --> Chroma[(ChromaDB index)]
  AI --> LLM[OpenRouter / Gemini]
  SY -->|optional| CDC[CDC HITAM services]
```

## Rules

1. The frontend talks only to the core API. Vercel rewrites `/api/:path*` to it.
2. Only the core touches the database (`db_pool.py` and the assessment module's `db.py`). The services have no database access; the tutor keeps only its own vector index.
3. The services accept calls only with a shared service token in the `X-Service-Token` header (`CODE_RUNNER_SERVICE_TOKEN`, `AI_TUTOR_SERVICE_TOKEN`), compared in constant time. A service with no token set refuses every call. Student tokens are never sent to a service.
4. A module calls another module only through the names in that module's `__init__.py` (`PUBLIC`). Services never import modules.

Rules 2 and 4 are enforced by `backend/tests/test_module_boundaries.py`, which runs in CI.

## Core API

- Entry point: `backend/app.py`, ASGI object `app`, served by Uvicorn (`uvicorn app:app`). It holds the lifespan, the background worker, middleware (`http_middleware.py`), router registration and the SPA fallback.
- Shared infrastructure at the backend root: `config.py`, `db_pool.py`, `health.py` (`/health`, `/readiness`), `readiness_service.py`, `rate_limiter.py`, `log_redaction.py`.
- Modules in `backend/modules/`:

| Module | Routes | Holds |
|---|---|---|
| `identity` | `/api/auth` | Google sign-in and roster check, JWTs (`auth.py`), server-side sessions and refresh tokens, identity bindings |
| `assessment` | `/api/assessment`, `/api/admin/question-bank`, open registration, monitor WebSocket | Exam start, autosave, resume, submit, retakes, grading, scheduled tests, question bank, results export |
| `practice` | `/api/topic*`, `/api/code/*`, `/api/chat`, `/api/debate`, `/api/genealogy` | Topic material, practice code runs and execution receipts, tutor routes, weakness tracking |
| `analytics` | `/api/analytics`, portfolio pages | Dashboards, submission logs, portfolio |
| `readiness` | `/api/readiness` | Placement Readiness Index: scoring (`engine.py`), versioned weights and company benchmarks, daily history, staff reviews |
| `admin` | not mounted | Governed backup/restore |
| `college_sync` | `/api/cdc` | CDC HITAM integration and the durable post-submit outbox |

Exam start and submit live entirely in the core. A service outage cannot block an exam.

## Code runner service (`backend/services/code_runner/`)

- `engine.py` runs code through Judge0 (preferred), Piston (only with `PISTON_FALLBACK_ENABLED=true`) or local execution (development only). `policy.py` is the production gate and refuses execution until an isolated runner is verified.
- `app.py` is the service: `GET /health`, and with the token `GET /v1/ready`, `POST /v1/execute`, `/v1/execute-cases`, `/v1/judge0`, `/v1/judge0-batch`. It answers 429 when busy and caps a batch at 50 cases.
- `client.py` is how the core calls it. Practice runs, assessment grading (`coding_grader`), readiness and scheduled-test checks all go through it.
  - `CODE_RUNNER_URL` empty (default): runs in the core process.
  - `CODE_RUNNER_URL` set: HTTP with the token and `CODE_RUNNER_TIMEOUT_SECONDS`.
  - Service down: the client returns no result, and code questions show "temporarily unavailable". Unsetting the URL is the rollback.

## AI tutor service (`backend/services/ai_tutor/`)

- `rag/` retrieves textbook chunks from ChromaDB (index at `backend/chroma_db`), embeds with Gemini and generates with OpenRouter. `scraper/` builds the index.
- `tutor.py` holds chat (teacher, peer, Socratic), debate, genealogy, topic overview/MCQs/coding challenges and code reviews. It keeps no student data: the genealogy route records weak concepts in the core (`modules/practice/weakness.py`).
- `app.py` is the service: `GET /health`, and with the token `GET /v1/ready`, `POST /v1/chat`, `/v1/debate`, `/v1/genealogy`, `/v1/topic/{overview|mcqs|coding}`, `/v1/code-review`.
- `client.py` is how the core calls it.
  - `AI_TUTOR_URL` empty (default): runs in the core process.
  - `AI_TUTOR_URL` set: HTTP with the token and `AI_TUTOR_TIMEOUT_SECONDS`.
  - Tutor down: chat answers 503 "temporarily unavailable", the other tutor endpoints return their error messages, code reviews fall back to a plain summary, and `/health` reports the tutor parts as not configured. The core starts and serves everything else.

## Deployment

- Core: Render web service (`render.staging.yaml`, `rootDir: backend`), or `backend/Dockerfile`. Migrations run before start.
- Services: `backend/services/code_runner/Dockerfile` and `backend/services/ai_tutor/Dockerfile`, built from the `backend` folder. Each image holds only that service's files and requirements, without database drivers. In `docker-compose.prod.yml` they sit under the `services` profile; in `render.staging.yaml` they are defined but commented out until the cost is decided.
- CI (`.github/workflows/ci.yml`): boundary and service tests, the full backend suite with PostgreSQL, the frontend build, compose validation, and a job that builds all three images and checks that each service starts and refuses calls without its token.

## Authorization summary

All assessment routes require `verify_api_key` (server API key or valid JWT). Candidate session operations also require a JWT and an owner check. Admin exports, monitoring and writes require an admin JWT. The question-bank and CDC routers require an admin JWT at router level. Analytics requires a verified bearer JWT. Login, root, health/readiness and the topic catalog are public. Service endpoints other than `/health` require the service token.

See `docs/archive/audits/SECURITY_AUDIT.md` for endpoint groups and remaining authorization work.
