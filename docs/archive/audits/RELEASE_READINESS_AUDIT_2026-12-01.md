# Learniverse AI release readiness audit

**Verdict — NO-GO for production.** The audited tree contains student identity data in a tracked database. An application-response workbook is also reachable in the local history of the tracked remote branch. The frontend lint gate fails, the release benchmarks fail to exercise authenticated assessment traffic, and production compiler and retrieval paths remain uncertified.

**Scope.** December 1, 2026. The baseline was commit `daef4c1` plus the current uncommitted coding-grading changes and migration 011. Application tests used a disposable copy that excluded dotenv files, the tracked database, and response archives. The database and workbook were inspected locally for structure and aggregate counts only. Production requests were limited to three credential-free public GETs. The audit made no application source edits, production writes, or Git history changes. The verification ledger and raw evidence paths appear below.

## Gate 6 Subsystem scorecard

Scores reflect what was demonstrated and the remaining release risk.

| Subsystem | Score | Evidence and limits |
| --- | ---: | --- |
| Auth and RBAC | 7/10 | The synthetic admin logged in through bcrypt, the JWT claims matched, and throttling returned 429. Production without a database failed during startup. The live Google identity flow and exhaustive cross-user matrix remain open. |
| Assessment integrity and proctoring | 8/10 | Chromium exercised fullscreen recovery, offline event delivery, the duplicate-tab lock, third-strike disqualification, a public sample, and final coding marks. The judge was simulated. |
| Migrations and database reliability | 8/10 | PostgreSQL 15.20 passed fresh and legacy checks, the seven-column readiness matrix, and all nine required JUnit cases. The authenticated high-load envelope and production migration state remain open. |
| Code execution | 4/10 | Offline comparator, harness, and fallback tests ran. The benchmark mostly exercised HTTP rate limiting. The deployed Judge0 path and all four language runtimes remain unverified. |
| Student dashboard | 6/10 | Desktop authentication and rendering passed. Public desktop and mobile routes showed no measured overflow. Lint failed in the dashboard component. Sign-out cleared all seven persisted keys after reload. The PDF and full populated-field reconciliation remain open. |
| RAG and topics | 3/10 | All 10 exposed topic pages had practice content. The configured local Chroma collection was absent and RAG loaded zero questions across all 21 accepted names. |
| Admin question bank and scheduled tests | 7/10 | Existing SQLite tests exercised workbook repair, publishing, the IST schedule, and deadline finalization. The browser checked both admin entry points. Full browser publishing, live monitor updates, and CDC export remain open. |
| Infrastructure and CI | 4/10 | TypeScript, the Vite build, and the protected-content scan passed. Lint, the Windows clean install, the Compose command, and authenticated load evidence are release gaps. |
| Astra engine | 7/10 | The default test invocation failed to import the engine. The dedicated interpreter with the engine module path set passed 11 synthetic tests. |

## P0 release blockers

1. **Student identity data is in tracked artifacts and Git history.** Read-only aggregate queries on `backend/placement_assessment_system/assessment_local.db` found 17 sessions with populated student name and roll fields, seven submissions with populated name and roll fields, and 74 roster rows with populated name, roll, and email fields. `PRAGMA quick_check` returned `ok`. The response-workbook addition is an ancestor of local `origin/main`, even though the file is ignored in the current tree. The ignored workbook has 75 worksheet rows including its header. Its Git blob matches the historical file. Release requires owner-led privacy triage, sanitized fixtures and exports, and an approved decision on the historical copies. No record contents were copied into this report.
2. **The mandatory lint gate fails.** ESLint reported 3 errors and 101 warnings across 142 files. The errors are `no-extra-boolean-cast` at `src/pages/StudentDashboard.tsx:822`, `:887`, and `:980`. Remove the redundant casts and rerun lint, the frontend tests, and the build.
3. **Authenticated load and deployed judge verification are missing.** `backend/tests/load_test.py:78` produced 120 unauthorized start responses and two unauthorized submit responses. `backend/tests/verification_load_test.py:37` produced 531 unauthorized responses across eight levels. Both commands exited 0. The scripts use the older service-key request contract and never reach authenticated attempt processing in this run. The compiler benchmark measured a rate limiter and did not verify any grading payload. Update the test clients for the current session contract, make failed assertions exit nonzero, and record successful starts, pool usage, and single-result finalization on isolated data. Certify the intended deployed judge before opening a drive.


## P1 functional and deployment risks

| Finding | Evidence and remediation |
| --- | --- |
| RAG corpus unavailable and question key drift | The current local Chroma metadata contains no `dsa_books` collection, and `check_rag.py` exited on an absent collection. Ingestion and query code name different embedding models at `backend/scraper/create_embeddings.py:6` and `backend/rag/retriever.py:42`. Rebuild and validate a compatible index. `backend/rag/rag_pipeline.py:24` looks for `questions`, while the packs provide `mcqs` and `coding_problems`. Reconcile the schema and demonstrate retrieval plus grounded answers. |
| Judge0 proxy configuration diverges | `nginx.conf:41` points to the API and worker containers on port `3000`. `docker-compose.prod.yml:60` exposes the API on `2358` and its health check also uses `2358`. Verify the actual deployed topology, route HTTP to the supported API listener, and prove production sandbox behavior with all four supported languages. |
| Practice harness verdict contract lacks server-side completeness checks | The path at `backend/app.py:2172` derives success from `all(...)` over decoded runner entries without asserting a nonempty result set or the expected case count. Review the submission path for the same trust boundary. Validate the count and identifiers and compare output against server-owned expectations. Placement grading uses its separate server-side comparison path. |
| Clean Windows install failed | A new Python 3.13 virtual environment could not build `chroma-hnswlib 0.7.6` without Microsoft C++ Build Tools. The pre-existing audit interpreter had ChromaDB 1.5.9, cryptography 46.0.7 and pytest 9.0.3, outside the manifest ranges. `bcrypt` is imported directly at `backend/auth_api.py:155` and resolved transitively as 5.0.0 in the dry run. Declare it directly and verify dependency closure in the supported CI and deployment images. |
| Admin monitor defaults to an absent drive on clean data | Opening the authenticated admin landing surface on fresh SQLite caused HTTP 404 for its default live monitor request while the page continued rendering. Gate the default monitor request on a catalog entry or show an explicit empty state. See `src/pages/PlacementAssessment.tsx:792`, `:892`, and `browser.json`. |
| Public backend readiness unresolved | The configured Vercel landing page returned 200. Both read-only Render health and readiness GETs timed out after 18 seconds. These observations identify availability from the audit host at the time of the checks. They do not identify the deployed commit or establish a service outage. |
| Dangling API topic aliases | All 21 allowed names returned HTTP 200. `Graph`, `Red-Black Tree`, `Searching`, and `Sorting` returned placeholder content. All 10 UI topic names returned populated MCQs and coding questions. Map or retire the placeholder aliases in `backend/app.py:890` and `:1031`. |

## P2 debt and cleanup

- Astra uses bare sibling imports at `data-engine/astra/main.py:13` while the modules live under `astra_engine/`. Its default test bootstrap adds only the parent at `data-engine/astra/tests/conftest.py:4`. Preserve the 11 passing synthetic tests while packaging the imports and declaring the development test dependencies.
- Separate a linter test from network, rate limiting, and raw compiler capacity tests. Keep purpose-built tests for mounted APIs. The legacy routers `auth_service`, `institutional_api`, `problems_dashboard_api`, and `top_100_problems_api` are absent from the active inclusion list at `backend/app.py:344–356`. Direct router tests do not establish deployed route parity.
- Make the Chroma health diagnostic return collection metadata and a clear missing-index status. `backend/check_rag.py:7` assumes a collection exists and later prints excerpts. Keep provider deprecations and optional-runtime versions visible in CI.

## Historical findings reconciliation

Numbers refer to row order in `docs/audit/findings/security_findings.json`. The historical statuses were not edited.

| Rows | Status on this tree |
| --- | --- |
| 1 | Current tracked dotenv files are examples. No path history for the checked non-example dotenv paths was found in local refs. Historical credential exposure and rotation remain unverified. The separate PII artifact findings above are confirmed. |
| 2–4 | The production local-execution fallback is gated off. The raw runner has auth, throttle and payload-size checks, and missing service auth returned 503. These controls were checked in repository tests and the isolated production probe. A live sandbox exercise remains open. |
| 5 | Scoring and persistence controls were demonstrated through the assessment tests and Chromium run. Request-path schema initialization remains in `question_bank_admin.py:30`. The historical finding groups several unrelated claims, so it stays partially remediated. |
| 6–7 | RAG and provider handling remain open. The missing corpus and data-contract mismatch were reproduced. Live fallback and grounding remain unverified. |
| 8 | The server has type-aware comparison and the placement grader compares whitespace-normalized output. The practice verdict-completeness issue remains open. |
| 9–12 and 14–15 | Scraper filesystem handling, ingestion resource limits, collection replacement, diagnostic excerpt logging and chart CSS input provenance remain open or unverified. The audit did not execute a scraper or replace a corpus. |
| 13 | The cache now has a bounded in-memory fallback. Shared Redis behavior was not verified against a running Redis service. |
| 16 | Informational. No release decision depends on this historical renderer entry. |
| 17 | No tracked `dist/` or scraper virtualenv files were found. The Windows dependency install still failed. |

## Verification ledger

Python commands used the workspace virtual environment unless marked Astra or clean. The snapshot tests ran with `ENV=development`, `PYTHON_DOTENV_DISABLED=true`, and `DATABASE_URL=""`, with Python networking limited to loopback. The production fail-closed probe used `ENV=production` and explicitly empty `DATABASE_URL` and `API_SECRET_KEY`. PostgreSQL commands, where executed, used loopback databases with synthetic values. No credentials from the repository dotenv files entered the subprocess environment. The frontend used a synthetic public OAuth client ID and a private canary. The browser used a synthetic roster and signing key, a fake camera device, simulated Judge0, and disabled CDC dispatch. Google OAuth, Gemini, OpenRouter, remote Judge0, Piston, CDC, and Redis were not exercised live. Local Chroma was real and unseeded. Browser and scripted test statuses below distinguish test expectations from process exit codes.

### Gate 1 Secrets build and dependencies

| Command or check | Exit | Result |
| --- | ---: | --- |
| `git status --short --branch`, `git ls-files`, `git log --all --diff-filter=A`, `git merge-base --is-ancestor 227b803 origin/main`, SQLite read-only aggregate and integrity checks | 0 | WIP preserved, SQLite integrity passed, identity data present, workbook addition reachable. |
| `npm ci --no-audit --no-fund` | 0 | 536 packages installed in the audit copy. |
| `npm run lint -- --format json` | 1 | 3 errors, 101 warnings. |
| `npm run type-check` | 0 | Strict TypeScript passed. |
| `npm test -- --reporter=default --reporter=junit --outputFile=<evidence>/vitest.xml` | 0 | 20 passed, 0 failed, 0 skipped, 0 errors across 7 suites. |
| `npm run build` | 0 | Production assets emitted. Vite warned about chunks larger than 500 kB. |
| `python scripts/check_assessment_asset_fingerprints.py --assets-dir dist` | 0 | 51 text assets, zero protected matches. |
| `python <tools>/audit_bundle.py <original-checkout>` | 0 | 14,799 protected markers and 2,167 broader markers. Zero matches or bundled server canary. Public OAuth canary present. Three private roster, feedback and submission JSON files were excluded from the broader scan. |
| `python -m compileall -q backend data-engine/astra` | 0 | No Python compile errors. |
| `python -m pip check` | 1 | 4 conflicts in the pre-existing interpreter involving protobuf or Pillow. |
| `python -m venv clean-env`, then `clean-env/Scripts/python.exe -m pip install --no-input --disable-pip-version-check --index-url https://pypi.org/simple -r checkout/backend/requirements.txt` | 1 | Environment creation succeeded. Installation failed building `chroma-hnswlib`. |
| `clean-env/Scripts/python.exe -m pip install --dry-run --ignore-installed --no-input --disable-pip-version-check --index-url https://pypi.org/simple --report evidence/requirements-resolution.json -r checkout/backend/requirements.txt` | 0 | 126 resolved distributions, including transitive bcrypt 5.0.0. |
### Gate 2 PostgreSQL migration readiness and concurrency

| Command or check | Exit | Result |
| --- | ---: | --- |
| `npm install --no-audit --no-fund embedded-postgres@15.19.0-beta.19 playwright-core` and `node <tools>/audit_services.mjs <python> postgres` | 0, 1 | npm installed 18 packages. Windows Application Control blocked the embedded `plpgsql.dll` before SQL could run. |
| Vendor archive `curl.exe --fail --silent --show-error --location --max-time 100 <EDB ZIP> --output pg15-vendor.zip`, then `--continue-at - --max-time 120`, `Get-FileHash -Algorithm SHA256`, `Expand-Archive`, and `postgres.exe --version` | 28, 0 | First download timed out. Resume and vendor checksum passed. The archive supplied PostgreSQL 15.20. No system policy changes were made. |
| `<python> <tools>/audit_vendor_postgres.py` and `<python> <tools>/audit_vendor_attach.py` | Startup harness incomplete, attach 1 | The vendor server initialized and bound to loopback. The attach driver verified its version and disposable data directory. The attach exit 1 came from the first custom matrix run. |
| Backend `python migrations/run_migration.py`, repeated with the same fresh database | 0, 0 | Applied `db_setup.sql` and 001–011. Second run had no pending migrations. |
| Backend `python migrations/run_migration.py 003` | 0 | Applied `db_setup.sql` plus 003 before inserting synthetic legacy fixtures. |
| Backend `python <tools>/audit_database.py`, three matrix runs with the fresh and legacy loopback databases | 1, 1, 0 | First two exits were temporary harness transaction errors. Final run verified duplicate refusal with both rows preserved, synthetic deduplication, 005–011 resume, 006 UUID and timestamp preservation, 005 rollback preserving the surviving grade, and readiness 503 for each missing column followed by 200 after restoration. |
| `backend/scripts/assess_question_bank_damage.sql` through the PostgreSQL matrix and aggregate-only SQLite comparison | 0 | Exact SQL ran read-only against PostgreSQL and reported zero flags with zero seeded question rows. The tracked SQLite comparison scanned a database with 2,058 questions, zero exact `Approved` rows and zero matched legacy placeholders. Neither result represents production data. |
| Backend `python -m pytest -v tests/test_db_reliability.py tests/test_security_audit.py --junitxml=<evidence>/postgres-integration.xml` with `RUN_POSTGRES_INTEGRATION=1` | 0 | 60 passed, 0 failed, 0 skipped, 0 errors, plus 18 passing subtests. |
| Backend `python scripts/check_postgres_junit.py <evidence>/postgres-integration.xml` | 0 | All 9 required cases ran and passed. |
| Vendor `pg_ctl.exe -D <disposable-cluster> -m fast -t 15 stop` | 0 | The loopback test server shut down after verification. |

The SQLite scheduled-schema regression in `backend/tests/test_scheduled_trainer_tests.py:218` dropped four fixture tables and exercised the audiences, published-tests, and expiry entry points. The audit did not independently reset every requested caller or validate the stated table and index totals.

### Gate 3 Authentication and assessment integrity

| Command or check | Exit | Result |
| --- | ---: | --- |
| Backend `python -m pytest -v tests --junitxml=../../evidence/backend-offline.xml` | 0 | 156 passed, 0 failed, 15 skipped, 0 errors, plus 39 passing subtests. Skips comprise 14 PostgreSQL-dependent tests and the Brotli test. |
| Backend `python <tools>/audit_production.py` | 0 | With empty DB URL, startup raised RuntimeError and readiness returned 503. Health returned 200. A protected topic endpoint returned 503 with an empty service key. |

### Gate 4 RAG topics dashboard and infrastructure

| Command or check | Exit | Result |
| --- | ---: | --- |
| Backend `python check_rag.py` | 1 | Chroma `NotFoundError` for `dsa_books`. |
| Backend `python <tools>/audit_topics.py` | 0 | 21/21 HTTP 200, 10/10 populated UI topics, four placeholder aliases, zero RAG question payloads, and health 200. |
| `docker compose -f docker-compose.prod.yml config --quiet` | 1 | Docker CLI unavailable. The port comparison was static. |
| Astra `python -m pytest -v --junitxml=../../../evidence/astra.xml` | 2 | 0 passed, 0 failed, 0 skipped, 1 collection error. Bare `client` import failed. |
| Astra dedicated interpreter, `PYTHONPATH=<checkout>/data-engine/astra/astra_engine;<tools>`, `-m pytest -v --junitxml=../../../evidence/astra-corrected.xml` | 0 | 11 passed, 0 failed, 0 skipped, 0 errors. Synthetic fixtures only. |
### Gate 5 Load and Chromium

| Command or check | Exit | Result |
| --- | ---: | --- |
| Backend `python tests/load_test.py` | 0 | 0/120 starts, 0/2 submit responses accepted. All 122 HTTP 401. |
| Backend `python tests/verification_load_test.py` | 0 | 0/531 accepted, all HTTP 401. |
| Backend `python tests/stress_code_run.py` | 0 | At 80 clients, 6 HTTP 200 and 74 HTTP 429. At 120 clients, all HTTP 429. The script does not validate successful compiler payloads. |
| `node <tools>/audit_services.mjs <python> browser-sqlite` | 1, 1 | Initial run 15 passed and 2 failed due to the audit server's root route. After the audit route was corrected, the combined run had 20 passed and 1 failed camera-denial assertion while the browser auto-grant flag was active. Zero page exceptions, zero recorded console warnings and zero measured overflows. One unexpected admin HTTP 404. |
| `node <tools>/audit_services.mjs <python> browser-camera` | 0 | 1 passed, 0 failed. Browser permission state was denied, and the application blocked entry. Auto-grant flag removed for this independent run. |
| `node <tools>/audit_services.mjs <python> browser-dashboard` | 0 | 1 passed, 0 failed. All seven keys cleared and stayed cleared after reload. Both dashboard endpoints and published tests returned 200. Top-level response keys were recorded. |
| `curl.exe -q --silent --show-error --max-time 18 --output NUL --write-out '%{http_code}' <public URL>`, one per configured public route | 0, 28, 28 | Vercel landing 200. Both Render GETs timed out with no HTTP response. |

The comparison scans fingerprint normalized text at a minimum of 72 characters. Common short tokens cannot support the same provenance claim. Raw local evidence is under `C:/Users/dhanu/AppData/Local/Temp/learniverse-release-audit-20261201-7c52e3/evidence`. The `.json` entries retain command lines, directories, elapsed times, exit statuses and sanitized selected environment fields. The JUnit files retain raw pytest and Vitest counts. The browser reports separate viewport smoke checks, workflow assertions, and captured application responses. The PostgreSQL distribution and checksum came from the [EDB PostgreSQL binary archive](https://www.enterprisedb.com/download-postgresql-binaries).

## Coverage still required for GO

- Resolve the repository data exposure with the owner, obtain a reproducible clean build, and make all mandatory lint and database gates green on the release commit. Verify the skipped Brotli case with the declared runtime and review production migration state through the authorized deployment process.
- Run the official load scenarios with current authentication and valid attempt sessions. Record effective throughput, queue saturation, connection release, one final result per session, and the project's target latency on isolated data.
- Verify actual Google OAuth, Judge0 and all supported languages, the populated and model-compatible Chroma corpus, OpenRouter and Gemini failure behavior, Redis, and both deployed hosts. Retest the admin default monitor and validate Compose in the target deployment environment.
- Complete the unverified browser workflows. These include the full scheduler and analytics walkthrough, dashboard PDF and populated activity views, practice genealogy and code interactions, and realistic webcam and mobile exam behavior. The audited camera was synthetic and the mobile run was a viewport smoke check. Existing defensive tests and static review establish partial coverage of ownership, workbook validation, grade isolation, and RAG input handling. Exploit execution and the requested live attack-payload and malicious workbook matrix are outside the executed coverage.
