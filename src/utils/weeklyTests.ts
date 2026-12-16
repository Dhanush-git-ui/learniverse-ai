/**
 * Weekly cumulative tests and student-built practice tests.
 *
 * The backend publishes them as ordinary scheduled tests, so they start, time, autosave
 * and submit through the usual assessment runner. These helpers add what is specific to
 * them: the weeks and topics a test covers, the practice builder and the per-week result.
 */
import { authorizedFetch } from '@/utils/apiAuth';

export interface WeekCoverage {
  week: number;
  title?: string;
  topics: string[];
  question_count?: number;
}

export interface WeeklyInfo {
  kind: 'scheduled' | 'practice';
  plan_id: string;
  plan_title: string;
  week?: number;
  timezone: string;
  weeks: WeekCoverage[];
}

export interface WeeklyPlan {
  plan: { id: string; title: string; timezone: string; current_week: number; total_weeks: number };
  released_weeks: WeekCoverage[];
}

export interface PracticeProblem {
  week: number;
  message: string;
}

export interface PracticePreview {
  weeks: WeekCoverage[];
  question_count: number;
  total_marks: number;
  duration_minutes: number;
  problems: PracticeProblem[];
}

export interface WeekScore {
  week: number;
  questions: number;
  correct: number;
  wrong: number;
  marks: number;
  max_marks: number;
  percentage: number;
}

export interface ReviseTopic {
  week: number;
  topic: string;
  missed: number;
  questions: number;
}

export interface WeeklyResult {
  score: { total: number; max_marks: number; percentage: number; attempted: number; question_count: number };
  weeks: WeekScore[];
  revise_topics: ReviseTopic[];
}

export interface PracticeHistoryItem {
  test_id: string;
  title: string;
  weeks: number[];
  created_at: string;
  ends_at: string;
  question_count: number;
  total_score: number;
  total_time: number;
  status: 'Not started' | 'In progress' | 'Submitted' | 'Expired';
  result?: WeeklyResult;
}

export function isWeeklyTestId(testId?: string | null): boolean {
  return Boolean(testId && /^scheduled-(weekly|practice)-/.test(testId));
}

/** "Week 2", "Weeks 1–4" for a run, "Weeks 1, 3, 5" otherwise. */
export function coverageLabel(weeks: number[]): string {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length === 0) return 'No weeks';
  if (sorted.length === 1) return `Week ${sorted[0]}`;
  const run = sorted.every((week, i) => i === 0 || week === sorted[i - 1] + 1);
  return run ? `Weeks ${sorted[0]}–${sorted[sorted.length - 1]}` : `Weeks ${sorted.join(', ')}`;
}

export class WeeklyApiError extends Error {
  constructor(message: string, readonly status: number, readonly problems: PracticeProblem[] = []) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await authorizedFetch(url, init);
  if (response.ok) return response.json();
  let message = 'Something went wrong. Try again.';
  let problems: PracticeProblem[] = [];
  try {
    const body = await response.json();
    const detail = body?.detail;
    if (typeof detail === 'string') message = detail;
    else if (detail && typeof detail.message === 'string') {
      message = detail.message;
      if (Array.isArray(detail.problems)) problems = detail.problems;
    }
  } catch {
    // Keep the generic message.
  }
  throw new WeeklyApiError(message, response.status, problems);
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const fetchWeeklyPlan = (signal?: AbortSignal) => call<WeeklyPlan>('/api/assessment/weekly/plan', { signal });

export const previewPractice = (weeks: number[], signal?: AbortSignal) =>
  call<PracticePreview>('/api/assessment/weekly/practice/preview', { ...json({ weeks }), signal });

export const createPractice = (weeks: number[], requestId: string) =>
  call<PracticePreview & { test_id: string }>('/api/assessment/weekly/practice', json({ weeks, request_id: requestId }));

export const fetchPracticeHistory = (signal?: AbortSignal) =>
  call<{ items: PracticeHistoryItem[] }>('/api/assessment/weekly/practice', { signal });

export const fetchWeeklyResult = (testId: string) =>
  call<WeeklyResult>(`/api/assessment/weekly/results/${encodeURIComponent(testId)}`);
