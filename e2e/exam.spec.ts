import { expect, test, type Page } from '@playwright/test';

/**
 * One student exam, end to end, with synthetic data only:
 * test sign-in -> start -> answer -> autosave -> reload and resume -> submit -> result.
 */

// A fresh synthetic roll number per run, so a previous run's attempt never interferes.
const ROLL = `E2E${Date.now().toString(36).toUpperCase().slice(-7)}`;
const NAME = 'E2E Test Student';

async function fillCandidate(page: Page) {
  await page.getByPlaceholder('Enter your roll number or college email').fill(ROLL);
  await page.getByPlaceholder('Enter your Full Name').fill(NAME);
}

/** From the landing page to the exam (a new attempt, or the saved one after a reload). */
async function enterExam(page: Page) {
  await fillCandidate(page);
  await page.getByRole('button', { name: /Begin Assessment Setup/ }).click();
  await page.getByRole('button', { name: /I Agree, Run Compatibility Check/ }).click();
  // No camera in the test browser: the page offers to continue and tells the invigilator.
  await page.getByRole('button', { name: 'Activate Proctor Webcam' }).click();
  await page.getByRole('button', { name: /Continue without camera/ }).click();
  await page.getByRole('button', { name: /Lock Screen & Start Exam/ }).click();
}

const submitButton = (page: Page) => page.getByRole('button', { name: /Submit Assessment/ });

function optionButtons(page: Page) {
  // MCQ options are buttons that start with their letter badge (A-D).
  return page.locator('button:has(> span:text-matches("^[A-D]$"))');
}

test('a student signs in, answers, resumes after a reload and submits', async ({ page }) => {
  // 1. Sign in through the development-only test path.
  // The whole app is behind the sign-in card, so sign in before the assessment page shows.
  await page.goto('/assessment');
  await page.getByTestId('dev-test-login').getByLabel('Test roll number').fill(ROLL);
  // Signing in reloads the page (same URL), as the Google sign-in does.
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Test sign-in' }).click();
  await reloaded;

  // 2. Start the exam.
  await enterExam(page);
  await expect(submitButton(page)).toBeVisible();

  // 3. Answer the first question.
  const options = optionButtons(page);
  await expect(options.first()).toBeVisible();
  const chosen = (await options.nth(1).locator('span').nth(1).innerText()).trim();
  await options.nth(1).click();
  await expect(options.nth(1)).toHaveAttribute('aria-pressed', 'true');

  // 4. Autosave confirms the draft on the server (every 5-7 seconds).
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible({ timeout: 30_000 });

  // 5. Reload and resume: the same attempt comes back with the saved answer.
  await page.reload();
  await enterExam(page);
  // The first reload is logged as a warning, not a violation; the resumed attempt
  // waits until the student returns to fullscreen.
  await expect(page.getByText('This was logged as a warning.')).toBeVisible();
  await expect(page.getByText('Violations confirmed by the server 0 / 5')).toBeVisible();
  await page.getByRole('button', { name: 'Resume in fullscreen' }).click();
  await expect(submitButton(page)).toBeVisible();
  const resumed = optionButtons(page).filter({ hasText: chosen });
  await expect(resumed).toHaveCount(1);
  await expect(resumed).toHaveAttribute('aria-pressed', 'true');

  // 6. Submit once and see the result screen.
  await submitButton(page).click();
  await page.getByRole('button', { name: /Yes, Submit Final/ }).click();
  await expect(page.getByText(/Return to Landing Portal/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(ROLL)).toBeVisible();
});
