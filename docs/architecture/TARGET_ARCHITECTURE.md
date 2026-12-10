# Target architecture: modular core plus two services

Status: done (2026-12-10). Phases 0–6 are complete, each on its own local branch (`arch/phase-0-baseline` … `arch/phase-6-ci-docs`). The current shape is described in `SYSTEM_ARCHITECTURE.md`; the "Starting point" section below is the starting point, kept for the record. Still open: the secret rotation from phase 0, and the decision on paid Render services before the two services are deployed separately.

## Why not full microservices

Learniverse is one FastAPI app, one Render service and one Neon database, built and run by one person. Exam day is the load that matters: many students start and submit tests in the same minutes. Splitting everything into separate services would add network calls, separate deployments, cross-service login and data-consistency problems, and more things that can fail during an exam. It would also not fix the open security items (leaked secrets, public repository).

So the plan is a modular monolith, then extract only the two parts with a real reason to be separate.

## Starting point (measured from the repository before phase 0)

- `backend/app.py`, 2,811 lines. Mixes the app setup with topic content, AI chat, code execution routes (`/api/code/*`), dashboards, health and the portfolio pages.
- `backend/placement_assessment_system/api.py`, 2,991 lines. Tests, sessions, grading, admin, all in one file.
- Two auth routers on the same prefix: `auth_api.py` (used) and `auth_service.py` (apparently unused). Confirm and remove one.
- Other routers: analytics, institutional admin, college sync (`cdc_integration.py`, 1,194 lines), Top 100 problems, problems dashboard, question bank admin, open registration.
- Code execution: Judge0 calls and policy live in `app.py` and `code_runner_policy.py`.
- AI: `rag/` plus chat, debate and genealogy routes in `app.py`.
- One shared database through `db_pool.py`. Migrations run before every start.

## Target

```mermaid
flowchart TD
  FE[React app on Vercel] --> CORE
  subgraph CORE[Core API - one deployable]
    ID[Identity] --- AS[Assessment] --- PR[Practice]
    AD[Admin] --- AN[Analytics] --- SY[College sync]
  end
  CORE --> CR[Code runner service]
  CORE --> AI[AI tutor service]
  CORE --> DB[(Neon Postgres)]
```

Rules:
1. The frontend talks only to the core API. Vercel keeps proxying `/api/*` to it.
2. Only the core API touches the database. The two services have no database access.
3. The services accept calls only from the core, using a shared service token (separate from student tokens).
4. A module may call another module only through its public functions, never its internals or tables.

## Phases

Each phase is its own branch, merges on its own, and leaves the site working.

| Phase | Work | Risk | Done when | Status |
|---|---|---|---|---|
| 0 | Commit the current fixes in groups. Remove the duplicate auth router. Finish the secret rotation. | Low | CI green, one auth router | Done; secret rotation still open (owner action) |
| 1 | Create `backend/modules/<name>/` packages (router, service, schemas) and move code in without changing behaviour. Order: practice, analytics, admin, identity, college sync, assessment last. | Medium, mostly mechanical | Every existing test passes unchanged; `app.py` under about 300 lines | Done; `app.py` is 253 lines |
| 2 | Add an import-boundary test that fails if a module imports another module's internals. | Low | Test in CI | Done: `tests/test_module_boundaries.py` |
| 3 | Split `placement_assessment_system/api.py` into start, submit, grading, admin and retake files inside the assessment module. | Medium | Tests pass; exam start and submit unchanged | Done |
| 4 | Extract the code runner: own FastAPI app, own Render service, core calls it over HTTP with a timeout and a service token. Keep a feature flag to run it in-process. | Medium | Run and submit work through the service; flag rollback tested | Done: `CODE_RUNNER_URL` |
| 5 | Extract the AI tutor the same way (chat, debate, genealogy, RAG index). | Low to medium | Tutor works; core still starts if the tutor is down | Done: `AI_TUTOR_URL` |
| 6 | Update CI (one job per service), docker-compose, render yaml, and the architecture docs. | Low | Fresh clone builds and tests all parts | Done; Render services left commented out pending the cost decision |

## Things to decide before Phase 4

- Extra Render services may cost money. Check the plan; free instances sleep and are slow on first request, which is bad for code runs during an exam.
- What the core does when a service is down. Proposed: practice and exams keep working; code questions show "temporarily unavailable"; the tutor shows an error message.
- Keep exam start and submit inside the core, so a service outage cannot block an exam.

## Not planned

Per-service databases, an API gateway, a message queue, Kubernetes. Revisit only if there is a measured scaling or ownership problem.
