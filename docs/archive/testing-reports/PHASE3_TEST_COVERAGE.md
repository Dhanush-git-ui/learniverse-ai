# Phase 3 — Assessment Test Coverage

**Reviewed revision:** `d5cf12a1129ba322525d90ca5558c1fe7260e1b5`  
**Review type:** Static inventory. Tests were not run in this audit.

## Existing coverage found

### Backend tests

- `backend/tests/test_security_audit.py`: candidate ownership checks for reset/session/autosave/submit/analytics/heartbeat; admin route denial; client-calculated direct score rejection; coding client-field scores ignored; student lookup data minimization; production DB fail-closed checks. Most route tests use `MagicMock` or FastAPI `TestClient` with synthetic data.
- `backend/tests/test_hardening_regressions.py`: scenario rubric scoring behavior; code-provider outage handling; direct submission failure behavior and other security regressions.
- `backend/tests/test_db_reliability.py`: opt-in PostgreSQL tests for commit/rollback/duplicate constraints; concurrent writes and state transition; route-level concurrent submissions; connection recovery; migration idempotency/rollback and duplicate refusal. This is relevant database evidence, but does not exercise browser timer/autosave/fallback or server-side code grading.
- `backend/tests/test_api.py`, `test_compiler_pipeline.py`, `test_compiler_and_harness.py`, `test_harness_class_solution.py`: general API and code execution behavior. These are not end-to-end assessment-session grader tests.
- `backend/tests/load_test.py`, `verification_load_test.py`, and `stress_code_run.py`: scripts named for load/stress verification. Source inventory does not establish a successful 120-candidate run or controlled production-like test environment; the assessment audit did not execute them.

### Frontend tests

- `src/test/ConversationBox.test.tsx` is the only discovered frontend test file. No assessment page/component tests were found for `PlacementAssessment.tsx`, the timer, autosave, resume, submit/retry, coding editor or result reconciliation.
- `package.json` defines `npm test` as `vitest run`; `vitest.config.ts` exists. No Playwright/Cypress configuration, browser E2E suite, or assessment E2E tests were found.

## Gaps by required behavior

| Requirement | Current coverage | Missing regression coverage |
|---|---|---|
| Correct-answer/hidden-case secrecy | Sanitizer is visible in source; no discovered asset scan/browser assertion | Production bundle scan for answer fields, API payload contract test, inspect browser state and network responses before submit; hidden tests must not be sent to client |
| Candidate ownership and admin authorization | Backend unit/API tests cover many principal paths | Test every assessment route including hint, multi-tenant candidate lookup, test-specific operations, exports, WebSocket scope; route inventory-based authorization test |
| Session start uniqueness | No dedicated atomic concurrent start test found | Concurrent `/start` requests using independent PostgreSQL connections and worker processes; assert one active attempt |
| Timer/expiry | No browser timer tests found | Reload, manipulated local clock, sleeping tab, background tab, deadline boundary, post-grace, missed auto-submit, server finalization and retrieval |
| Autosave | One unit test proves foreign session is not updated | Same-session save, status race, stale snapshot/version conflict, multiple tabs, disconnect/reconnect, offline local draft recovery, save acknowledgment and flush on submit |
| Submission retries/replay | PostgreSQL concurrency test covers duplicate route submissions at DB level | Browser retry after timeout/lost response, same idempotency key, response replay, post-completion write immutability and result screen behavior |
| Coding assessment | General compiler unit/integration tests; assessment scorer test verifies client result is ignored | Assessment-session-linked grader tests; per-language compilation/run; hidden case secrecy; provider timeout/error; isolation, resource caps, malformed output, idempotent persistence |
| Subjective answer scoring | Pure function tests verify prose-only not scored and explicit signals work | Semantic quality dataset, prompt injection, provider outage/invalid schema, reviewer workflow, provenance, candidate feedback redaction and appeals/corrections |
| WebSocket | Existing backend regression test requires admin JWT | Async WebSocket tests for student/expired/malformed token, token never echoed, unauthorized test tenant, disconnect and bounded polling/DB behavior |
| Concurrency/load | Scripted load tests exist but no verified 120-user result in evidence reviewed | Reproducible isolated PostgreSQL plus real HTTP app load test at target shape; measure DB pool, p95 latency, error rate, autosave contention and grading queue saturation. Do not infer 120-user capacity from unit tests. |
| Accessibility and UX failure states | No assessment frontend tests found | Keyboard/navigation, screen reader timer warning, visible offline/pending save, error recovery and no false success result |

## Suggested test layers

1. **Pure unit tests:** scoring and redaction helpers, policy boundary timestamps, versioned autosave conflict resolution, input bounds, language/runtime maps.
2. **Backend API tests:** JWT/role/ownership and every route response contract; direct endpoint error handling with provider faults.
3. **PostgreSQL integration tests:** one-active-attempt invariant, autosave-submit transaction interleavings, submission idempotency, final answers immutable, heartbeat unique upsert, expiry finalization.
4. **Frontend component tests:** start unavailable, countdown/resume, autosave status and retry, submit pending/error/success, no local official score before acknowledgment.
5. **Browser E2E:** actual browser plus isolated API/PostgreSQL; answer key not discoverable, refresh and reconnect recovery, duplicate/concurrent tabs, expired attempt and coding flow.
6. **Load test:** isolated staging-like environment with documented worker/instance counts, candidate workload mix and synthetic users; record environment and raw metrics. A `120` target requires an actual run; no capacity conclusion is made here.

## Exact recommended commands

Run from repository root. These commands were **not executed** during this audit.

```powershell
# Backend unit/security tests (no live PostgreSQL integration)
python -m pytest backend/tests/test_security_audit.py backend/tests/test_hardening_regressions.py backend/tests/test_api.py -q --timeout=60

# Focused PostgreSQL integration tests: use only a newly created disposable local DB.
# Set TEST_POSTGRES_URL to that isolated DB and RUN_POSTGRES_INTEGRATION=1.
$env:RUN_POSTGRES_INTEGRATION='1'
python -m pytest backend/tests/test_db_reliability.py -q --timeout=120

# Frontend component tests
npm test -- --reporter=default

# Frontend type check and production build (bundle answer-key review is separate)
npm run type-check
npm run build

# After E2E infrastructure is added, execute the dedicated assessment E2E suite
npx playwright test tests/e2e/assessment

# After designing an isolated deployment-like load fixture, execute the scripted load test.
# First inspect its base URL, credentials, synthetic roster and cleanup behavior.
python backend/tests/verification_load_test.py
```

`--timeout` requires the pytest-timeout plugin; check the project environment before using it. If absent, use the CI job timeout and a process-level timeout wrapper rather than installing a dependency implicitly. Do not point any test URL at production `DATABASE_URL`. The current pytest PostgreSQL guard specifically requires a test URL distinct from `DATABASE_URL` (`test_db_reliability.py:96–128`).

## Execution status

- Tests run in this audit: **0**.
- Pass/fail/skip counts for this audit: **not applicable** (inspection only).
- Existing Phase 2.2 CI result supplied by the user: run `42474105281`, SUCCESS; not evidence for Phase 3 UI, hidden-test secrecy, scoring, WebSocket tenant scoping, or 120-user concurrency.
- For the full test inventory, see the table above and the [assessment integrity audit](../audit/PHASE3_ASSESSMENT_AUDIT.md).
