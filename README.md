# Learniverse

A placement-preparation platform for engineering students at HITAM. Students learn DSA
topics with an AI tutor, practise coding in the browser, rehearse interviews with an AI
interviewer, and take the proctored placement test. The placement cell creates and
schedules tests, watches them live, and reviews results.

- **Frontend:** React + TypeScript + Vite + Tailwind, deployed on Vercel.
- **Backend:** Python + FastAPI, deployed on Render, with PostgreSQL (Neon).
- **AI:** Gemini or OpenRouter for the tutor and interviewer; ChromaDB for textbook retrieval.

## Where things are

```
learniverse-ai/
├── src/                React frontend: see src/README.md
│   ├── pages/          one file per route (App.tsx lists the routes)
│   ├── components/     UI grouped by feature: layout, home, conversation, practice,
│   │                   dashboard, coding, interview, admin, auth, brand, app, ui
│   ├── services/ utils/ hooks/ lib/   API calls and helpers
│   ├── data/ types/    static content and TypeScript types
│   └── test/           frontend tests (Vitest)
├── backend/            FastAPI server: see backend/README.md
│   ├── app.py          starts the API and mounts every module's routes
│   ├── modules/        features: identity, assessment, practice, interview,
│   │                   analytics, college_sync, admin
│   ├── services/       code_runner (runs student code) and ai_tutor (AI calls)
│   ├── migrations/     database schema changes, applied in order
│   ├── data/           question banks and topic content
│   ├── scripts/        operator scripts you run by hand
│   └── tests/          backend tests (pytest)
├── scripts/            repository tooling: see scripts/README.md
├── docs/               documentation: see docs/README.md
├── data-engine/astra/  separate tool for importing external datasets (not used by the app)
├── public/             static files served as-is (favicon, images)
└── .github/workflows/  CI: tests, type check, build and security checks
```

Config files at the root (`package.json`, `vite.config.ts`, `tsconfig*.json`,
`tailwind.config.ts`, `eslint.config.js`, `vercel.mjs`, ...) must stay there because the tools
look for them there.

## Run it locally

You need Node.js 18+, Python 3.11+, and a PostgreSQL connection string (a Neon `dev` branch
works well, so you never touch live data).

**Backend** (terminal 1):

```bash
cd backend
python -m venv venv
venv\Scripts\activate            # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
copy .env.example .env           # macOS/Linux: cp .env.example .env, then fill in the values
python -m uvicorn app:app --reload --port 8000
```

`backend/.env.example` lists every setting with a comment. The minimum is `DATABASE_URL`,
`API_SECRET_KEY`, `GOOGLE_CLIENT_ID`, and `GEMINI_API_KEY` or `OPENROUTER_API_KEY`.

**Frontend** (terminal 2, from the repository root):

```bash
npm install
npm run dev
```

Open http://localhost:8080. Calls to `/api` are forwarded to the backend on port 8000.

## Checks to run before you push

```bash
npm run type-check
npm test
npm run build
cd backend && python -m pytest -q
python scripts/ci/check_repository_layout.py
```

CI runs these (except the layout check) on pull requests and pushes to `main`.

## Read next

| If you want to... | Read |
|---|---|
| Understand how the parts fit together | [docs/architecture/SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md) |
| Know where a new file should go | [docs/architecture/REPOSITORY_STRUCTURE.md](docs/architecture/REPOSITORY_STRUCTURE.md) |
| Work on the backend | [backend/README.md](backend/README.md) |
| Work on the frontend | [src/README.md](src/README.md) |
| Change the look of the site | [docs/design/DESIGN.md](docs/design/DESIGN.md) |
| Deploy or configure production | [docs/deployment/](docs/deployment/) |
| Run an exam day | [docs/runbooks/EXAM_DAY_CHECKLIST.md](docs/runbooks/EXAM_DAY_CHECKLIST.md) |
| Contribute | [CONTRIBUTING.md](CONTRIBUTING.md) |

Never commit `.env` files, databases, student records or answer keys. The layout check and
the secret scan in CI fail if you do.
