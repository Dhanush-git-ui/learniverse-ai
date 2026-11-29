# Phase 3A P0 — CI Verification Report

## Outcome

**CI: FAILED. Phase 3A P0 is not CI-verified as fully passing.** The changes were pushed successfully, and GitHub Actions ran against the exact commit. The frontend build and focused backend job passed, but both PostgreSQL-backed backend jobs failed on concurrent submission idempotency.

## Commit and workflow

- Branch: `hardening/deployable-8-of-10`
- Commit: `a056f4fcab2936b48e4aa9ebaeb32875503a6844` — `fix: keep assessment answers server side`
- Remote ref verified at the same commit SHA.
- Workflow: **Learniverse AI CI Pipeline**, run **42479745906**, attempt 1, event `push`
- Run URL: https://github.com/Dhanush-git-ui/learniverse-ai/actions/runs/42479745906
- GitHub-reported head branch/SHA: `hardening/deployable-8-of-10` / `a056f4fcab2936b48e4aa9ebaeb32875503a6844`
- Final run result: **failure** (completed 2026-11-08 12:21:09 UTC)

## Job-by-job results

| Job | Result | Test/build evidence |
|---|---|---|
| Backend Compilation, Unit & Security Tests | **Passed** | Python `compileall` passed. Focused pytest command: **60 passed, 7 skipped** in 0.86s. The command did not explicitly list `test_phase3_p0.py`. |
| PostgreSQL Reliability & Migration Tests | **Failed** | Ephemeral GitHub Actions service ran PostgreSQL **15.19**. Pytest: **47 passed, 1 failed** in 1.39s. Failure: `tests/test_db_reliability.py::IsolatedPostgresReliabilityTests::test_concurrent_assessment_submission_route_commits_once`; assertion expected one committed submission but observed two (`AssertionError: 2 != 1`, at line 310). The following JUnit guard command did not run because pytest exited nonzero. |
| Full Backend Suite (with isolated PostgreSQL) | **Failed** | Pytest: **134 passed, 1 failed, 1 skipped** in 8.17s. It failed on the same concurrent route submission assertion. The suite command `pytest -q tests` discovers the six tests in `tests/test_phase3_p0.py`; all six are included among the passing tests (there were no other failures). The post-pytest JUnit guard did not run due to the failure. |
| Frontend Build & Type Validation | **Passed** | Lint completed with warnings, type check passed, frontend unit tests: **1 passed**, and Vite production build completed successfully (`✓ built in 6.63s`). |
| Deployment Configuration Validation | **Passed** | `docker compose -f docker-compose.prod.yml config --quiet` passed. |

Overall: **3 jobs passed, 2 jobs failed**. Pytest skip counts are reported per backend job above; GitHub also marked post-setup cleanup steps skipped after failed jobs. Those cleanup skips are not passing tests. The PostgreSQL containers were stopped and removed by job cleanup.

## P0 answer-key and asset checks

- The full backend test suite ran the six Phase 3A P0 tests in `backend/tests/test_phase3_p0.py`; the aggregate result shows them among the 134 passing tests. Those tests cover source/data separation, server-side template selection, ignoring client-injected answers, sanitizing candidate question payloads, and replay of an already stored result.
- The workflow did **not** run a dedicated fingerprint scan over generated production assets. The production build passed, but that does not independently prove the generated bundle contains no answer-bank fingerprints. **Generated-asset fingerprint verification: not executed in this workflow.**
- Therefore the source-level P0 leakage regression tests passed in CI, while the specific production-bundle fingerprint check remains **unverified**.

## PostgreSQL and transaction evidence

- Live integration used only the ephemeral PostgreSQL 15.19 service configured in GitHub Actions; no production database or credentials were used.
- The PostgreSQL integration suite executed 48 tests: 47 passed and one failed. The duplicate-submission route race is a real PostgreSQL-backed failure, not a mocked test.
- Job logs show the synthetic duplicate-data migration scenario raising the expected refusal error, and the migration's duplicate unique-key insert being rejected. The concurrent submission failure prevents treating assessment submission atomicity/idempotency as verified.
- The JUnit guard step did not execute in either PostgreSQL-backed job after pytest failed. Do not count it as passed.
- Connection interruption/recovery tests are part of the live reliability test file; the aggregate 47 passing integration tests indicate they passed in the focused job. The failing concurrent route test remains unresolved.

## Warnings and unverified checks

- Frontend lint completed with existing warnings (including explicit `any` and React hook dependency warnings); it did not fail the job.
- GitHub runner warned that the workflow actions currently target Node.js 20 and are being forced to Node.js 24.
- Full backend output included dependency deprecation/future warnings for Python 3.11, `google.generativeai`, and Pydantic's `.dict()`.
- Browser-based E2E: **not executed**; no browser E2E job is present in this workflow.
- Dedicated generated-asset answer-bank fingerprint check: **not executed**.
- 120-candidate load/capacity test: **not executed**.

## Working tree preservation

After pushing, the existing unrelated untracked files remained untouched:

- `.agents/New Text Document.txt`
- `PHASE3_ASSESSMENT_AUDIT.md`
- `PHASE3_TEST_COVERAGE.md`

This report is a new untracked file and was not staged or committed.

## Required follow-up

Fix the underlying concurrent submission route/state-transition race and add/retain PostgreSQL regression coverage. Then rerun both PostgreSQL CI jobs and verify the JUnit guard actually completes. Add an explicit generated-production-asset fingerprint check to CI before claiming that check passed. Phase 3 is not complete, and this CI result does not establish production readiness.
