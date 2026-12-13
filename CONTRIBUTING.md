# Contributing to Learniverse AI

## Before you start
Read [`docs/architecture/REPOSITORY_STRUCTURE.md`](docs/architecture/REPOSITORY_STRUCTURE.md). It says where each kind of file belongs.

## Workflow
1. Branch from `main`: `git switch -c <short-topic-name>`.
2. Make a small, focused change. Add or update tests with it.
3. Run the checks below before you push.
4. Open a pull request into `main`. All CI checks must be green before merging.

## Checks to run locally

Backend (from `backend/`):
```bash
ENV=development PYTHON_DOTENV_DISABLED=true API_SECRET_KEY=test-ci-secret-key-1234567890 \
  GEMINI_API_KEY=x OPENROUTER_API_KEY=x DATABASE_URL= pytest -q tests
```

Frontend (from the repository root):
```bash
npm run lint
npm run type-check
npm test
npm run build
```

Repository hygiene (from the repository root):
```bash
python3 scripts/ci/check_repository_layout.py
python3 scripts/ci/check_repository_secrets.py --base <full 40-character commit hash>
```

## Rules
- **No real student data** in the repository, tests or logs. Use synthetic data.
- **No secrets** (keys, tokens, passwords). Use environment variables or the host's secret files.
- **No local databases** (`*.db`, `*.sqlite3`).
- **Question banks hold answer keys.** Do not add new ones to git; load them from private storage.
- **Do not rewrite shared history** on `main`.
- Keep files in the folders described in the structure guide. The layout check in CI enforces the most important rules.

## Code style
- Frontend: TypeScript strict mode, ESLint clean (`npm run lint` must show no errors).
- Backend: type hints on new functions; keep route handlers thin and put logic in service modules.
- One concern per pull request. Do not mix a refactor with a behaviour change.
