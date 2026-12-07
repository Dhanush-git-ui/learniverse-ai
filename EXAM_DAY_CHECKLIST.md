# Exam day checklist

## Before you deploy
- [ ] GitHub repository is private. Neon password, API_SECRET_KEY and the old RapidAPI key are replaced.
- [ ] In Neon, create a branch of the production database (your undo point). The start command below updates the database schema. Try it on a second branch first.
- [ ] Deploy backend AND frontend from the same branch. These changes sit on top of your unpushed Phase 1-3 work, so all of it goes live together.

## Render (backend)
Plan: Pro instance. Same region as the Neon database.

Start command:

    python migrations/run_migration.py && exec uvicorn app:app --host 0.0.0.0 --port "$PORT" --workers 2

Root directory: backend. The backend does NOT update the database by itself, so do not drop the first command.

Environment variables to add or check:

| Name | Value |
|---|---|
| DB_POOL_MAX_CONNS | 20 |
| DB_POOL_ACQUIRE_TIMEOUT | 10 |
| GOOGLE_LOGIN_RATE_LIMIT | 1500/minute |
| SCHEDULED_TEST_CODING_QUESTIONS | 1 (use 0 for aptitude only) |
| CODE_EXECUTION_ENABLED | true |
| CODE_RUNNER_ISOLATION_VERIFIED | true (your statement that code runs on an isolated judge; also turns on the practice compiler, which uses the same quota) |
| JUDGE0_URL | https://judge0-ce.p.rapidapi.com |
| JUDGE0_API_KEY | your current key |
| STUDENT_ROSTER_PATH | /etc/secrets/students_roster.json |

Add students_roster.json under Environment > Secret Files. It is not in Git, and without it students cannot take the test.

## Students
Make one sheet with the columns Roll Number, Name, Email, Academic Year, Department, Section. Then, in the backend folder:

    python scripts/prepare_students.py students.xlsx --out exam-data
    python scripts/import_student_cohorts.py exam-data/cohorts.json --apply

The second command writes to the database named by DATABASE_URL (backend/.env), so point it at the production database first. Run the migrations before it.
Students must sign in with their @hitam.org account.

## Create the test (after the settings above are live)
- Admin > upload the Excel file (Question, Option A-D, Correct Option), up to 500 rows.
- Coding questions are added automatically and are worth 10 marks each.
- A different question set for each batch.
- Results export (CSV) mixes all tests and has no test name. Use each test's own monitor for batch results, or note the batch times.
- With one coding question, some students get the Easy problem and others a Medium one, for the same marks. Decide if that is acceptable.
- Only 3 coding problems exist and they were in the public repository. Replace them if you can.
- Every student gets all the uploaded rows, so upload only what one student should answer.

## Judge0 quota
One coding question uses 5 runs per submission, plus 1 per "Run" click.
1,000 students = at least 5,000 runs. Your Pro plan includes 2,000 a day: confirm on RapidAPI that extra runs are charged and not blocked.

## Trial (Tuesday evening, 20-30 real students)
- [ ] Sign in with Google
- [ ] Start, answer, Run code, Submit code, finish
- [ ] Marks appear correctly in the admin monitor and export
- [ ] No 503 or "code runner busy" messages that do not clear
If anything here fails, use the fallback.

## Tell students
- **No copy, paste or save shortcuts (Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+S), even in the code editor.** Three violations of any kind disqualify.
- Press **Submit code** before finishing. Code that was only "Run" scores nothing.
- If the code runner says busy, wait a few seconds and press it again.

## Exam day
- Batches of 100-200, starting a minute or so apart.
- Sign in as admin BEFORE students arrive. Admin password login allows 5 tries a minute and may be shared by everyone behind one address.
- Keep one admin monitor, Render logs and the RapidAPI usage graph open.
- Do not deploy or change settings during a batch.
- Fallback ready: Google Form quiz with the same questions.
