import { afterEach, expect, it } from 'vitest';
import { getAuthToken } from '@/utils/apiAuth';

function token(claims: Record<string, unknown>) {
  return `header.${btoa(JSON.stringify({ exp: Date.now() / 1000 + 600, ...claims }))}.signature`;
}

afterEach(() => localStorage.clear());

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
