/**
 * Centralized API authentication & session lifecycle helper (LEV-011).
 * - Short-lived access JWT + CSRF metadata kept in sessionStorage (ephemeral tab storage).
 * - Long-lived rotating refresh credentials stay inside HttpOnly cookie (/api/auth).
 * - Falls back cleanly to legacy localStorage keys only when pre-existing fixtures set them.
 */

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

let inflightRefresh: Promise<string | null> | null = null;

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

export function isTokenExpired(token: string | null): boolean {
  if (!token) return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    const payload = JSON.parse(jsonPayload);
    if (payload.role === 'student' && payload.student_identity_version !== 2) return true;
    if (payload.exp && typeof payload.exp === 'number') {
      return Date.now() >= payload.exp * 1000;
    }
    return false;
  } catch {
    return false;
  }
}

function stripTokenFromStoredProfile(storage: Storage | undefined, key: string): string | null {
  const raw = readStorage(storage, key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.token) {
      if (isTokenExpired(parsed.token)) {
        delete parsed.token;
        writeStorage(storage, key, JSON.stringify(parsed));
      } else {
        return parsed.token;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function getAuthToken(): string | null {
  try {
    const sessionDirect = readStorage(window.sessionStorage, TOKEN_KEY);
    if (sessionDirect) {
      if (isTokenExpired(sessionDirect)) {
        removeStorage(window.sessionStorage, TOKEN_KEY);
      } else {
        return sessionDirect;
      }
    }

    const localDirect = readStorage(window.localStorage, TOKEN_KEY);
    if (localDirect) {
      if (isTokenExpired(localDirect)) {
        removeStorage(window.localStorage, TOKEN_KEY);
      } else {
        return localDirect;
      }
    }

    for (const storage of [window.sessionStorage, window.localStorage]) {
      for (const key of PROFILE_KEYS) {
        const candidate = stripTokenFromStoredProfile(storage, key);
        if (candidate) return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function getCsrfToken(): string | null {
  const fromSession = readStorage(window.sessionStorage, CSRF_KEY);
  if (fromSession) return fromSession;
  try {
    const match = document.cookie.match(/(?:^|;\s*)learniverse_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

export interface AuthSessionPayload {
  token: string;
  csrf_token?: string;
  student?: Record<string, unknown>;
  user?: Record<string, unknown>;
}

export function setAuthSession(data: AuthSessionPayload): void {
  if (!data?.token) return;
  writeStorage(window.sessionStorage, TOKEN_KEY, data.token);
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

export async function refreshAuthSession(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = (async () => {
    try {
      const headers: Record<string, string> = {};
      const csrf = getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          clearAuthSession();
        }
        return null;
      }
      const body = await res.json();
      if (!body?.token) return null;
      writeStorage(window.sessionStorage, TOKEN_KEY, body.token);
      if (body.csrf_token) {
        writeStorage(window.sessionStorage, CSRF_KEY, body.csrf_token);
      }
      window.dispatchEvent(new Event('learniverse_auth_change'));
      return body.token as string;
    } catch {
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();
  return inflightRefresh;
}

export async function authorizedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const initialHeaders = new Headers(init.headers || {});
  const token = getAuthToken();
  if (token && !initialHeaders.has('Authorization')) {
    initialHeaders.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(input, { ...init, credentials: init.credentials ?? 'include', headers: initialHeaders });
  if (response.status !== 401) return response;

  const refreshed = await refreshAuthSession();
  if (!refreshed) return response;

  const retryHeaders = new Headers(init.headers || {});
  retryHeaders.set('Authorization', `Bearer ${refreshed}`);
  return fetch(input, { ...init, credentials: init.credentials ?? 'include', headers: retryHeaders });
}

export function clearAuthSession(): void {
  for (const key of ALL_AUTH_KEYS) {
    removeStorage(window.sessionStorage, key);
    removeStorage(window.localStorage, key);
  }
  window.dispatchEvent(new Event('learniverse_auth_change'));
}

export function logoutAuthSession(): void {
  const token = getAuthToken();
  const csrf = getCsrfToken();
  clearAuthSession();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (csrf) headers['X-CSRF-Token'] = csrf;
  try {
    void fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers,
    })?.catch?.(() => undefined);
  } catch {
    // Client session is already cleared.
  }
}
