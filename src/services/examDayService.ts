import { authorizedFetch, getAuthHeaders } from '../utils/apiAuth';
import type { ViolationEntry } from '../components/admin/ViolationReasons';

const BASE = '/api/admin/exam-day';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authorizedFetch(`${BASE}${path}`, {
    ...init,
    headers: getAuthHeaders({ 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) }),
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      // Keep the status-based message when the backend does not return JSON.
    }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}

const testPath = (testId: string, rest: string) => `/tests/${encodeURIComponent(testId)}${rest}`;

export type LiveCounts = {
  assigned: number; joined: number; writing: number; submitted: number; flagged: number; not_started: number;
};

export const fetchLiveCounts = (testIds: string[]) =>
  request<{ counts: Record<string, LiveCounts> }>(`/counts?ids=${encodeURIComponent(testIds.join(','))}`);

export type FlaggedAttempt = {
  session_id: string; roll_number: string; name: string; status: string;
  /** flagged (waiting), disqualified (closed at the strike limit), or what an admin decided. */
  review: string; finished: boolean; violations: number; violation_log: ViolationEntry[];
  total_marks: number | null; started_at: string; submitted_at: string;
};

export const fetchFlaggedAttempts = (testId: string) =>
  request<{ id: string; title: string; waiting: number; items: FlaggedAttempt[] }>(testPath(testId, '/flagged'));

export const resumeAttempt = (testId: string, sessionId: string, minutes: number | null, reason: string) =>
  request<{ session_id: string; status: 'started'; minutes: number; deadline_at: string }>(
    testPath(testId, `/attempts/${encodeURIComponent(sessionId)}/resume`),
    { method: 'POST', body: JSON.stringify({ ...(minutes ? { minutes } : {}), reason }) },
  );

export type AbsentStudent = { roll_number: string; name: string; batch: string; department: string; section: string };

export const fetchAbsentStudents = (testId: string) =>
  request<{ id: string; title: string; assigned: number; absent: number; starts_at: string;
    minutes_since_start: number | null; students: AbsentStudent[] }>(testPath(testId, '/absent'));

/** Saves the results workbook (best attempt per student, sheets by batch and by department). */
export async function downloadResultsWorkbook(testId: string, title: string): Promise<void> {
  const response = await authorizedFetch(`${BASE}${testPath(testId, '/results.xlsx')}`, { headers: getAuthHeaders() });
  if (!response.ok) {
    let detail = `Could not download the results (${response.status}). Please retry.`;
    try {
      const body = await response.json();
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      // Not JSON: keep the message above.
    }
    throw new Error(detail);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title.replace(/[^\w -]+/g, '_').trim() || 'test'} - results.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
