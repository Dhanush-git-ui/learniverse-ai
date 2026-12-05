import { afterEach, expect, it, vi } from 'vitest';
import { clearAuthSession, getAuthToken, getCsrfToken, logoutAuthSession, refreshAuthSession, setAuthSession } from '@/utils/apiAuth';

function token(claims: Record<string, unknown>) {
  return `header.${btoa(JSON.stringify({ exp: Date.now() / 1000 + 600, ...claims }))}.signature`;
}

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
    localStorage.setItem('learniverse_token', current);
    expect(getAuthToken()).toBe(current);
  }
});

it('stores short-lived access tokens in sessionStorage rather than localStorage and revokes on logout', async () => {
  const access = token({ role: 'student', student_identity_version: 2, sid: 'sid-1' });
  setAuthSession({
    token: access,
    csrf_token: 'csrf-secret',
    student: { roll_number: '24E51A0501', name: 'Student' },
    user: { id: 'principal-1', role: 'student' },
  });

  expect(sessionStorage.getItem('learniverse_token')).toBe(access);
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
