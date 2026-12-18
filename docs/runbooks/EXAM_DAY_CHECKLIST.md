# Exam day checklist

## Before you deploy
- [ ] GitHub repository is private. Neon password, API_SECRET_KEY and the old RapidAPI key are replaced.
- [ ] In Neon, create a branch of the production database (your undo point). The start command below updates the database schema. Try it on a second branch first.
- [ ] Deploy backend AND frontend from the same branch. These changes include your Phase 1-3 work, so all of it goes live together.
- [ ] Pushing a branch does not update the live site. Set Render (Settings > Branch) and Vercel (production branch) to this branch, or merge it into the branch they use. A Vercel *preview* of this branch cannot reach your backend.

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
| SCHEDULED_TEST_CODING_QUESTIONS | 2 (every student gets both questions from GEC paper 1b) |
| CODE_EXECUTION_ENABLED | true |
| CODE_RUNNER_ISOLATION_VERIFIED | true (your statement that code runs on an isolated judge; also turns on the practice compiler, which uses the same quota) |
| JUDGE0_URL | https://judge0-ce.p.rapidapi.com |
| JUDGE0_API_KEY | your current key |
| STUDENT_ROSTER_PATH | /etc/secrets/students_roster.json |
| ADMIN_USERNAMES | must start with "admin", or the login screen treats it as a student |
| ADMIN_PASSWORD_HASH | bcrypt hash of a new admin password |

Add students_roster.json under Environment > Secret Files. It is not in Git, and without it students cannot take the test.

## Test for another college (link or QR code)
No student list, import or Google sign-in is needed.

1. Admin > upload the Excel file. In "Select students", tick **Students register with a link or QR code (for another college)**.
2. Set the start time, end time and Duration, then publish.
3. Copy the link or download the QR code from the success screen (later: My Assessments > **Link & QR**). Do this on your **live** website, or the link will point to the wrong place.
4. Students open it, enter name, email, roll number, branch, section and year, and start once the test is live.
5. Only the admin sees marks: open the test's monitor and press **Export CSV**.

Know before you share it:
- **Laptops or desktops only**, with a webcam, in Chrome or Edge. Phones cannot run the test, even though they can scan the QR code.
- Anyone who has the link can register while the test is live. Emails are not verified, so share it only with that college and compare the result sheet with their student list.
- **A student who closes the tab cannot get back in.** Their saved answers are submitted when their time ends. Reloading the page works: the first time is a warning, after that each reload counts as a violation.

## Students (only for HITAM students; skip for a link test)
Make one sheet with the columns Roll Number, Name, Email, Academic Year, Department, Section. Then, in the backend folder:

    python scripts/prepare_students.py students.xlsx --out exam-data
    python scripts/import_student_cohorts.py exam-data/cohorts.json --apply

The second command writes to the database named by DATABASE_URL (backend/.env), so point it at the production database first. Run the migrations before it.
Students must sign in with their @hitam.org account.

## Create the test (after the settings above are live)
- Admin > upload the Excel file (Question, Option A-D, Correct Option, and optionally Section), up to 500 rows.
- Coding questions are added automatically. All test cases must pass to earn the marks; there are no part marks.

### Settings for GEC paper 1b
Upload **GEC_Test_1b_sections.xlsx**, then check:

| Setting | Value |
|---|---|
| Marks per question | 1 |
| Marks lost per wrong answer | 0.25 |
| Marks per coding question | 20 (total 75; use 10 if coding should be 20 altogether) |
| Separate timer for each section | on |
| Quantitative / Logical / Verbal / Coding minutes | 25 / 15 / 10 / 25 (75) |
| Shuffle questions and options | both on |
| Start and end time | leave a margin, e.g. 10:00 to 11:30 |

- Sections run in order. Students cannot go back or move ahead early, and can submit only in the last section.
- **A student who starts late loses time from Coding.** With 10:00 to 11:30, everyone who starts by 10:15 gets the full 75 minutes.
- A different question set for each batch.
- To watch a test: Assessment Hub > My Assessments > **Monitor**. Uploaded tests do not appear under Drive Catalog.
- Results for one test: press **Export CSV** while its monitor is open (**View results** after the test ends). You get every assigned student with rank, marks for each section, coding marks, total, violations and Absent. Pressed on other tabs it downloads all tests together, without these columns.
- A student who closes the browser is submitted automatically when their time ends. Wait a few minutes after the window closes before downloading the final sheet.
- There is no button to give a disqualified or finished student another attempt.
- The coding questions and their hidden test cases are in backend/placement_assessment_system/assessment_coding_suite.json. Keep the repository private.
- Every student gets all the uploaded rows, so upload only what one student should answer.

## Judge0 quota
Each Submit Code uses 5 runs, and each "Run Sample" click uses 1.
250 students x 2 questions = at least 2,500 runs, more than the 2,000 a day in the Pro plan.
On the Judge0 CE pricing page, check the Pro column: "+ $..." means extra runs are charged (fine), "Hard Limit" means they are blocked (upgrade to Ultra, 5,000 a day, before the test).

## Trial (Tuesday evening, 20-30 real students)
- [ ] Open the link, register, wait for the test to go live (for HITAM tests: sign in with Google)
- [ ] Students see no marks after finishing
- [ ] On campus Wi-Fi, the code editor appears (it downloads from cdn.jsdelivr.net; a blocked network leaves it blank)
- [ ] Start, answer, Run code, Submit code, finish
- [ ] Marks appear correctly in the admin monitor and export (answer a few wrong and check the 0.25 deduction)
- [ ] Each section closes on time and the next one opens (for a quick check, make a trial test with 1-2 minutes per section)
- [ ] Under the camera it says **Camera and face check on**. If it stays on "face check loading", faces are not being checked
- [ ] Cover the camera, then let a second person look in: a warning appears each time
- Do this trial on the live site before the exam: the first use also creates some database tables
- [ ] No 503 or "code runner busy" messages that do not clear
If anything here fails, use the fallback.

## What the proctoring does and does not do
It checks: fullscreen, tab or window switching, reload, camera disconnected, second screen and browser shortcuts. The third violation flags the attempt for review and the student may carry on; the fifth submits and disqualifies it. In the live monitor an admin can **Clear flag**, **Cancel attempt** (ends it as disqualified) or **Mark zero** on a flagged attempt of a scheduled test, and each decision is in the test's activity log. Signals within 10 seconds of a counted violation are logged but belong to the same violation. These are logged as warnings and do not count: losing focus or fullscreen in the first 60 seconds, the first page exit or reload, blocked browser shortcuts (new tab, reload, print, save, developer tools), and a shrunken exam view (side panel). A tab switch counts from the start. Copy and paste are blocked and logged. They only show a warning, unless the student tries to paste after leaving the test (within 60 seconds, or later with nothing typed in between), which is a violation. Camera problems and no face in view do not count. Other faces in view are not flagged, so a neighbour in the picture also satisfies the face check.
A student whose camera does not work can choose **Continue without camera**. They show **NO CAMERA** in the monitor and in the **Camera** column of the export. Anyone can press it, so check each of them in the room.
It does **not** record video or photos, listen to audio, detect phones, or stop a student using a second device. Keep invigilators in the room.

## Tell students
- Wrong answers cost 0.25. Leave a question blank (or press **Clear Answer**) if unsure.
- Each section has its own timer. You cannot return to a finished section.
- **No copy, paste or save shortcuts (Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+S), even in the code editor.** Copy and paste show a warning, but trying to paste after leaving the test is a violation. Save shortcuts show a warning. Three violations flag the attempt for review and five disqualify.
- Press **Submit code** before finishing. Code that was only "Run" scores nothing.
- If the code runner says busy, wait a few seconds and press it again.

## Exam day
- Batches of 100-200, starting a minute or so apart.
- Sign in as admin BEFORE students arrive. Admin password login allows 5 tries a minute and may be shared by everyone behind one address.
- Keep one admin monitor, Render logs and the RapidAPI usage graph open.
- Do not deploy or change settings during a batch.
- Fallback ready: Google Form quiz with the same questions.
