/** Browser storage for the attempt id and the local draft. The server stays the source of truth. */

export function readAttemptStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeAttemptStorage(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The server remains the source of truth when browser storage is unavailable.
  }
}
