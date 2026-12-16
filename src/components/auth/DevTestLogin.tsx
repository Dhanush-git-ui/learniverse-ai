import { useState } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Development-only test sign-in, used by the end-to-end tests (e2e/).
 * It exists only in the Vite dev server with VITE_ENABLE_DEV_TEST_LOGIN=true:
 * import.meta.env.DEV is false in production builds, so the bundler drops it, and the
 * backend route answers 404 unless ENV=development (backend/modules/identity/dev_login.py).
 */
export const DEV_TEST_LOGIN_ENABLED =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_TEST_LOGIN === 'true';

interface DevTestLoginProps {
  onSession: (data: unknown) => void;
}

export function DevTestLogin({ onSession }: DevTestLoginProps) {
  const [roll, setRoll] = useState('E2ETEST01');
  const [error, setError] = useState('');

  const signIn = async () => {
    setError('');
    const response = await fetch('/api/auth/dev-login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roll_number: roll, name: 'E2E Test Student' }),
    }).catch(() => undefined);
    if (!response?.ok) {
      setError('Test sign-in is not enabled on the backend.');
      return;
    }
    onSession(await response.json());
  };

  return (
    <div className="w-full space-y-2 rounded-xl border border-dashed border-amber-400 bg-amber-50 p-3" data-testid="dev-test-login">
      <p className="text-xs font-semibold text-amber-800">Development test sign-in (synthetic E2E roll numbers only)</p>
      <label className="block text-xs text-amber-900" htmlFor="dev-test-roll">Test roll number</label>
      <input
        id="dev-test-roll"
        value={roll}
        onChange={event => setRoll(event.target.value.toUpperCase())}
        className="w-full rounded-lg border border-amber-300 px-2 py-1 text-sm"
      />
      <Button type="button" className="w-full" onClick={() => void signIn()}>Test sign-in</Button>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    </div>
  );
}
