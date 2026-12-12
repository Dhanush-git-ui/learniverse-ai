import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAuthToken, refreshAuthSession } from '@/utils/apiAuth';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';

function tokenRole(token: string | null): string | null {
  try {
    const payload = token?.split('.')[1];
    if (!payload) return null;
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))?.role ?? null;
  } catch {
    return null;
  }
}

/**
 * Shows admin pages only to a signed-in administrator. This is a convenience
 * for the interface; the server still checks the role on every admin request.
 */
export function AdminRoute({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'allowed' | 'denied'>(() =>
    tokenRole(getAuthToken()) === 'admin' ? 'allowed' : 'checking',
  );
  const [loginOpen, setLoginOpen] = useState(false);

  useEffect(() => {
    const check = async () => {
      if (tokenRole(getAuthToken()) === 'admin') return setStatus('allowed');
      const refreshed = await refreshAuthSession();
      setStatus(tokenRole(refreshed) === 'admin' ? 'allowed' : 'denied');
    };
    if (status === 'checking') void check();
    const onChange = () => setStatus(tokenRole(getAuthToken()) === 'admin' ? 'allowed' : 'denied');
    window.addEventListener('learniverse_auth_change', onChange);
    return () => window.removeEventListener('learniverse_auth_change', onChange);
  }, [status]);

  if (status === 'allowed') return <>{children}</>;
  if (status === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white text-ink-600 font-sans">
        Checking your access...
      </div>
    );
  }
  return (
    <main className="min-h-screen flex items-center justify-center bg-paper-deep p-6">
      <div className="max-w-md w-full rounded-xl border border-ink-200 bg-white p-8 text-center shadow-sm space-y-4">
        <h1 className="font-heading text-2xl font-semibold text-ink-950">Administrator sign-in required</h1>
        <p className="text-ink-600">This area is only for placement administrators.</p>
        <div className="flex flex-wrap gap-3 justify-center pt-1">
          <button
            type="button"
            onClick={() => setLoginOpen(true)}
            className="btn-primary"
          >
            Sign in as administrator
          </button>
          <Link to="/" className="btn-ghost">
            Go home
          </Link>
        </div>
      </div>
      <HitamLoginModal isOpen={loginOpen} onClose={() => setLoginOpen(false)} adminOnly />
    </main>
  );
}
