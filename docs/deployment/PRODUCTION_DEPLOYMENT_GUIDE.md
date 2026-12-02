# Production deployment guide

This guide describes the checked-in configuration; it is not evidence of a live deployment.

## Services

- Frontend runs on Vercel and builds from the repository root with `npm ci` and `npm run build`. The [Vercel configuration](../../vercel.mjs) keeps production and staging API routes separate and preserves SPA deep links.
- Backend: Render, run the ASGI app `app:app` from `backend` with Uvicorn. Set `ENV=production`, provision PostgreSQL, set all required variables in `ENVIRONMENT_VARIABLES.md`, and configure the exact frontend origin.
- Database: Neon/PostgreSQL. The assessment service refuses SQLite fallback outside development. Apply reviewed migrations before directing student traffic.
- Compiler: Judge0 is the preferred isolated execution service. Configure its URL/token and verify worker health and resource limits. Piston is disabled unless explicitly opted in. Local execution must remain disabled.

## Staging

1. In Render, create a separate Blueprint from [`render.staging.yaml`](../../render.staging.yaml). It provisions a staging web service and a separate private PostgreSQL database, generates its own JWT signing key, disables CDC delivery, and runs migrations before starting the API. The free database expires after 30 days.
2. Set `FRONTEND_URL` to the staging frontend origin. Provision staging-only Google sign-in and provider credentials as needed for the rehearsal, and use a synthetic roster.
3. In Vercel, enable system environment variables and set `LEARNIVERSE_STAGING_API_URL` in **Preview** or in the staging custom environment. Use the Render staging service's HTTPS origin. New previews without a staging origin can serve the frontend, but their API routes are unavailable.
4. Redeploy the preview. Check the staging backend's `/readiness` and exercise a synthetic student flow through the new frontend URL. Older immutable previews built using the previous routing configuration must be replaced before they are used for staging tests.

## Release sequence

1. Rotate any previously exposed credentials, generate a new `API_SECRET_KEY`, configure Google client ID/admin identities, and provision the roster as a private Render secret file/read-only mount. Set `STUDENT_ROSTER_PATH` to that mounted path; never commit or bundle the roster.
2. Verify a backup restore in an isolated PostgreSQL database. For a manually provisioned staging database, run `python backend/migrations/run_migration.py` with `DATABASE_URL` set to staging. Run the reviewed migrations before releasing the backend that reads the new columns.
3. Configure Render variables and deploy the backend to staging. Check `/health` and `/readiness`, and verify PostgreSQL connectivity and the auth, RAG, and compiler providers.
4. Configure Vercel’s production origin and confirm API rewrite and SPA deep links against staging.
5. Run frontend checks, the complete backend suite against isolated test services, compiler tests, RAG dataset evaluation, auth/ownership tests, and a staged load test up to the approved pilot size.
6. Confirm logs omit student answers/credentials, database backups restore successfully, and rollback steps are available. Only then schedule a controlled pilot.

## Current validation and gaps

The audit did not validate Render, Neon, Vercel, OAuth, Judge0, CORS, migrations, shutdown behavior, monitoring, backups, or recovery against staging services. The student capacity target still requires a staged load test.

**Current recommendation: NO-GO for student production traffic.**
