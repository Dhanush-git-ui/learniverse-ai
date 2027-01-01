/**
 * Signed-out visitors can read the lessons and problems; using them (running code, answering the
 * quiz, asking the tutor) needs an account. Call ensureSignedIn() at the start of such an action:
 * it returns true for a signed-in student, otherwise it opens the sign-in card and returns false.
 */
import { hasAuthSession } from '@/utils/apiAuth';

const SIGN_IN_EVENT = 'learniverse_sign_in_requested';

/** @param returnTo page to open after signing in; defaults to the current one. */
export function ensureSignedIn(returnTo = `${window.location.pathname}${window.location.search}`): boolean {
  if (hasAuthSession()) return true;
  window.dispatchEvent(new CustomEvent<string>(SIGN_IN_EVENT, { detail: returnTo }));
  return false;
}

export function onSignInRequested(open: (returnTo: string) => void): () => void {
  const listener = (event: Event) => open((event as CustomEvent<string>).detail);
  window.addEventListener(SIGN_IN_EVENT, listener);
  return () => window.removeEventListener(SIGN_IN_EVENT, listener);
}
