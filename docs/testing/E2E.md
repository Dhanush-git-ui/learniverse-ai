# End-to-end exam test (Playwright)

`e2e/exam.spec.ts` drives one student through a whole exam in a real browser:

1. sign in with the development test sign-in,
2. start the standard placement exam (continuing without a camera, so the invigilator flag path is used),
3. answer a question,
4. wait for autosave to confirm the draft ("Draft saved."),
5. reload the page, start again and resume the same attempt — the reload left fullscreen, so the server records violation 1 / 3 and the student clicks "Resume in fullscreen" — and check the saved answer is still selected,
6. submit and see the result screen.

All data is synthetic: the roll number is a fresh `E2E…` value each run and the questions come from `backend/tests/fixtures/question_bank/`.

## Run it

```bash
npm ci
npx playwright install chromium      # once
npm run test:e2e
```

`playwright.config.ts` starts both servers for you (or reuses ones you already run on ports 8000 and 8080, outside CI):

- backend: `python -m uvicorn app:app --port 8000` in `backend/`, with `ENV=development`, `DATABASE_URL` empty, `PYTHON_DOTENV_DISABLED=true` (so `backend/.env` is never read), `QUESTION_BANK_DIR=tests/fixtures/question_bank` and `ENABLE_DEV_TEST_LOGIN=1`;
- frontend: `npx vite --port 8080` with `VITE_ENABLE_DEV_TEST_LOGIN=true`.

Set `PYTHON` if your Python is not on the path as `python`. The test writes its attempt to the local development store (`backend/modules/assessment/assessment_local.db`, ignored by git).

On failure, Playwright keeps a screenshot and a trace in `test-results/` (`npx playwright show-trace <trace.zip>`). In CI they are uploaded as the `playwright-report` artifact.

## The development test sign-in

Real sign-in needs a Google ID token, which an automated browser cannot get. `POST /api/auth/dev-login` (`backend/modules/identity/dev_login.py`) issues an ordinary student session instead. It answers 404 unless all of these hold:

- `ENV` is exactly `development` in the process environment (an unset `ENV` does not count),
- `ENABLE_DEV_TEST_LOGIN` is `1` or `true`,
- `DATABASE_URL` is empty (only the local development store can be used).

It accepts only roll numbers that start with `E2E`, so it cannot take over a real student's record. `backend/tests/test_dev_login.py` proves it is disabled with `ENV=production` (and staging, and an unset `ENV`) even with the flag set.

The button (`src/components/auth/DevTestLogin.tsx`) is shown only by the Vite dev server with `VITE_ENABLE_DEV_TEST_LOGIN=true`. Production builds drop it (`import.meta.env.DEV` is false), and CI checks that `dev-login` does not appear in `dist/`.

## CI

The `e2e-exam` job in `.github/workflows/ci.yml` installs the backend requirements, the npm packages and Chromium, then runs `npm run test:e2e`.
