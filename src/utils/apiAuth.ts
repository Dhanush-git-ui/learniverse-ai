/**
 * Centralized API authentication helper.
 * Attaches Bearer JWT authentication from logged-in session,
 * Browser requests authenticate with a server-issued Bearer token only.
 */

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

export function getAuthToken(): string | null {
  try {
    const direct = localStorage.getItem('learniverse_token');
    if (direct) {
      if (isTokenExpired(direct)) {
        localStorage.removeItem('learniverse_token');
      } else {
        return direct;
      }
    }
    const studentRaw = localStorage.getItem('learniverse_student');
    if (studentRaw) {
      const parsed = JSON.parse(studentRaw);
      if (parsed?.token) {
        if (isTokenExpired(parsed.token)) {
          delete parsed.token;
          localStorage.setItem('learniverse_student', JSON.stringify(parsed));
        } else {
          return parsed.token;
        }
      }
    }
    const userRaw = localStorage.getItem('learniverse_user');
    if (userRaw) {
      const parsed = JSON.parse(userRaw);
      if (parsed?.token) {
        if (isTokenExpired(parsed.token)) {
          delete parsed.token;
          localStorage.setItem('learniverse_user', JSON.stringify(parsed));
        } else {
          return parsed.token;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  const token = getAuthToken();
  return token ? { ...extraHeaders, Authorization: `Bearer ${token}` } : { ...extraHeaders };
}

export function clearAuthSession() {
  for (const key of [
    'learniverse_token', 'learniverse_student', 'learniverse_user', 'learniverse_roll_number',
    'learniverse_student_name', 'learniverse_streak', 'learniverse_admin_authed',
  ]) {
    localStorage.removeItem(key);
  }
  window.dispatchEvent(new Event('learniverse_auth_change'));
}
