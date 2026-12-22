import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { getAuthToken, refreshAuthSession } from '@/utils/apiAuth';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import { Wordmark } from '@/components/brand/Wordmark';
import { openGuestTest } from '@/utils/linkCandidate';

/** Pages anyone may read without signing in: the home page and the pages it links to, so a visitor from
 *  outside the college sees what Learniverse is before any sign-in (Google sign-in also needs a public privacy policy).
 *  Everything with student data, tests or admin still needs an account. */
const PUBLIC_PATHS = new Set(['/', '/about', '/how-it-works', '/privacy']);
/** Test registration links: students from other colleges have no account here, so the link must open signed out. */
const isPublic = (path: string) => PUBLIC_PATHS.has(path) || path.startsWith('/join/');

/**
 * Apart from the public pages, nothing in the app is shown until the visitor signs in. Signed-out visitors
 * see only the sign-in card; after signing in they land back on the page they asked for.
 * The server still checks the session on every request.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'in' | 'out'>(() => (getAuthToken() ? 'in' : 'checking'));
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

  if (status === 'in' || isPublic(location.pathname)) return <>{children}</>;

  // A visiting student who registered through a link on this browser goes back to that link (to resume or
  // register again), not to the college sign-in, while their test is open.
  const guestTest = status === 'out' && !location.pathname.startsWith('/admin') ? openGuestTest() : null;
  if (guestTest) return <Navigate to={`/join/${encodeURIComponent(guestTest)}`} replace />;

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
          studentRedirectTo={location.pathname === '/' ? '/dashboard' : `${location.pathname}${location.search}`}
        />
      )}
    </main>
  );
}
