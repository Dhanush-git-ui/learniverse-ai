# Repository scripts

Tooling for the whole repository. Run from the repository root. Scripts that operate on the
backend database live in `backend/scripts/` instead.

## `ci/`: checks

CI runs the secret scan, the routing test and the asset check on pull requests and pushes to `main`. Run the layout
check yourself before committing.

| Script | Checks that |
|---|---|
| `check_repository_layout.py` | Files are in allowed places and no databases, `.env` files or student data are committed |
| `check_repository_secrets.py --base <commit>` | No secrets were added since that commit |
| `check_assessment_asset_fingerprints.py --assets-dir dist` | No protected question-bank text ends up in the built frontend |
| `check_seeded_answer_keys.py` | Answer keys in a database are consistent (needs `DATABASE_URL`) |
| `test-vercel-routing.mjs` | `vercel.mjs` routes `/api` and pages correctly (`node --test`) |

## `question-bank/`: building the question banks

The banks hold answer keys, so they are not in git: the scripts read and write them in the folder named by
`QUESTION_BANK_DIR` (see `docs/deployment/QUESTION_BANKS.md`; `question_bank_dir.py` resolves it). The
company-based bundle is the exception and is written to `backend/data/`.

| Script | Builds or does |
|---|---|
| `build_admin_question_bank.py` | `admin_question_bank.json`, the main MCQ bank |
| `build_supplemental_question_bank.py` | `admin_supplemental_question_bank.json` |
| `build_coding_question_bank.py` | `admin_coding_question_bank.json` |
| `build_company_based_question_bank.py` | `company_based_question_bank.json` (source files live outside the repository; rebuild only when they change) |
| `build_company_practice_batch.py`, `build_generated_question_batch.py`, `generate_ollama_question_batch.py` | additional generated batches |
| `parse_markdown_question_bank.py` | Converts a Markdown question repository into JSON |
| `audit_admin_question_bank.py` | Reports problems in the bank (written to `backend/reports/`, not committed) |
| `import_admin_question_bank.py` | Loads a bank into the database |
| `migrate_question_bank.py` | Applies the question-bank table changes |
| `qa_pipeline.py` | AI review of `questions.json` (needs `OPENROUTER_API_KEY`) |

## `deploy/`: setting up services

`deploy-judge0.sh` / `.ps1` set up a Judge0 code execution server; `setup-problems.sh` /
`.ps1` prepare the Top 100 problems. See `docs/deployment/CODE_EXECUTION.md`.

## `testing/`

`loadtest.py` load-tests a staging deployment; see `docs/runbooks/PILOT_LOAD_RUNBOOK.md`.
