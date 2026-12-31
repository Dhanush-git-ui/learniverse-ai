/** Calls to /api/interview. Every function throws an Error with the server's message on failure. */
import { authorizedFetch, getAuthHeaders } from '@/utils/apiAuth';
import type {
  Difficulty, InterviewRound, InterviewSession, InterviewType, RoundResult, SessionSummary,
} from '@/types/interview';

export class InterviewApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authorizedFetch(`/api/interview${path}`, {
    ...init,
    headers: getAuthHeaders(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof data.detail === 'string'
      ? data.detail
      : Array.isArray(data.detail) && data.detail[0]?.msg
        ? String(data.detail[0].msg).replace(/^Value error, /, '')
        : 'Something went wrong. Try again.';
    throw new InterviewApiError(detail, response.status);
  }
  return data as T;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export interface AnswerBody {
  text: string;
  code?: string;
  language?: string;
  code_output?: string;
  /** Seconds spoken; left out when the answer was typed. */
  speaking_seconds?: number;
}

export interface StartOptions {
  type: InterviewType;
  company?: string;
  role?: string;
  difficulty?: Difficulty;
  question_count?: number;
  resume_text?: string;
  round_id?: string;
  candidate_name?: string;
  roll_number?: string;
}

export const interviewApi = {
  start: (options: StartOptions) => post<InterviewSession>('/start', options),
  answer: (id: string, body: AnswerBody & { turn: number }) =>
    post<InterviewSession>(`/sessions/${encodeURIComponent(id)}/answer`, body),
  finish: (id: string) => post<InterviewSession>(`/sessions/${encodeURIComponent(id)}/finish`),
  retry: (id: string, question: number, text: string) =>
    post<InterviewSession>(`/sessions/${encodeURIComponent(id)}/retry`, { question, text }),
  focusLost: (id: string) => post<{ ok: boolean }>(`/sessions/${encodeURIComponent(id)}/focus-lost`),
  session: (id: string) => call<InterviewSession>(`/sessions/${encodeURIComponent(id)}`),
  history: () => call<{ sessions: SessionSummary[]; daily_limit: number }>('/sessions'),
  round: (id: string) => call<InterviewRound & { server_time: string }>(`/rounds/${encodeURIComponent(id)}`),
  async readResume(file: File): Promise<string> {
    const response = await authorizedFetch(`/api/interview/resume?filename=${encodeURIComponent(file.name)}`, {
      method: 'POST', headers: getAuthHeaders({ 'Content-Type': 'application/octet-stream' }), body: file,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new InterviewApiError(typeof data.detail === 'string' ? data.detail : 'Could not read this file.', response.status);
    return data.text as string;
  },
  admin: {
    rounds: () => call<{ rounds: InterviewRound[] }>('/admin/rounds'),
    createRound: (body: Record<string, unknown>) => post<InterviewRound>('/admin/rounds', body),
    closeRound: (id: string) => post<InterviewRound>(`/admin/rounds/${encodeURIComponent(id)}/close`),
    results: (id: string) => call<{ round: InterviewRound; results: RoundResult[] }>(`/admin/rounds/${encodeURIComponent(id)}/results`),
    session: (id: string) => call<InterviewSession>(`/admin/sessions/${encodeURIComponent(id)}`),
    makeReport: (id: string) => post<InterviewSession>(`/admin/sessions/${encodeURIComponent(id)}/report`),
    async downloadCsv(id: string, filename: string) {
      const response = await authorizedFetch(`/api/interview/admin/rounds/${encodeURIComponent(id)}/results.csv`, { headers: getAuthHeaders() });
      if (!response.ok) throw new InterviewApiError('Could not download the results.', response.status);
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement('a'), { href: url, download: filename });
      link.click();
      URL.revokeObjectURL(url);
    },
  },
};

/** Run code on the existing practice runner and return what the program printed. */
export async function runInterviewCode(language: string, code: string, stdin: string): Promise<string> {
  const response = await authorizedFetch('/api/code/execute-raw', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ language, files: [{ content: code }], stdin }),
  });
  const data = await response.json().catch(() => ({}));
  const run = data.run || {};
  const compileError = data.compile?.stderr || '';
  if (!response.ok && !run.stderr) return `Error: ${typeof data.detail === 'string' ? data.detail : 'the code runner is unavailable.'}`;
  const out = [compileError, run.stdout || '', run.stderr ? `\n${run.stderr}` : ''].join('').trim();
  return out || '(no output)';
}
