import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { getAuthToken, refreshAuthSession } from '@/utils/apiAuth';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import { Wordmark } from '@/components/brand/Wordmark';

/** Pages anyone may read without signing in (Google sign-in requires a public privacy policy). */
const PUBLIC_PATHS = new Set(['/privacy']);

/**
 * Nothing in the app is shown until the visitor signs in. Signed-out visitors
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

  if (status === 'in' || PUBLIC_PATHS.has(location.pathname)) return <>{children}</>;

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
