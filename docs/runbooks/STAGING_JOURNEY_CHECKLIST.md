# Staging browser journey checklist

Use this checklist after deploying the candidate build to a disposable staging environment. Do not use production accounts or real student data. Record the commit, deployment URL, browser and version, test account aliases, and UTC run time. Redact tokens, names, email addresses, and answer content from evidence.

## Preconditions

- Restore a recent database backup into the isolated staging database and apply the reviewed migrations.
- Seed one staging administrator, two staging students, and a published practice assessment. Give each account a unique `STG` roll number.
- Confirm the staging frontend points only to staging APIs, mail, roster, and Judge0. Do not use real email or roster destinations.
- Run the browser steps in current Chrome and Firefox. Repeat critical recovery steps in the second browser.
- Keep the browser network panel available so offline, retry, and HTTP failure behavior can be observed.

## Admin flow

1. Sign in as the staging admin. Confirm an invalid password is rejected without an authenticated session.
2. Create a practice assessment with one MCQ and one coding question, publish it, and assign it to Student A.
3. Reload the admin page. Confirm the published status, assignment, and question count remain correct.
4. Open the student results view and export the practice results. Confirm the export contains the staging records and matching score/proctoring fields.
5. Sign out, use Back, and reload. Confirm the protected admin view requires sign-in.

## Student and recovery flow

1. Sign in as Student A. Open the assigned assessment from the student dashboard and confirm its title and question set match the admin publication.
2. Start the assessment. Record the attempt ID in the private test notes only.
3. Answer the MCQ and enter a draft response for the coding question. Wait for the UI to confirm autosave.
4. Turn the browser offline, make one more answer change, then restore the network. Wait for the retry/save acknowledgement and reload the assessment. Confirm the last acknowledged draft is restored.
5. Submit once. Retry the final-submit request once from the UI if the response is interrupted. Confirm the attempt resolves to one final result, with the same score on both responses.
6. Open the student scorecard and admin results view. Confirm score, assessment identity, result status, and proctoring status agree.
7. Sign out, use Back, and reload. Confirm student-only routes require a new session.

## Failure and content checks

- Force one autosave request to fail, restore connectivity, and verify the UI reports the unsaved state and later confirms the retry.
- Force the compiler request to return 503. Verify the code draft remains and the UI reports a provider outage rather than a wrong answer. Retry after restoring the provider.
- Run one valid and one invalid example. Confirm the interface labels these as example feedback; only a grading result may be treated as a submission.
- Open a topic with no published content. Confirm the page says content is unavailable or unpublished instead of showing a blank or success state.
- Switch tutor mode Teacher → Peer → Teacher while a conversation is open. Confirm the existing user and tutor messages remain available and subsequent requests retain conversation context.

## Evidence and pass criteria

For each browser, attach a sanitized checklist result with pass/fail and a short failure description. Do not attach student data or authentication headers.

- Admin publish/assign/export/logout and student sign-in/open/resume/submit/logout all pass.
- An acknowledged draft survives disconnect and refresh; an unacknowledged write is clearly reported.
- A retry produces one durable result, and the admin and student views show the same score and proctoring status.
- A backup restore is confirmed by staging database checks for users, assessments, attempts, and result rows.
- The deployed runner returns correct results for every language enabled in the UI; provider outages are visible and do not create false grading records.

## Run record

| Field | Value |
| --- | --- |
| Commit / build | |
| Staging deployment | |
| Restored backup timestamp | |
| Browser and version | |
| Run time (UTC) | |
| Admin journey | |
| Student recovery journey | |
| Score/export reconciliation | |
| Compiler languages | |
| Failures and retries | |
