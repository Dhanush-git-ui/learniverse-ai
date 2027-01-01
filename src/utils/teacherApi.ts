/** Calls to the teacher dashboard API (/api/analytics/admin/teacher). Errors carry the server's message. */
import { authorizedFetch, getAuthHeaders } from '@/utils/apiAuth';
import type {
  CodingHistoryItem, CohortFilters, FilterOptions, Overview, QuizInsights, StudentReport, StudentRow,
  Top100Insights, Top100ProblemDetail,
} from '@/types/teacher';

export class TeacherApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  const response = await authorizedFetch(`${path}${query ? `?${query}` : ''}`, { headers: getAuthHeaders() });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : 'Student analytics could not be loaded. Try again.';
    throw new TeacherApiError(detail, response.status);
  }
  return data as T;
}

const BASE = '/api/analytics/admin/teacher';
const cohort = (f: CohortFilters) => ({ branch: f.branch, year: f.year, section: f.section });

export const teacherApi = {
  filters: () => get<FilterOptions>(`${BASE}/filters`),
  overview: (f: CohortFilters) => get<Overview>(`${BASE}/overview`, cohort(f)),
  students: (f: CohortFilters, search = '') =>
    get<{ students: StudentRow[]; total: number }>(`${BASE}/students`, { ...cohort(f), search }),
  top100: (f: CohortFilters) => get<Top100Insights>(`${BASE}/top100`, cohort(f)),
  top100Problem: (id: string, f: CohortFilters) =>
    get<Top100ProblemDetail>(`${BASE}/top100/${encodeURIComponent(id)}`, cohort(f)),
  quizzes: (f: CohortFilters) => get<QuizInsights>(`${BASE}/quizzes`, cohort(f)),
  report: (roll: string) => get<StudentReport>(`${BASE}/student/${encodeURIComponent(roll)}`),
  /** Coding history with code-similarity flags, from the existing per-student endpoint. */
  coding: async (roll: string) => {
    const data = await get<{ data: { coding_history?: CodingHistoryItem[] } | null }>(
      `/api/analytics/admin/student/${encodeURIComponent(roll)}`);
    return data.data?.coding_history ?? [];
  },
};

const CSV_COLUMNS: [keyof StudentRow | 'risk_level' | 'risk_reasons', string][] = [
  ['roll_number', 'Roll number'], ['name', 'Name'], ['email', 'Email'], ['branch', 'Branch'], ['year', 'Year'],
  ['section', 'Section'], ['top100_solved', 'Top-100 solved'], ['top100_attempted', 'Top-100 attempted'],
  ['topics_covered', 'Topics covered'], ['quiz_answered', 'Quiz answers'], ['quiz_accuracy', 'Quiz accuracy %'],
  ['tests_taken', 'Tests taken'], ['avg_test_pct', 'Average test %'], ['interviews_taken', 'Interviews'],
  ['avg_interview_score', 'Average interview score'], ['tutor_messages', 'Tutor questions'],
  ['study_minutes', 'Study minutes'], ['last_active_at', 'Last active'], ['risk_level', 'Status'],
  ['risk_reasons', 'Why'],
];

export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  // Quote everything and neutralise spreadsheet formulas.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function studentsToCsv(rows: StudentRow[]): string {
  const lines = [CSV_COLUMNS.map(([, label]) => csvCell(label)).join(',')];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map(([key]) => {
      if (key === 'risk_level') return csvCell(row.risk.level);
      if (key === 'risk_reasons') return csvCell(row.risk.reasons.join('; '));
      return csvCell(row[key]);
    }).join(','));
  }
  return lines.join('\r\n');
}

export function downloadText(text: string, filename: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
