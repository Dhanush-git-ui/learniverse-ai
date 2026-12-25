import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchApi, resetExamApiForTests } from '@/utils/examApi';
import { authorizedFetch, resetAuthStateForTests, setAuthSession } from '@/utils/apiAuth';

const API = 'https://api.example.test';
const post = { method: 'POST', body: '{}', credentials: 'include' } as const;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv('VITE_EXAM_API_ORIGIN', API);
  vi.stubGlobal('fetch', fetchMock.mockReset().mockImplementation(async () => Response.json({})));
  resetExamApiForTests();
  resetAuthStateForTests();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const urls = () => fetchMock.mock.calls.map(call => call[0]);

it('sends exam requests to the API server without cookies', async () => {
  await fetchApi('/api/assessment/autosave', post);
  expect(fetchMock).toHaveBeenCalledWith(`${API}/api/assessment/autosave`, { ...post, credentials: 'omit' });
});

it('keeps sign-in, admin and other requests on the website address', async () => {
  const paths = ['/api/auth/refresh', '/api/assessment/published-tests', '/api/assessment/admin/tests', '/api/assessment/autosave/x'];
  for (const path of paths) await fetchApi(path, post);
  expect(urls()).toEqual(paths);
});

it('uses the website address when no API server is set for this site', async () => {
  vi.stubEnv('VITE_EXAM_API_ORIGIN', '');
  await fetchApi('/api/assessment/autosave', post);
  expect(urls()).toEqual(['/api/assessment/autosave']);
});

it('falls back to the website when the API server is blocked, then tries it again later', async () => {
  vi.useFakeTimers();
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await fetchApi('/api/assessment/start', post);
  await fetchApi('/api/assessment/autosave', post);
  expect(urls()).toEqual([`${API}/api/assessment/start`, '/api/assessment/start', '/api/assessment/autosave']);
  vi.advanceTimersByTime(5 * 60_000);
  await fetchApi('/api/assessment/autosave', post);
  expect(urls().at(-1)).toBe(`${API}/api/assessment/autosave`);
});

it('uses the website after the first direct request times out', async () => {
  const signal = AbortSignal.abort(new DOMException('Timed out', 'TimeoutError'));
  fetchMock.mockRejectedValueOnce(signal.reason);
  await expect(fetchApi('/api/assessment/start', { ...post, signal })).rejects.toThrow('Timed out');
  await fetchApi('/api/assessment/start', post);
  expect(urls().at(-1)).toBe('/api/assessment/start');
});

it('does not repeat a request once the API server has answered', async () => {
  await fetchApi('/api/assessment/start', post);
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(fetchApi('/api/assessment/submit', post)).rejects.toThrow('Failed to fetch');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('stays on the API server when the student was only offline', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'));
  await expect(fetchApi('/api/assessment/resume', post)).rejects.toThrow('offline');
  await fetchApi('/api/assessment/resume', post);
  expect(urls().at(-1)).toBe(`${API}/api/assessment/resume`);
});

it('carries the bearer token on a direct request', async () => {
  const claims = btoa(JSON.stringify({ sub: 's', role: 'admin', exp: Date.now() / 1000 + 600 }));
  setAuthSession({ token: `h.${claims}.s` });
  await authorizedFetch('/api/assessment/heartbeat', { method: 'POST', body: '{}' });
  expect(urls()).toEqual([`${API}/api/assessment/heartbeat`]);
  expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer h.${claims}.s`);
});
