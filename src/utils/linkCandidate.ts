/** Details of a student who registered through a test link, kept for display only. */
export interface LinkCandidate {
  roll_number: string;
  display_roll: string;
  name: string;
  branch?: string;
  section?: string;
  guest_test_id: string;
}

export function linkCandidate(testId: string | null | undefined): LinkCandidate | null {
  try {
    const stored = JSON.parse(localStorage.getItem('learniverse_student') || 'null');
    return testId && stored?.guest_test_id === testId && stored.display_roll ? stored : null;
  } catch {
    return null;
  }
}

/** Kept apart from the sign-in keys, so it survives a sign-out or an expired session. */
const GUEST_TEST_KEY = 'learniverse_guest_test';

/** Remember the link test a visiting student registered for, until the test closes. */
export function rememberGuestTest(testId: string, endsAt: string): void {
  try {
    localStorage.setItem(GUEST_TEST_KEY, JSON.stringify({ testId, endsAt }));
  } catch {
    // Storage can be off (private mode); the student can still open the link again.
  }
}

export function forgetGuestTest(): void {
  try {
    localStorage.removeItem(GUEST_TEST_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** The link test this browser registered for, while it is still open; otherwise null. */
export function openGuestTest(now = Date.now()): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_TEST_KEY) || 'null');
    if (saved?.testId && Date.parse(saved.endsAt) > now) return String(saved.testId);
  } catch {
    // Fall through.
  }
  forgetGuestTest();
  return null;
}
