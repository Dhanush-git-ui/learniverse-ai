# Question banks (private)

The question banks hold answer keys and hidden coding test cases. They are **not in git**. The backend and the bank scripts read them from one folder, named by the `QUESTION_BANK_DIR` environment variable. Each file keeps its usual name inside that folder.

## What goes in the folder

| File | Read by | Needed when |
|---|---|---|
| `assessment_coding_suite.json` | `coding_grader.py` (the two coding questions in every standard attempt, with hidden test cases) | **Always.** Exams cannot start without it. |
| `assessment_question_templates.json` | `multi_tenant_service.py` (role-based company tests) | **Always.** |
| `questions.json` | `seed_questions.py` (seeds the `questions` table); the fallback pool when the database has no questions | Seeding, and local development without a database |
| `placement_coding_questions.json` | the fallback pool; `scripts/question-bank/build_coding_question_bank.py` | Local development; rebuilding the coding bundle |
| `cdc_training_banks.json` | `cdc_training.py` (Create assessment → CDC Training: one bank per training group). Build it with `backend/scripts/build_cdc_training_bank.py <folder of group workbooks>` | Scheduling CDC training tests |
| `cdc_aptitude_bank.json` | `cdc_aptitude.py` (CDC Training → Aptitude card: 4 questions from every topic + 2 from the "Mixed aptitude" pool per student). Build it with `backend/scripts/build_cdc_aptitude_bank.py <workbook> --rolls <folder of roll CSVs>` | Scheduling the CDC aptitude test |
| `cdc_training_rosters.json` | `cdc_aptitude.py` (the batch picker: each training batch and its roll numbers). Written by the same script. Holds roll numbers, so keep it private | Picking batches (AIML 1, AIML 2, …) for the aptitude test |
| `admin_question_bank.json`, `admin_supplemental_question_bank.json`, `admin_coding_question_bank.json`, `admin_company_practice_batch_001.json`, `admin_generated_batch_001.json` | `scripts/question-bank/import_admin_question_bank.py` and the `scripts/question-bank/build_*` scripts | Importing the admin question bank (run by hand) |

### Study years and per-year files

A group or batch can have a `"year"` from 1 to 4, and the CDC Training page lists it under that year. Ones without a year are listed under Year 2 (`DEFAULT_TRAINING_YEAR` in `src/utils/trainingYears.ts`).

A year can also have files of its own in the same folder, in the same shape as the main files. They are optional, and everything in one belongs to that year:

- `cdc_training_banks_year1.json` to `cdc_training_banks_year4.json`
- `cdc_training_rosters_year1.json` to `cdc_training_rosters_year4.json`

The main files must still be there. Group names must be unique across all bank files, and batch names across all roster files. If a name repeats, the page gets a 503 error that says which one. These files hold answer keys and student details, so never commit them.

### Domain tests with aptitude questions

A group with MCQs only can set `"aptitude_percent"` (0 to 90) in its bank file:

```json
{"groups": [{"name": "CST-M", "track": "Mechanical", "aptitude_percent": 40, "questions": []}]}
```

With `40`, each student gets 30 MCQs from the group's bank and 20 from `cdc_aptitude_bank.json`: 50 marks in 60 minutes. If the group has fewer than 30 MCQs, the test uses all of them and keeps the 60/40 ratio with a smaller total. The test cannot be scheduled if the aptitude bank is missing or too small. Groups with coding or SQL questions ignore the setting.

The company-based bundle (`backend/data/company_based_question_bank.json`) is the exception: it is committed so CI can check it, and `import_admin_question_bank.py` reads it from the repository.

`/readiness` answers 503 with `{"checks": {"question_bank": "missing"}}` until the two "Always" files are present. Only file names are ever reported, never contents.

## Local development

1. Make a folder **outside the repository**, for example `~/learniverse-private/question_bank`.
2. Copy the bank files into it. If you have the old working copy, they are still on disk where git used to track them:
   - `questions.json`, `questions.csv`, `questions.xlsx` at the repository root
   - `backend/data/*.json` (the bank files listed above) and `backend/data/*.xlsx`
   - `backend/modules/assessment/assessment_coding_suite.json`
3. In `backend/.env`, set `QUESTION_BANK_DIR=/absolute/path/to/question_bank`.
4. Check it: `curl http://localhost:8000/readiness` should return 200.

Once the copies are in the private folder you can delete the old ones from the working tree; git ignores them either way.

## Production (Render)

1. Upload the bank files as **secret files** on the core web service. Render mounts secret files in `/etc/secrets/`, with the file name you choose, so keep the names above.
2. Set `QUESTION_BANK_DIR=/etc/secrets`.
3. Deploy, then check `/readiness` returns 200.

The core needs only the two "Always" files at run time (about 200 KB together). The large admin bundles are used only by the import scripts, which you run by hand from a trusted machine with `QUESTION_BANK_DIR` pointing at your private copy, so they do not need to be uploaded. Render limits the combined size of the secret files, so compress the large ones as described below.

### Compressed files

These files can be plain JSON or compressed, under the same name: `assessment_coding_suite.json`, `assessment_question_templates.json`, `college_test_papers.json`, and every `cdc_*.json` file. The backend tells them apart by their content. To make a compressed copy that can be pasted into a Render secret file:

```bash
python backend/scripts/compress_bank_file.py cdc_training_banks.json --out <private folder>
```

The script checks that the copy reads back exactly the same before it reports success. Compression is not encryption: a compressed file still holds the answer keys, so keep it private and never commit it. The other files in the table, and the scripts that read them, need plain JSON.

Deploy a backend version that can read compressed files **before** you upload one. To go back to an older version, put the plain files back first.

Alternatives (your decision, see the report): a private object store (S3, R2, GCS) synced into a folder at start-up, or a private git repository cloned at build time with a deploy key.

## Tests and CI

`backend/tests/conftest.py` sets `QUESTION_BANK_DIR` to `backend/tests/fixtures/question_bank/`, which holds small **synthetic** banks. To run the same tests against your private banks locally, set `TEST_QUESTION_BANK_DIR` to that folder.

The CI asset-fingerprint check (`scripts/ci/check_assessment_asset_fingerprints.py`) uses the synthetic banks, plus the committed company-based bundle. Before a release, run it against the private banks too:

```bash
npm run build
QUESTION_BANK_DIR=/path/to/question_bank python scripts/ci/check_assessment_asset_fingerprints.py --assets-dir dist
```

## Guards

- `.gitignore` and `backend/.dockerignore` ignore the bank file names, so they cannot be committed or baked into an image by accident.
- `scripts/ci/check_repository_layout.py` (run in CI and by `backend/tests/test_repository_layout.py`) fails if any bank file is tracked outside the synthetic fixtures.
- `backend/tests/test_phase3_p0.py::test_answer_bearing_banks_are_not_tracked_in_git` checks the same from the test suite.

## Git history

Removing the files from git does not remove them from **git history**. Anyone with a clone can still read the old answer keys from earlier commits. Rewriting history (for example with `git filter-repo`) and rotating the affected questions are separate decisions for the project owner.
