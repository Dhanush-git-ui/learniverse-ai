# Learniverse AI documentation

Use this index to find architecture notes, audit findings, deployment runbooks, contributor guides, and test evidence. Audit and verification reports record the state of the project at the time each report was written.

## Architecture

- [Repository structure and where files go](architecture/REPOSITORY_STRUCTURE.md)
- [System architecture](architecture/SYSTEM_ARCHITECTURE.md)
- [Engineering baseline](architecture/ENGINEERING_BASELINE.md)

## Security and audit

- [Initial engineering audit](audit/INITIAL_AUDIT_REPORT.md)
- [Authentication, authorization, and assessment security review](audit/AUTH_ASSESSMENT_REVIEW.md)
- [Comprehensive security and functional audit](audit/COMPREHENSIVE_AUDIT_REPORT.md)
- [Assessment integrity audit](audit/PHASE3_ASSESSMENT_AUDIT.md)
- [Assessment remediation plan](audit/PHASE3_REMEDIATION_PLAN.md)
- [Backend reliability report](audit/BACKEND_RELIABILITY_REPORT.md)
- [Critical engineering remediation report](audit/PHASE4_CRITICAL_REMEDIATION_REPORT.md)
- [Remediation progress](audit/REMEDIATION_PROGRESS.md)
- [Security findings by priority](audit/SECURITY_FIXES_PRIORITY.md)
- [Security remediation report](audit/SECURITY_REMEDIATION_REPORT.md)
- Raw finding lists: [`audit/findings/security_findings.csv`](audit/findings/security_findings.csv), [`audit/findings/security_findings.json`](audit/findings/security_findings.json)

## Runbooks

- [Exam day checklist](runbooks/EXAM_DAY_CHECKLIST.md)
- [Staging pilot load runbook](testing/PILOT_LOAD_RUNBOOK.md)

## Deployment and operations

- [Deployment guide](deployment/DEPLOYMENT_GUIDE.md)
- [Production deployment guide](deployment/PRODUCTION_DEPLOYMENT_GUIDE.md)
- [Environment variables](deployment/ENVIRONMENT_VARIABLES.md)
- [Question banks (private, QUESTION_BANK_DIR)](deployment/QUESTION_BANKS.md)
- [Building the AI tutor index (Chroma)](deployment/RAG_INDEX.md)
- [Deployment readiness checklist](deployment/DEPLOYMENT_READY.md)
- [Deployment summary](deployment/FINAL_DEPLOYMENT_SUMMARY.md)
- [Compiler verification on Vercel](deployment/COMPILER_VERIFICATION_VERCEL_GUIDE.md)
- [Judge0 Pro setup](deployment/JUDGE0_PRO_SETUP.md)
- [Judge0 scaling](deployment/JUDGE0_SCALING_GUIDE.md)
- [Judge0 setup notes](deployment/judge0-setup.md)

## Product and contributor guides

- [Project architecture and technical guide (Word)](guides/PROJECT_ARCHITECTURE.docx)
- [Quick start](guides/QUICK_START.md)
- [Quick reference](guides/QUICK_REFERENCE.md)
- [Top 100 problems integration](guides/TOP_100_PROBLEMS_INTEGRATION.md)
- [Platform improvements](guides/TESTING_PLATFORM_IMPROVEMENTS.md)
- [Admin dashboard styling changes](guides/SHADOW_FIX_SUMMARY.md)
- [Pro version guide](guides/PRO_VERSION_GUIDE.md)
- [Copyright guide](guides/COPYRIGHT_GUIDE.md)
- [DIY guide](guides/diy_guide.md)

## Testing and verification

- [Regression test report](testing/REGRESSION_TEST_REPORT.md)
- [Staging browser journey checklist](testing/STAGING_JOURNEY_CHECKLIST.md)
- [End-to-end exam test (Playwright)](testing/E2E.md)
- [AI tutor quality check](testing/TUTOR_EVAL.md)
- [Staging pilot load runbook](testing/PILOT_LOAD_RUNBOOK.md)
- [Assessment test coverage](testing/PHASE3_TEST_COVERAGE.md)
- [Assessment CI verification](testing/PHASE3_P0_CI_VERIFICATION.md)
- [PostgreSQL verification](testing/POSTGRESQL_VERIFICATION_REPORT.md)
- [PostgreSQL CI execution report](testing/POSTGRESQL_CI_EXECUTION_REPORT.md)

## Project entry points

- [Root README](../README.md) — project overview and local setup.
- [Backend CI workflow](../.github/workflows/ci.yml) — automated quality and regression checks.
- [Backend dependencies](../backend/requirements.txt) and [frontend dependencies/scripts](../package.json).
