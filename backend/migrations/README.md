# Database migrations

PostgreSQL schema changes, applied in order.

## How they run

`run_migration.py` runs automatically before the API starts (see `backend/Dockerfile` and
`render.staging.yaml`). It:

1. Applies the baseline schema, `modules/assessment/db_setup.sql`.
2. Applies every `0NN_*.sql` file in name order, skipping files with `rollback` in the name.
3. Records each applied file in the `_migrations` table, so each file runs once.

A lock (`pg_advisory_xact_lock`) stops two servers from migrating at the same time.

Run it by hand from `backend/`:

```bash
python migrations/run_migration.py          # everything not yet applied
python migrations/run_migration.py 021      # only files starting with 021
```

It reads `DATABASE_URL` from the environment or `backend/.env`.

## Adding a migration

1. Use the next number: `022_short_description.sql`.
2. Make it safe to run on a live database: `CREATE TABLE IF NOT EXISTS`,
   `ADD COLUMN IF NOT EXISTS`, and no data loss.
3. Add `022_rollback_short_description.sql` that undoes it. Rollbacks are never run
   automatically; apply one by hand with `psql` if you need to undo a release.
4. Never edit a migration that has already been applied anywhere. Add a new one instead.

`verify.sql` has spot-check queries you can run with `psql` after a migration.

## What each migration does

| File | Change |
|---|---|
| 001 | Indexes and extra columns on the exam tables (attempts, responses, sessions) |
| 002 | `fixly_test_submissions`, from the early company demo (see the note below) |
| 003 | Analytics tables |
| 004 | Admin question bank |
| 005 | One submission per assessment attempt |
| 006 | Assessment recovery (resume after disconnect) |
| 007 | MCQ attempt details |
| 008 | Scheduled trainer tests |
| 009 | Dashboard analytics summary |
| 010 | Proctoring token for assessments |
| 011 | Coding answer grades |
| 012 | Student identities and algorithm notes |
| 013 | Sign-in session lifecycle |
| 014 | Verified code-execution attempts |
| 015 | Where each coding submission came from |
| 016 | Outbox for submissions sent to the college portal, plus session indexes |
| 017 | Test registrations |
| 018 | Retakes granted by admins |
| 019 | Bulk results and feedback |
| 020 | Finishing an exam section early |
| 021 | AI interviews: rounds and sessions |
| 022 | SQL as a question type |
| 023 | Weekly cumulative tests |
| 024 | Student activity events |
| 025 | Indexes for live-test heartbeats |
| 026 | Activity log of admin changes to scheduled tests |
| 027 | AI interview plans: bank questions and topics to revisit |
| 028 | Placement readiness: settings versions, daily scores, targets, student evidence, staff interview marks |

Note: 002 dates from the early demo with sample companies. It stays because databases that
already applied it expect it to exist.
