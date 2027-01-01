import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { getAuthToken, refreshAuthSession } from '@/utils/apiAuth';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import { Wordmark } from '@/components/brand/Wordmark';
import { openGuestTest } from '@/utils/linkCandidate';
import { onSignInRequested } from '@/utils/signInPrompt';

/** Pages anyone may read without signing in (Google sign-in requires a public privacy policy). */
const PUBLIC_PATHS = new Set(['/privacy']);
/** Test registration links: students from other colleges have no account here, so the link must open signed out. */
const isPublic = (path: string) => PUBLIC_PATHS.has(path) || path.startsWith('/join/');
/**
 * Pages a signed-out visitor can look around. Using them (running code, answering the quiz, asking the tutor,
 * taking an interview) opens the sign-in card through ensureSignedIn(). Tests, the dashboard and admin pages
 * are not listed, so they still show only the sign-in card.
 */
const BROWSE_PATHS = new Set(['/', '/about', '/how-it-works', '/start', '/topics', '/top-100-codes', '/interview']);
const isBrowsable = (pathname: string) => {
  const path = pathname.replace(/\/+$/, '') || '/';
  return BROWSE_PATHS.has(path) || path.startsWith('/topics/') || path.startsWith('/interview/round/');
};

/**
 * Signed-out visitors can look around the browsable pages. Everywhere else they see only
 * the sign-in card; after signing in they land back on the page they asked for.
 * The server still checks the session on every request.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'in' | 'out'>(() => (getAuthToken() ? 'in' : 'checking'));
  const [signInReturnTo, setSignInReturnTo] = useState<string | null>(null);
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    if (status === 'checking') {
      void refreshAuthSession().then(token => {
        if (!cancelled) setStatus(token || getAuthToken() ? 'in' : 'out');
      });
    }
    const onChange = () => setStatus(getAuthToken() ? 'in' : 'out');
    window.addEventListener('learniverse_auth_change', onChange);
    return () => {
      cancelled = true;
      window.removeEventListener('learniverse_auth_change', onChange);
    };
  }, [status]);

  useEffect(() => onSignInRequested(setSignInReturnTo), []);
  useEffect(() => setSignInReturnTo(null), [location.pathname]);

  const page = (
    <>
      {children}
      <HitamLoginModal
        isOpen={signInReturnTo !== null}
        onClose={() => setSignInReturnTo(null)}
        studentRedirectTo={signInReturnTo ?? undefined}
      />
    </>
  );
  if (status === 'in' || isPublic(location.pathname)) return page;

  // A visiting student who registered through a link on this browser goes back to that link (to resume or
  // register again), not to the college sign-in, while their test is open.
  const guestTest = status === 'out' && !location.pathname.startsWith('/admin') ? openGuestTest() : null;
  if (guestTest) return <Navigate to={`/join/${encodeURIComponent(guestTest)}`} replace />;

  if (isBrowsable(location.pathname)) return page;

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-6 bg-paper-deep p-6">
      <Wordmark />
      {status === 'checking' ? (
        <p role="status" className="font-sans text-sm text-ink-600">Checking your sign-in...</p>
      ) : (
        <HitamLoginModal
          isOpen
          dismissible={false}
          onClose={() => undefined}
          studentRedirectTo={`${location.pathname}${location.search}`}
        />
      )}
    </main>
  );
}
