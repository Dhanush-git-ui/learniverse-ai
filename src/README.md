# Frontend

React + TypeScript, built with Vite and styled with Tailwind. `main.tsx` mounts `App.tsx`,
which holds the router: start there to find which page serves a URL.

## Layout

```
src/
├── App.tsx            routes (each page is lazy-loaded)
├── main.tsx           entry point
├── index.css          global styles and design tokens (see docs/design/DESIGN.md)
├── pages/             one component per route
├── components/        UI used by the pages, grouped by feature (below)
├── services/          calls to the backend for topics, code runs and the question bank
├── utils/             helpers: sign-in token handling, exam rules, proctoring, interview API, ...
├── hooks/             React hooks (toast, mobile detection, speech for interviews)
├── lib/utils.ts       the `cn()` class-name helper
├── data/              static content: syllabus order, Top 100 problems and tutorials
├── types/             shared TypeScript types
└── test/              Vitest tests, one file per feature
```

## Pages (`pages/`)

| URL | Page | What it is |
|---|---|---|
| `/` | `Index.tsx` | Home page |
| `/topics`, `/topics/:slug` | `TopicsPage.tsx`, `TopicDetailPage.tsx` | Topic list and one topic (overview, AI chat, practice, coding) |
| `/top-100-codes` | `Top100Codes.tsx` | Coding practice with an editor and test runs |
| `/dashboard` | `StudentDashboard.tsx` | A student's assessments, progress and next steps |
| `/assessment` | `PlacementAssessment.tsx` | The proctored placement test, and the admin console with `?admin=true` |
| `/join/:testId` | `JoinTest.tsx` | Joining a scheduled test from a link |
| `/interview`, `/interview/round/:roundId` | `InterviewPage.tsx` | AI mock interviews |
| `/admin`, `/admin/assessments` | `AdminAssessmentHub.tsx` | Admin assessment hub |
| `/admin/interviews` | `AdminInterviews.tsx` | Scheduling interview rounds and reading reports |
| `/about`, `/how-it-works` | `AboutPage.tsx`, `HowItWorksPage.tsx` | Information pages |
| anything else | `NotFound.tsx` | 404 page |

## Components (`components/`)

| Folder | Contains |
|---|---|
| `layout/` | `Navbar`, `Footer`: on almost every page |
| `home/` | Home page sections and figures |
| `conversation/` | The AI tutor chat: message list, input, teacher and peer messages |
| `practice/` | Practice quiz results (`MCQSummaryScreen`) |
| `coding/` | Code editor workspace, output console, AI assistant panel |
| `dashboard/` | Student dashboard cards |
| `interview/` | Interview setup, room, report and navbar menu |
| `admin/` | Admin console pieces: test creator, question bank, monitors |
| `auth/` | The sign-in dialog |
| `brand/` | The Learniverse logo |
| `app/` | App-wide pieces such as the page loading state |
| `ui/` | Basic building blocks (button, dialog, input, ...) from shadcn/ui |

## Conventions

- Import with the `@/` alias (`@/components/layout/Navbar`), not long relative paths.
- Talk to the backend through `services/` or a `utils/*Api.ts` helper, never with raw `fetch`
  scattered through components; `utils/apiAuth.ts` adds the sign-in token.
- Put a new component in the folder of the feature it belongs to. Only shared basics go in `ui/`.
- Follow `docs/design/DESIGN.md` for colours, type and spacing.
- Add or update a test in `test/` for any change in behaviour. Run `npm test` and
  `npm run type-check` before pushing.
