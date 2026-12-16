# Documentation

Start with the [root README](../README.md) for what Learniverse is and how to run it.
The guides for each part of the code sit next to the code:
[backend/README.md](../backend/README.md), [src/README.md](../src/README.md),
[scripts/README.md](../scripts/README.md) and
[backend/migrations/README.md](../backend/migrations/README.md).

## Architecture

- [System architecture](architecture/SYSTEM_ARCHITECTURE.md): how the frontend, core API, services and database fit together
- [Repository structure](architecture/REPOSITORY_STRUCTURE.md): what lives where, and where a new file goes
- [Target architecture](architecture/TARGET_ARCHITECTURE.md): the module and service rules (enforced by `backend/tests/test_module_boundaries.py`)

## Design

- [Design system](design/DESIGN.md): colours, type, spacing and components

## Deployment and configuration

- [Production deployment](deployment/PRODUCTION_DEPLOYMENT_GUIDE.md)
- [Environment variables](deployment/ENVIRONMENT_VARIABLES.md)
- [Code execution (Judge0 and the code runner)](deployment/CODE_EXECUTION.md)
- [Scheduled assessments](deployment/SCHEDULED_ASSESSMENTS.md)
- [Question banks (private, QUESTION_BANK_DIR)](deployment/QUESTION_BANKS.md)
- [Building the AI tutor index (Chroma)](deployment/RAG_INDEX.md)

## Runbooks (steps to follow on the day)

- [Exam day checklist](runbooks/EXAM_DAY_CHECKLIST.md)
- [Staging journey checklist](runbooks/STAGING_JOURNEY_CHECKLIST.md)
- [Pilot load test](runbooks/PILOT_LOAD_RUNBOOK.md)

## Guides

- [Copyright guide](guides/COPYRIGHT_GUIDE.md)
- [Project abstract (Word)](project/Abstract_Learniverse_AI_HITAM.docx)

## Testing

- [End-to-end exam test (Playwright)](testing/E2E.md)
- [AI tutor quality check](testing/TUTOR_EVAL.md)

## Archive

[`archive/`](archive/) holds finished reports. Each one records the project as it was when it
was written, so details may be out of date. Don't follow them as instructions.

- `archive/audits/`: security, reliability and assessment-integrity audits, with raw findings
- `archive/testing-reports/`: test coverage and PostgreSQL verification reports
- `archive/old-guides/`: earlier deployment and Judge0 guides, kept for reference
