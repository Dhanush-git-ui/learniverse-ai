# Scheduled assessments

The uploaded-question workflow uses the existing trainer-test and assessment runner. Apply migration `008_scheduled_trainer_tests.sql` and install the backend requirements before enabling the feature. Apply the migration to staging first using the configured staging connection. The migration is additive.

```text
python backend/migrations/run_migration.py 008
```

The existing identity registry records a roll number and branch. The configured database and local private roster did not contain an authoritative section field. Import year, department, and section from the institution's verified student records. Use a private JSON array with these fields for each student: `roll_number`, `academic_year`, `department`, and `section`. The roll number must match the existing student login identity. The cohort importer validates without writing by default:

```text
python backend/scripts/import_student_cohorts.py <private-cohorts.json>
```

After reviewing the counts and verifying `DATABASE_URL`, add `--apply` to upsert the memberships in one transaction. This command updates roll numbers present in the supplied file. The Test Creator displays Years 1–4, six branches, and Sections A–E. Use `1st Year` through `4th Year` for the year and `CSE`, `CSM` (AI/ML), `CSD` (Data Science), `ECE`, `EEE`, or `MECH` for the branch to match these options. A section can be added once its student memberships are imported.

Publishing records the exact selected audience and the uploaded question snapshot. Later roster changes apply to future tests. Archive and replace a published test if its roster or questions need to change. Existing attempt snapshots remain available to the assessment runner.

Start and end times are entered in Asia/Kolkata and saved as UTC instants. The runner rejects new attempts outside the window and uses the earlier of the configured duration and scheduled end for the deadline. The API worker finalizes expired drafts while the service is running, including when a browser disconnects. It resumes processing expired drafts when the service restarts.

Student results show the aggregate score. Answer keys and per-question grading stay available through the existing admin session detail route. Uploaded assessments have a monitoring link in My Assessments and do not feed placement scores to CDC.
