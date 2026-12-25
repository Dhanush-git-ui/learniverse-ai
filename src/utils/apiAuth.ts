/**
 * Centralized API authentication & session lifecycle helper (LEV-011).
 * - Short-lived access JWT kept in memory only: never written to localStorage or sessionStorage,
 *   so injected scripts cannot read it from storage. A page reload renews it from the cookie.
 * - CSRF metadata kept in sessionStorage (it is useless without the HttpOnly refresh cookie).
 * - Long-lived rotating refresh credentials stay inside HttpOnly cookie (/api/auth).
 * - Moves existing access tokens out of persistent storage when restoring older sessions.
 */

import { fetchApi } from './examApi';

const TOKEN_KEY = 'learniverse_token';
const CSRF_KEY = 'learniverse_csrf';
const PROFILE_KEYS = ['learniverse_student', 'learniverse_user'] as const;
const ALL_AUTH_KEYS = [
  TOKEN_KEY,
  CSRF_KEY,
  'learniverse_student',
  'learniverse_user',
  'learniverse_roll_number',
  'learniverse_student_name',
  'learniverse_streak',
  'learniverse_admin_authed',
] as const;

const SESSION_LOCK = 'learniverse-auth-session';
let inflightRefresh: Promise<string | null> | null = null;
let sessionVersion = 0;
let sessionCleared = false;
let memoryToken: string | null = null;

function readStorage(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Ignore storage quota/security failures cleanly.
  }
}

function removeStorage(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Ignore storage failures cleanly.
  }
}

function readTokenClaims(token: string | null): { sub?: string; sid?: string; role?: string; exp?: number; student_identity_version?: number } | null {
  try {
    const payload = token?.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = decodeURIComponent(
      atob(base64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')
    );
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string | null): boolean {
  if (!token) return true;
  const claims = readTokenClaims(token);
  if (claims?.role === 'student' && claims.student_identity_version !== 2) return true;
  return typeof claims?.exp === 'number' && Date.now() >= claims.exp * 1000;
}

function takeLegacyProfileToken(storage: Storage, key: string): string | null {
  try {
    const profile = JSON.parse(readStorage(storage, key) || 'null');
    const token = profile?.token;
    if (typeof token !== 'string') return null;
    delete profile.token;
    writeStorage(storage, key, JSON.stringify(profile));
    return isTokenExpired(token) ? null : token;
  } catch {
    return null;
  }
}

/** Move any token an older version of the app left in browser storage into memory, and delete it there. */
function takeStoredTokens(): string | null {
  let found: string | null = null;
  for (const storage of [window.sessionStorage, window.localStorage]) {
    const raw = readStorage(storage, TOKEN_KEY);
    removeStorage(storage, TOKEN_KEY);
    if (raw && !isTokenExpired(raw)) found ??= raw;
    for (const key of PROFILE_KEYS) found ??= takeLegacyProfileToken(storage, key);
  }
  return found;
}

export function getAuthToken(): string | null {
  try {
    const stored = takeStoredTokens();
    if (sessionCleared) return null;
    if (memoryToken && !isTokenExpired(memoryToken)) return memoryToken;
    memoryToken = stored;
    return memoryToken;
  } catch {
    return null;
  }
}

function readCsrfCookie(): string | null {
  try {
    const match = document.cookie.match(/(?:^|;\s*)learniverse_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

export function getCsrfToken(): string | null {
  return readCsrfCookie() ?? readStorage(window.sessionStorage, CSRF_KEY);
}

export function getAuthSessionVersion(): number {
  return sessionVersion;
}

export function hasAuthSession(): boolean {
  return Boolean(getAuthToken() || (!sessionCleared && getCsrfToken()));
}

export interface AuthSessionPayload {
  token: string;
  csrf_token?: string;
  student?: Record<string, unknown>;
  user?: Record<string, unknown>;
}

export function setAuthSession(data: AuthSessionPayload): void {
  if (!data?.token) return;
  sessionVersion++;
  sessionCleared = false;
  if (!data.csrf_token) removeStorage(window.sessionStorage, CSRF_KEY);
  memoryToken = data.token;
  removeStorage(window.sessionStorage, TOKEN_KEY);
  if (data.csrf_token) {
    writeStorage(window.sessionStorage, CSRF_KEY, data.csrf_token);
  }
  // Remove raw bearer tokens from persistent localStorage; keep non-secret display metadata only.
  removeStorage(window.localStorage, TOKEN_KEY);

  if (data.user) {
    const safeUser = { ...data.user };
    delete safeUser.token;
    writeStorage(window.localStorage, 'learniverse_user', JSON.stringify(safeUser));
  }
  if (data.student) {
    const safeStudent = { ...data.student };
    delete safeStudent.token;
    writeStorage(window.localStorage, 'learniverse_student', JSON.stringify(safeStudent));
    const roll = safeStudent.roll_number;
    if (typeof roll === 'string' && roll) {
      writeStorage(window.localStorage, 'learniverse_roll_number', roll);
    }
  }
  window.dispatchEvent(new Event('learniverse_auth_change'));
}

export function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  const token = getAuthToken();
  return token ? { ...extraHeaders, Authorization: `Bearer ${token}` } : { ...extraHeaders };
}

function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(SESSION_LOCK, { mode: 'exclusive' }, operation) : operation();
}

export async function refreshAuthSession(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh;
  if (sessionCleared || !getCsrfToken()) return null;
  const version = sessionVersion;
  const previous = readTokenClaims(memoryToken);
  const refresh = withSessionLock(async () => {
    if (version !== sessionVersion) return null;
    const csrf = getCsrfToken();
    if (!csrf) return null;
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-Token': csrf },
    });
    if (version !== sessionVersion) return null;
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) clearAuthSession();
      return null;
    }
    const body = await res.json();
    if (version !== sessionVersion || typeof body?.token !== 'string') return null;
    const next = readTokenClaims(body.token);
    if (previous?.sid && (previous.sid !== next?.sid || previous.sub !== next?.sub)) {
      clearAuthSession();
      return null;
    }
    memoryToken = body.token;
    if (body.csrf_token) writeStorage(window.sessionStorage, CSRF_KEY, body.csrf_token);
    window.dispatchEvent(new Event('learniverse_auth_change'));
    return body.token as string;
  }).catch(() => null);
  inflightRefresh = refresh;
  try {
    return await refresh;
  } finally {
    if (inflightRefresh === refresh) inflightRefresh = null;
  }
}

export async function authorizedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url ?? String(input), window.location.href);
  if (url.origin !== window.location.origin) return fetch(input, init);

  const retryInput = request?.clone() ?? input;
  const headers = new Headers(init.headers ?? request?.headers);
  const version = sessionVersion;
  const couldRenew = !sessionCleared && Boolean(getCsrfToken());
  const retryableError = () => Response.json({ detail: 'Session renewal is temporarily unavailable. Please retry.' }, {
    status: 503,
    headers: { 'Retry-After': '2' },
  });
  const sessionExpired = () => Response.json({ detail: 'Your session expired. Please sign in again.' }, { status: 401 });
  const aborted = () => Boolean(init.signal?.aborted || request?.signal.aborted);
  const existing = getAuthToken();
  const token = existing ?? (couldRenew && !aborted() ? await refreshAuthSession() : null);
  if (version !== sessionVersion) return sessionExpired();
  if (couldRenew && !token && !aborted()) return retryableError();

  const send = (target: RequestInfo | URL, accessToken: string | null) => {
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    const requestHeaders = Object.fromEntries(headers.entries());
    if (headers.has('Authorization')) {
      delete requestHeaders.authorization;
      requestHeaders.Authorization = headers.get('Authorization')!;
    }
    const options: RequestInit = { ...init, credentials: init.credentials ?? 'include', headers: requestHeaders };
    return target instanceof Request ? fetch(target, options) : fetchApi(String(target), options);
  };

  const response = await send(input, token);
  if (response.status !== 401 || version !== sessionVersion || aborted() || !couldRenew || !existing) return response;

  const current = getAuthToken();
  const refreshed = current && current !== token ? current : await refreshAuthSession();
  if (version !== sessionVersion || aborted()) return response;
  return refreshed ? send(retryInput, refreshed) : retryableError();
}

/** Tests only: forget the in-memory session, as a fresh page load would. */
export function resetAuthStateForTests(): void {
  memoryToken = null;
  inflightRefresh = null;
  sessionCleared = false;
}

export function clearAuthSession(): void {
  sessionVersion++;
  sessionCleared = true;
  inflightRefresh = null;
  memoryToken = null;
  for (const key of ALL_AUTH_KEYS) {
    removeStorage(window.sessionStorage, key);
    removeStorage(window.localStorage, key);
  }
  window.dispatchEvent(new Event('learniverse_auth_change'));
}

export function logoutAuthSession(): Promise<void> {
  const token = memoryToken ?? getAuthToken();
  const csrf = getCsrfToken();
  const previousRefresh = inflightRefresh;
  clearAuthSession();
  const version = sessionVersion;

  const revoke = async () => {
    if (version !== sessionVersion) return;
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const currentCsrf = readCsrfCookie() ?? csrf;
    if (currentCsrf) headers['X-CSRF-Token'] = currentCsrf;
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers,
    });
  };
  const revokeSession = () => withSessionLock(revoke);
  return (previousRefresh ? previousRefresh.then(revokeSession) : revokeSession()).catch(() => undefined);
}
