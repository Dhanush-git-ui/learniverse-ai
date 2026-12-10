# Backend

The backend is the Python/FastAPI service. Application composition starts in `app.py`; route modules are mounted there.

## Main areas

`app.py` only wires the parts together. Feature code lives in modules (one package per area) and in services that the core calls through a client.

- `modules/identity/` - sign-in, tokens, sessions, student identity (`auth.py`, `router.py`, `sessions.py`, `store.py`).
- `modules/assessment/` - tests, sessions, grading, scheduled tests, question bank admin, link registration, live monitor.
- `modules/practice/` - topics, practice code runs and submissions, AI tutor routes, Top 100 problems, execution receipts.
- `modules/analytics/` - analytics endpoints and storage, student portfolio and dashboard.
- `modules/college_sync/` - CDC HITAM integration and the post-submit outbox.
- `modules/admin/` - institutional admin (not mounted) and backup/restore checks.
- `services/code_runner/` - code execution: Judge0, development runners, harnesses and output comparison. No database access.
- Shared platform at the top level: `config.py`, `db_pool.py`, `rate_limiter.py`, `log_redaction.py`, `health.py`, `http_middleware.py`, `readiness_service.py`.
- `services/ai_tutor/` - the AI tutor: chat, debate, genealogy, topic material, code reviews; `rag/` (retrieval and generation) and `scraper/` (textbook ingestion and the vector index). No database access.
- `scripts/` - operator scripts run by hand, never imported by the app.
- `tests/` - backend API, authorization, and regression tests.
- `migrations/` - database migrations.

See [the target architecture](../docs/architecture/TARGET_ARCHITECTURE.md) for the module rules.

## Local setup

From this directory, create and activate a virtual environment, install `requirements.txt`, and configure values from `.env.example` in a local `.env` file. Start the service with:

```sh
python -m uvicorn app:app --reload --port 8000
```

Run backend tests from this directory with:

```sh
python -m pytest tests
```

See the root [README](../README.md) for frontend setup and [deployment documentation](../docs/README.md) for operational guidance. Never commit `.env` files, credentials, or real student records.
