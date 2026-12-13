# Phase 3 — Assessment Integrity Audit

**Audit date:** 2026-11-08  
**Reviewed revision:** `d5cf12a1129ba322525d90ca5558c1fe7260e1b5` (`hardening/deployable-8-of-10`)  
**Method:** Static source and test inspection only. No application code was changed and no tests were run during this audit.  
**Data boundary:** No production credentials or student records were accessed.

## Executive assessment

**Integrity score: 3/10. Recommendation: NO-GO for high-stakes/live assessment use until P0/P1 findings below are remediated and browser plus PostgreSQL regression tests pass.** Score reflects source-visible weaknesses in answer secrecy, fallback/submission UX, coding assessment evaluation and session lifecycle; it is not a production penetration test or load result.

Positive controls exist: the assessment API is mounted behind API-key and JWT dependencies; candidate identity/session ownership is checked on the main candidate routes; the candidate question sanitizer removes `correct_option`, `answer`, and `explanation`; admin views and the monitoring WebSocket require administrator authorization; the PostgreSQL submit path locks the session row and changes state with a conditional update; code assessment marks ignore browser-supplied pass counts. The current PostgreSQL CI evidence belongs to Phase 2.2 and does not verify the browser assessment flow, answer secrecy in the shipped bundle, timers, autosave races, or 120-candidate capacity.

## Findings

### P3-01 — Answer keys are shipped in the public frontend bundle

- **Severity:** Critical
- **File/function:** [`src/data/assessmentQuestions.ts`](../../src/data/assessmentQuestions.ts#L1) (`REACT_NATIVE_QUESTIONS`, other exported banks, `getNormalPlacementTestQuestions` at line 4630); [`src/pages/PlacementAssessment.tsx`](../../src/pages/PlacementAssessment.tsx#L1181) (`start` flow).
- **Actual behavior:** Source-controlled frontend assessment banks contain `correct_option` and explanations. `getNormalPlacementTestQuestions()` deep-copies and returns those records unchanged. The page imports and invokes it before attempting the server call, and retains it if the server call times out or fails.
- **Evidence:** Question records contain `correct_option` at `assessmentQuestions.ts:15` and explanation at line 16; generator at lines 4630–4646 returns selected records without stripping those fields; page calls generator at `PlacementAssessment.tsx:1181`. Server sanitizer at `backend/placement_assessment_system/api.py:1174–1183` only protects server-returned data and cannot remove secrets from the JavaScript asset.
- **Impact:** Any student can inspect the downloaded JS/source map or runtime object to reveal answer keys and explanations before answering. Random selection/shuffling does not protect a key bundled in the client.
- **Recommended fix:** Keep assessment answers exclusively server-side. Remove assessment answer-bearing banks from student-facing bundles; have the server supply sanitized question payloads. Make service failure fail closed for an official graded attempt, or expose an explicitly ungraded practice mode with separate labeling and storage.
- **Required regression test:** Build the production frontend and assert that assessment question IDs/answer keys are not present in public assets; browser test verifies no answer fields are reachable from the candidate page or API before finalization.

### P3-02 — Client fallback can present a result before authoritative persistence

- **Severity:** High
- **File/function:** [`src/pages/PlacementAssessment.tsx`](../../src/pages/PlacementAssessment.tsx#L1181) (`start`); same file lines 1458–1620 (`submitAssessment`); [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L1580) (`submit_test`), lines 2051–2052 (`submit_fixly_direct`).
- **Actual behavior:** Browser creates a `session_<roll>_<timestamp>` ID and local questions, then allows the assessment to proceed if `/start` times out/fails. At submit it immediately computes a local score and switches to the score screen; the backend request is fire-and-forget and only reconciles on a successful response. Failure is logged to console, with no candidate-visible retry/confirmation. The accompanying direct submission endpoint is admin-only, so the browser call at lines 1593–1617 cannot serve as the candidate persistence fallback. The normal student submit route rejects a session that was never inserted by `/start`.
- **Evidence:** Start fallback and warning: `PlacementAssessment.tsx:1181–1189, 1232–1235`; immediate local score/result before fetch: lines 1493–1524; asynchronous submit and console-only failure: lines 1540–1562; direct persistence endpoint requires `require_admin`: `api.py:2051–2052`.
- **Impact:** An unpersisted or unauthorized fallback attempt can look completed to the student; answers/results can be lost while the UI reports a score. This also activates the client-bundled answer keys in P3-01.
- **Recommended fix:** Do not mark an official attempt started until the server returns a persisted attempt ID. Treat final submission as a blocking, idempotent API operation; show success only after durable acknowledgment and keep a retryable pending state with server idempotency key/status lookup. Do not use the client-calculated score as a final result.
- **Required regression test:** Browser integration tests for start timeout, submit network failure, 4xx/5xx, retry, page refresh while pending, and success acknowledgment; assert there is no completed UI until server confirmation and exactly one stored submission.

### P3-03 — Autosave can race submission and overwrite completed answers

- **Severity:** High
- **File/function:** [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L1550) (`auto_save`); [`src/pages/PlacementAssessment.tsx`](../../src/pages/PlacementAssessment.tsx#L1243) (autosave effect).
- **Actual behavior:** Autosave reads session status, checks it is `started`, then updates answers by session ID only; the `UPDATE` has no `status='started'` predicate and does not lock the row. A concurrent submit can complete between the read and update, after which a stale autosave can update `answers` and `coding_submissions` on the completed session. Browser sends snapshots every 30 seconds (only if answers are non-empty), and merely logs request failure; there is no acknowledgment UI or flush-before-submit protocol.
- **Evidence:** Status read/check at `api.py:1552–1561`; update predicate at lines 1563–1575 only matches session ID. Frontend periodic snapshot at `PlacementAssessment.tsx:1243–1273`; failed request is only console logged.
- **Impact:** Post-submit answer state can diverge from the score/report derived during submit. A network interruption can also lose recent answers; simultaneous tabs use last-writer-wins snapshots.
- **Recommended fix:** Make autosave conditional on active state in the write itself and coordinate it with submission under the same row lock/transaction. Add monotonically increasing version/sequence numbers and reject stale snapshots; serialize client save/submit requests and display last durable save/pending status. Persist partial writes idempotently.
- **Required regression test:** PostgreSQL race test interleaves autosave after submit locks/commits and verifies completed answers remain immutable; concurrent tabs with ordered and stale versions; browser offline/reconnect coverage.

### P3-04 — Assessment expiry is enforced only on submission, without server auto-finalization

- **Severity:** High
- **File/function:** [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L1284) (`start_attempt`); lines 1427–1476 (`resume_attempt`); lines 1647–1660 (`submit_test` expiry); [`src/pages/PlacementAssessment.tsx`](../../src/pages/PlacementAssessment.tsx#L1307) (timer).
- **Actual behavior:** Server derives remaining time from DB `start_time` on start/resume and rejects a submission only after 7,200 seconds plus a 300-second grace period. Resume past expiry changes status to completed but does not score/record a final submission. Expired submit changes state to completed and returns 403 rather than automatically persisting the latest answers and score. The visible countdown is a browser interval and auto-submit is initiated from that client callback. There is no durable server timer worker shown in this route path.
- **Evidence:** Fixed 7,200-second duration and start-time calculation at `api.py:1320–1333`; resume updates only status at `1457–1460`; submit allows 300 seconds and then changes status/rejects at `1657–1660`; client countdown triggers `handleAutoSubmit` at `PlacementAssessment.tsx:1307–1321`.
- **Impact:** Browser suspension, lost tab, offline period, or failed auto-submit may leave an attempt started or expire it without a scored/submission record. Five-minute grace is an explicit post-deadline acceptance window. Changing the displayed browser countdown alone does not change the database clock, but it can affect whether the client initiates auto-submit.
- **Recommended fix:** Store authoritative `expires_at`/duration at session creation (including test-specific duration), enforce deadline atomically in all writes, and provide a server-side finalization/reconciliation process or deterministic expired-state retrieval. Define the grace policy explicitly. Do not let invalid timestamps silently reset to “now” in error branches.
- **Required regression test:** PostgreSQL/API tests for refresh, clock skew, frozen/suspended tab, late submit at boundary, after grace, expiration without browser, and repeated expiry finalization.

### P3-05 — Coding questions have no authoritative assessment grader

- **Severity:** High
- **File/function:** [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L61) (`_score_coding_submission`, called at lines 1694–1700); [`backend/app.py`](../../backend/app.py#L1955) (`run_user_code`), lines 2118–2235 (`submit_user_code`); [`src/pages/PlacementAssessment.tsx`](../../src/pages/PlacementAssessment.tsx#L1478) (payload construction).
- **Actual behavior:** The authoritative assessment scorer records an attempt but always returns zero marks and zero test counts; it deliberately ignores client `passed_cases`/`total_cases`. The separate `/api/code/run` and `/api/code/submit` endpoints execute submitted code but do not bind the result to the assessment session/submission transaction. Assessment payload marks may include client pass fields, but scoring discards them. The code run path fetches `questions.examples`, not a distinct hidden-test collection. General topic challenge UI locally appends `hidden_test_cases` before running them (`src/pages/TopicDetailPage.tsx:401–405`), which sends those cases to the browser execution service and exposes them to the client.
- **Evidence:** `_score_coding_submission` at `api.py:61–65`; assessment invocation/comment at lines 1694–1700; separate public API route definitions at `app.py:1955` and `2118`; DB fetch uses only `examples` at `app.py:1963–1978` and `2146–2150`; topic UI appends hidden cases at `TopicDetailPage.tsx:401–405`.
- **Impact:** Coding assessment currently cannot award valid code marks. Client-side hidden test cases in the topic challenge flow are inspectable. The separate code endpoint is not proof of session-owned or persisted assessment evaluation. Remote provider or sandbox results are not connected to an immutable attempt record.
- **Recommended fix:** Implement a session-bound grader with server-owned hidden tests and a strong isolation boundary (network/filesystem/process/resource limits), durable job/result idempotency, and explicit provider failure state. Do not expose hidden cases or expected output. Keep Python, Java, C++, and JavaScript support only where the executor reports a verified runtime and resource policy.
- **Required regression test:** Per-language trusted grading tests, forged result fields, hidden-case response/source-map inspection, malicious code isolation, time/memory exhaustion, provider timeout/unavailable/invalid response, retries, and exactly-once result persistence.

### P3-06 — Subjective assessment evaluation is not authoritative or reviewable end to end

- **Severity:** Medium
- **File/function:** [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L68) (`_score_scenario_submission`), lines 1738–1775 (`submit_test` result); [`backend/app.py`](../../backend/app.py#L886) (`evaluate_answer`).
- **Actual behavior:** Scenario marks are awarded by substring counts for explicitly configured `rubrics[].signals`; prose-only criteria return zero and `needs_manual_review=true`. The inspected assessment submission path does not enqueue or expose a reviewer workflow. `/api/evaluate` is a separate LLM endpoint that accepts `question_prompt`, `expected_solution`, and student answer from its request and returns only a boolean/explanation; its provider call is outside the parsing exception handler and it is not tied to the assessment session or score transaction.
- **Evidence:** Signal matching and zero/manual-review path at `api.py:68–113`; report includes `needs_manual_review` at lines 1768–1775; `/api/evaluate` input prompt/request handling at `app.py:886–931`.
- **Impact:** Text substring scoring can reward keyword stuffing and miss semantically equivalent responses. Manual-review records can remain permanently unreviewed. LLM output is not reproducible and is not currently a safe substitute for an assessment score; provider failure can raise an unhandled route exception.
- **Recommended fix:** Separate machine-checkable rubric scoring from human review, persist review status and reviewer decisions, version rubric/model prompts, record evaluation provenance, use structured output validation and bounded provider error handling, and do not expose expected answers or internal rubric data to candidates.
- **Required regression test:** Golden rubric examples including paraphrases/adversarial keyword stuffing, manual queue lifecycle and audit trail, provider timeout/malformed output, no score on evaluation failure, and candidate response redaction.

### P3-07 — Multi-tenant heartbeat records are selected by roll number alone

- **Severity:** Medium
- **File/function:** [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L2409) (`HeartbeatRequest`), lines 2417–2425 (`candidate_heartbeat`); [`backend/placement_assessment_system/multi_tenant_service.py`](../../backend/placement_assessment_system/multi_tenant_service.py#L617) (`heartbeat_candidate_session`), lines 624–647.
- **Actual behavior:** The API validates the JWT subject against the submitted roll number, but does not load the assessment session or verify that `session_id` belongs to that candidate and `test_id`. Service lookup and update use only `roll_number`; an existing candidate session can be overwritten with current question, violations, and `in_progress` status regardless of test ID/session ID. For a new record, values supplied by the candidate are inserted. Schema has no uniqueness constraint for candidate/test (`multi_tenant_service.py:73–85`).
- **Evidence:** Request allows caller-provided `test_id`, `session_id`, question index and violation count at `api.py:2409–2425`; service selects by roll alone (`multi_tenant_service.py:624–640`) and updates by roll alone (`632–635`).
- **Impact:** Candidate self-reported heartbeat/proctor state may be attached to a different or arbitrary test/session; race conditions can create duplicate records and monitors may show inaccurate state. This is not evidence of cross-candidate access, because the route checks roll identity.
- **Recommended fix:** Resolve session ownership and test membership from persisted records; derive test/roll/session identity from the authorized session where possible; validate fields/ranges server-side; enforce a unique `(test_id, roll_number)` or `(test_id, session_id)` constraint and use atomic upsert keyed by that identity.
- **Required regression test:** Cross-test/cross-session spoof attempts, duplicate concurrent heartbeat creates, server-derived identity assertions, and database uniqueness/upsert behavior.

### P3-08 — Assessment start can create multiple active attempts concurrently

- **Severity:** Medium
- **File/function:** [`backend/placement_assessment_system/api.py`](../../backend/placement_assessment_system/api.py#L1284) (`start_attempt`); [`backend/migrations/001_schema_improvements.sql`](../../backend/migrations/001_schema_improvements.sql#L92) (active-session index).
- **Actual behavior:** Start performs a `SELECT` for an active session and then independently inserts a new session. The migration creates a non-unique partial index on `(student_roll_number, status)` for `started`; it does not enforce one active attempt per candidate. Concurrent starts from multiple tabs/workers can both observe no session and insert distinct active attempts. A browser refresh on the normal persisted path finds/resumes an active attempt, but two starts racing are not protected by a database constraint/lock.
- **Evidence:** SELECT at `api.py:1303–1312`, INSERT at lines 1387–1407; migration index at `001_schema_improvements.sql:92–94` is explicitly `CREATE INDEX`, not unique.
- **Impact:** A candidate may obtain more than one live attempt with separate timers/answers and ambiguous final result. This also expands DB writes and proctor state under load.
- **Recommended fix:** Use an atomic start transaction: advisory lock or candidate-scoped row lock plus existing-active lookup and insert; add a partial unique index after duplicate preflight if the policy is one active attempt per candidate. Define how legacy duplicate sessions are handled without deleting them automatically.
- **Required regression test:** PostgreSQL concurrent API start requests across independent connections and workers; verify one active session and consistent resume ID.

## Control matrix

| Area | Audit conclusion |
|---|---|
| Main candidate authorization | Positive controls: JWT subject comparison and session ownership checks in main start/resume/autosave/submit/analytics routes. Regression tests exist in `backend/tests/test_security_audit.py`; this audit did not execute them. |
| Admin operations | Admin dependencies are visible on assessment management/list/export routes. Existing security tests cover student denial of admin endpoints. |
| Correct answers | Server responses sanitize keys, but frontend banks ship answer keys; overall secrecy fails. |
| WebSocket | `/ws/test-monitor/{test_id}` requires one bearer token offered with `learniverse.admin`, validates admin role before accept, and accepts only `learniverse.admin` subprotocol (`backend/app.py:353–379`). It fetches a fresh DB snapshot each second (`382–396`). Per-connection authorization is present; test-id-level tenant scoping and an authenticated WebSocket integration test were not found in the inspected assessment tests. |
| Timers | Server start time is authoritative for normal DB-backed sessions, with client display countdown. No server auto-finalization observed; 5-minute submission grace. |
| Autosave | Local browser copy plus 30-second full snapshots; server ownership/state read check exists but the update is not guarded against a concurrent completion. |
| Duplicate/concurrent submit | Phase 2 changes provide PostgreSQL row lock and conditional state update, with PostgreSQL integration tests in `test_db_reliability.py`. This is useful coverage but no audit-time execution. |
| Coding | Server-side remote execution exists for general code APIs, but assessment scorer is intentionally zero-mark and not connected to grader results. No 120-user assessment capacity evidence. |
| Subjective | Scenario rubric auto-marking is simple signal matching; prose-only items require manual review but no review queue was identified. `/api/evaluate` is separate and not assessment-session scoring. |

## Files inspected

- `backend/placement_assessment_system/api.py`
- `backend/placement_assessment_system/multi_tenant_service.py`
- `backend/app.py`
- `backend/migrations/001_schema_improvements.sql`
- `backend/tests/test_security_audit.py`
- `backend/tests/test_hardening_regressions.py`
- `backend/tests/test_db_reliability.py`
- `backend/tests/test_api.py`
- `backend/tests/load_test.py`, `backend/tests/verification_load_test.py`, `backend/tests/stress_code_run.py`
- `src/pages/PlacementAssessment.tsx`
- `src/data/assessmentQuestions.ts`
- `src/pages/TopicDetailPage.tsx`
- `src/test/ConversationBox.test.tsx`, `vitest.config.ts`, `package.json`
- `docs/audit/ASSESSMENT_INTEGRITY.md`
- `.github/workflows/ci.yml` and Phase 2.2 reports for existing CI context

## Verification limits

No test commands were executed for this source audit. The user-provided Phase 2.2 status is commit `d5cf12a1129ba322525d90ca5558c1fe7260e1b5`, GitHub Actions run `42474105281` SUCCESS; it is not Phase 3 browser/security/load evidence. Test names and assertions are described in the companion coverage report. The score is based on implementation inspection, not a live attack, database execution, or 120-user load test.
