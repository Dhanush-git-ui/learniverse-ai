# Environment variables

Copy `backend/.env.example` for local development. Production values belong in Render/Vercel secret settings, not source files. Never prefix backend-only secrets with `VITE_`.

| Variable | Required | Purpose |
|---|---|---|
| `ENV` | Yes | Use `production` in Render; controls development-only behavior. |
| `API_SECRET_KEY` | Yes | Strong random backend API/JWT signing key; rotate any old key and expect existing tokens to expire/become invalid after rotation. |
| `DATABASE_URL` | Yes in production | PostgreSQL connection string (Neon or provisioned PostgreSQL). |
| `DB_POOL_MIN_CONNS`, `DB_POOL_MAX_CONNS` | Optional | One shared pool per backend worker; defaults are min 1 / max 10, capped at min 5 / max 20. Budget max × workers × instances against provider limits. |
| `GOOGLE_CLIENT_ID` | Yes for Google sign-in | OAuth client ID accepted by backend token verification. |
| `VITE_GOOGLE_CLIENT_ID` | Yes for Google sign-in UI | Public Google Identity Services client ID; it is not a secret and must match backend configuration. |
| `ADMIN_EMAILS` | Optional for admins with Google and password access | Comma-separated exact email addresses. Password sign-in also requires a configured password hash. |
| `ADMIN_GOOGLE_ONLY_EMAILS` | Optional for Google-only admins | Comma-separated exact email addresses authorized as administrators after Google verification. Entries are excluded from password sign-in even if listed in another admin setting. |
| `ADMIN_USERNAMES`, `ADMIN_PASSWORD_HASH` | Optional for password admins | Explicit username allowlist and bcrypt hash(es), comma-separated. No default admin account exists. |
| `DEMO_STUDENT_USERNAMES`, `DEMO_STUDENT_PASSWORD_HASH` | Optional | Demo student username(s) and bcrypt hash for password sign-in on the student login. Leave empty to turn it off. |
| `QUESTION_BANK_DIR` | Yes | Folder that holds the private question banks (answer keys, hidden coding tests). Not in Git; see `QUESTION_BANKS.md`. `/readiness` returns 503 while the files exams need are missing. |
| `STUDENT_ROSTER_PATH` | Yes for student access | Path to the privately provisioned roster JSON file. Keep it out of Git and frontend assets; missing/unreadable roster intentionally rejects student login. |
| `GEMINI_API_KEY` | Yes for RAG retrieval | Google Gemini embedding API credential. |
| `OPENROUTER_API_KEY` | Yes for AI generation | OpenRouter credential; separate from Gemini. |
| `OPENROUTER_MODEL_NAME` | Optional | OpenRouter model identifier. |
| `JUDGE0_URL`, `JUDGE0_API_KEY` | Yes for code execution | Authenticated Judge0 endpoint and token. Self-hosted Judge0 should use its `X-Auth-Token`; RapidAPI mode uses its provider headers. |
| `PISTON_FALLBACK_ENABLED` | Optional, default false | Explicitly opt into Piston if its remote isolation and data handling are approved. |
| `ALLOW_LOCAL_EXECUTION` | No in production | Must remain `false`; do not execute student code in the API process. |
| `CODE_EXECUTION_SEMAPHORE_LIMIT` | Optional | Per-process execution concurrency cap. |
| `FRONTEND_URL` | Yes | Production frontend origin for CORS. |
| `REDIS_URL` | If required by chosen deployment | Redis service URL; usage/availability needs runtime validation. |
| `CDC_SYNC_ENABLED` | Optional, defaults to `false` | Set to `true` (with `CDC_API_SECRET_KEY`) to send results to the college portal. Keep `false` on staging. |
| `CDC_HITAM_URL`, `CDC_TRACKS_BACKEND_URL`, `CDC_HITAM_WEBHOOK_URL`, `CDC_API_SECRET_KEY` | If integration enabled | CDC service endpoints and webhook credential. |
| `CODE_EXECUTION_ENABLED`, `CODE_RUNNER_ISOLATION_VERIFIED` | Yes for code execution | Code runs only after the runner's isolation has been verified; see [CODE_EXECUTION.md](CODE_EXECUTION.md). |
| `GEMINI_INTERVIEW_MODEL` | Optional | Gemini model for AI interviews; the code has a default. |
| `INTERVIEW_AI_TIMEOUT_SECONDS`, `INTERVIEW_DAILY_LIMIT`, `INTERVIEW_AI_CONCURRENCY` | Optional | Interview AI timeout (default 12), practice interviews per student per day (5), and concurrent AI calls per worker (30). |
| `VITE_EXAM_API_ORIGIN` | Local development only | API origin that exam requests call directly, to try the production path locally. Production origins are listed in `src/utils/examApi.ts`; the site must also be in `FRONTEND_URL`. |
| `LEARNIVERSE_STAGING_API_URL` | For Vercel Preview API access | HTTPS origin of the isolated staging backend. Set it on Vercel's Preview environment or the staging custom environment. |

The bundled template contains names and safe placeholders only. Verify the effective names against the selected service’s settings before deployment.
