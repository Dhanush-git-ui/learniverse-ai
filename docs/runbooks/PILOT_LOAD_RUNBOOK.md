# Staging pilot and capacity runbook

Run only against an isolated staging deployment restored from a recent backup. The pilot is a sequence of measured steps, not a single jump to the expected peak.

## Before the pilot

- Complete [the staging browser journey checklist](STAGING_JOURNEY_CHECKLIST.md).
- Create disposable staging student accounts and bearer tokens. Keep the token CSV outside Git and restrict file permissions.
- Set `STAGING_BASE_URL` to the staging origin and `STAGING_TEST_USERS_FILE` to a CSV with `roll_number,bearer_token` columns.
- Confirm database, API, and Judge0 monitoring is available. Agree on abort thresholds for error rate, p95 latency, database saturation, and compiler queue depth.
- Establish the expected synchronized cohort size with the team. This checkout does not specify the target peak.

## Step sequence

Run `python backend/tests/staging_pilot_load.py --levels 1,5,10,20` and increase only after reviewing each stage. Use the cohort’s expected peak as the final step, never exceeding the number of test accounts. The script is intentionally guarded to reject production hosts.

At every stage, capture:

- sign-in latency and failures from the browser checklist on the same shared network;
- start, acknowledged autosave, resume, and final-submit p50/p95/p99 latency;
- successful and failed compiler runs by each enabled language;
- final-submit burst latency and duplicate retry response consistency;
- API error rate, database connection/pool utilization, queue depth, and worker CPU/memory;
- database result-row counts for the disposable attempts after the run.

## Stop and advance rules

- Stop on any lost acknowledged draft, duplicate durable result, score disagreement, unexplained 4xx/5xx increase, or provider outage.
- Do not advance when error rate or p95 latency exceeds the thresholds agreed before the run, or when database/compiler headroom is exhausted.
- Repeat a failed step after correcting the cause; retain sanitized metrics and the exact build/config revision.
- Advance to a small real cohort only after every accepted submission has one durable result, scorecards reconcile, and measured peak load retains agreed headroom.

## Current run status

No staging origin, disposable staging accounts/tokens, restored backup, or expected peak was supplied in this checkout. The load script and browser checklist are repeatable procedures; no staging or production load has been generated from this workstation.
