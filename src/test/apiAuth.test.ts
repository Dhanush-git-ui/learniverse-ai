import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authorizedFetch, clearAuthSession, getAuthToken, getCsrfToken, logoutAuthSession, refreshAuthSession, setAuthSession } from '@/utils/apiAuth';

function token(claims: Record<string, unknown>) {
  return `header.${btoa(JSON.stringify({ exp: Date.now() / 1000 + 600, ...claims }))}.signature`;
}

beforeEach(() => {
  // Start every test signed in with an already-expired token, i.e. no usable access token.
  setAuthSession({ token: token({ exp: 1 }) });
  sessionStorage.clear();
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('clears all stored copies of a pre-cutover student token', () => {
  const old = token({ role: 'student', sub: 'SYNTH001' });
  localStorage.setItem('learniverse_token', old);
  localStorage.setItem('learniverse_student', JSON.stringify({ token: old }));
  localStorage.setItem('learniverse_user', JSON.stringify({ token: old }));
  expect(getAuthToken()).toBeNull();
  expect(localStorage.getItem('learniverse_token')).toBeNull();
  expect(JSON.parse(localStorage.getItem('learniverse_student')!)).not.toHaveProperty('token');
  expect(JSON.parse(localStorage.getItem('learniverse_user')!)).not.toHaveProperty('token');
});

it('leaves valid current student and administrator sessions available', () => {
  for (const claims of [{ role: 'student', student_identity_version: 2 }, { role: 'admin' }]) {
    const current = token(claims);
    setAuthSession({ token: token({ exp: 1 }) }); // a fresh page load: nothing usable in memory
    sessionStorage.clear();
    localStorage.setItem('learniverse_token', current);
    expect(getAuthToken()).toBe(current);
    expect(localStorage.getItem('learniverse_token')).toBeNull();
    // Moved into memory: no copy is left in either storage area.
    expect(sessionStorage.getItem('learniverse_token')).toBeNull();
  }
});

it('keeps short-lived access tokens in memory, never in browser storage, and revokes on logout', async () => {
  const access = token({ role: 'student', student_identity_version: 2, sid: 'sid-1' });
  setAuthSession({
    token: access,
    csrf_token: 'csrf-secret',
    student: { roll_number: '24E51A0501', name: 'Student' },
    user: { id: 'principal-1', role: 'student' },
  });

  expect(sessionStorage.getItem('learniverse_token')).toBeNull();
  expect(localStorage.getItem('learniverse_token')).toBeNull();
  expect(JSON.parse(localStorage.getItem('learniverse_student')!)).not.toHaveProperty('token');
  expect(getAuthToken()).toBe(access);
  expect(getCsrfToken()).toBe('csrf-secret');

  const fetchMock = vi.fn(async () => Response.json({ status: 'logged_out' }));
  vi.stubGlobal('fetch', fetchMock);
  logoutAuthSession();
  expect(getAuthToken()).toBeNull();
  expect(sessionStorage.getItem('learniverse_token')).toBeNull();
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/auth/logout',
    expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({
        Authorization: `Bearer ${access}`,
        'X-CSRF-Token': 'csrf-secret',
      }),
    }),
  );

  // Refresh clears client session when server reports revoked session
  setAuthSession({ token: access, csrf_token: 'csrf-secret' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
  expect(await refreshAuthSession()).toBeNull();
  expect(getAuthToken()).toBeNull();
  clearAuthSession();
});

it('retries concurrently rejected requests after one renewal', async () => {
  const expired = token({ sub: 'student', sid: 'test-sid', exp: 100 });
  const renewed = token({ sub: 'student', sid: 'test-sid' });
  setAuthSession({ token: expired, csrf_token: 'csrf' });
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/auth/refresh') return Response.json({ token: renewed });
    const authorized = new Headers(init.headers).get('Authorization') === `Bearer ${renewed}`;
    return new Response(null, { status: authorized ? 200 : 401 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const responses = await Promise.all([authorizedFetch('/api/first'), authorizedFetch('/api/second')]);
  expect(responses.map(response => response.status)).toEqual([200, 200]);
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/refresh')).toHaveLength(1);
});

it('does not restore access when a pending refresh finishes after logout', async () => {
  setAuthSession({ token: token({ sub: 'student', sid: 'test-sid' }), csrf_token: 'csrf' });
  let finishRefresh!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finishRefresh = resolve; });
  const fetchMock = vi.fn(async (url: string) => (
    url === '/api/auth/refresh' ? pending : Response.json({ status: 'logged_out' })
  ));
  vi.stubGlobal('fetch', fetchMock);
  const refreshing = refreshAuthSession();
  logoutAuthSession();
  finishRefresh(Response.json({ token: token({ sub: 'student', sid: 'test-sid' }) }));
  expect(await refreshing).toBeNull();
  expect(getAuthToken()).toBeNull();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/auth/refresh', '/api/auth/logout']);
});

it('renews the in-memory token from the cookie after a page reload', async () => {
  setAuthSession({ token: token({ sub: 'student', sid: 'test-sid' }), csrf_token: 'csrf' });
  // Simulate a reload: memory is gone, only the CSRF value and the HttpOnly cookie survive.
  vi.resetModules();
  const reloaded = await import('@/utils/apiAuth');
  expect(reloaded.getAuthToken()).toBeNull();
  const renewed = token({ sub: 'student', sid: 'test-sid' });
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/auth/refresh') return Response.json({ token: renewed });
    return new Response(null, { status: new Headers(init.headers).get('Authorization') === `Bearer ${renewed}` ? 200 : 401 });
  });
  vi.stubGlobal('fetch', fetchMock);
  expect((await reloaded.authorizedFetch('/api/protected')).status).toBe(200);
  expect(sessionStorage.getItem('learniverse_token')).toBeNull();
  expect(localStorage.getItem('learniverse_token')).toBeNull();
  reloaded.clearAuthSession();
});
