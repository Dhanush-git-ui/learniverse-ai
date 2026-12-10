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
 * Shows admin pages only to a signed-in administrator (LV2-043). This is a convenience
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
    return <div className="min-h-screen flex items-center justify-center text-slate-700">Checking your access...</div>;
  }
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md text-center space-y-4">
        <h1 className="text-xl font-semibold text-slate-900">Administrator sign-in required</h1>
        <p className="text-slate-700">This area is only for placement administrators.</p>
        <div className="flex gap-3 justify-center">
          <button
            type="button"
            onClick={() => setLoginOpen(true)}
            className="rounded-md bg-blue-700 px-4 py-2 text-white font-medium hover:bg-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            Sign in as administrator
          </button>
          <Link to="/" className="rounded-md border border-slate-300 px-4 py-2 text-slate-800 font-medium hover:bg-slate-100">
            Go home
          </Link>
        </div>
      </div>
      <HitamLoginModal isOpen={loginOpen} onClose={() => setLoginOpen(false)} adminOnly />
    </main>
  );
}
