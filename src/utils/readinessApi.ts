/** Calls to /api/readiness. Errors carry the server's message. */
import type {
  AdminStudentReadiness, ClassReadiness, ClassStudent, EvidenceInput, EvidenceItem, EvidenceStatus, InterviewSummary,
  ReadinessHistory, ReadinessSettings, ReadinessView, ReviewItem, SettingsResponse,
} from '@/types/readiness';
import { authorizedFetch } from '@/utils/apiAuth';
import { csvCell } from '@/utils/teacherApi';

const BASE = '/api/readiness';
const FAILED = 'Placement readiness could not be loaded. Try again.';

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await authorizedFetch(`${BASE}${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail;
    throw new Error(typeof detail === 'string' ? detail.replace(/^Value error, /, '') : FAILED);
  }
  return data as T;
}

const id = encodeURIComponent;

/** Cache key of a signed-in student's own data. It names the student, so the next person to sign in on this tab never sees it. */
export function myKey(part: string): string[] {
  let student = '';
  try {
    student = JSON.parse(localStorage.getItem('learniverse_student') || 'null')?.roll_number ?? '';
  } catch {
    // A broken profile is treated as unknown.
  }
  return ['readiness', student, part];
}

export const readinessApi = {
  mine: async (refresh = false) => {
    const view = await call<ReadinessView>(`/me${refresh ? '?refresh=true' : ''}`);
    // A page served in place of the API answers 200 with no scores. That is an error, not a readiness.
    if (!view.overall) throw new Error(FAILED);
    return view;
  },
  setTarget: (company: string | null) => call<void>('/me/target', 'PUT', { company }),
  history: () => call<ReadinessHistory>('/me/history'),
  interviews: () => call<InterviewSummary>('/me/interviews'),
  evidence: () => call<{ items: EvidenceItem[] }>('/me/evidence'),
  addEvidence: (entry: EvidenceInput) => call<EvidenceItem>('/me/evidence', 'POST', entry),
  deleteEvidence: (evidence: string) => call<void>(`/me/evidence/${id(evidence)}`, 'DELETE'),

  students: () => call<ClassReadiness>('/admin/students'),
  recalculate: () => call<{ students: number }>('/admin/recalculate', 'POST'),
  student: (key: string) => call<AdminStudentReadiness>(`/admin/students/${id(key)}`),
  addInterview: (key: string, criteria: Record<string, number>, notes: string) =>
    call<void>(`/admin/students/${id(key)}/interviews`, 'POST', { criteria, notes }),
  reviews: (status: EvidenceStatus) => call<{ items: ReviewItem[] }>(`/admin/evidence?status=${status}`),
  review: (evidence: string, accepted: boolean, score: number | null, feedback: string) =>
    call<void>(`/admin/evidence/${id(evidence)}/review`, 'POST', { accepted, score, feedback }),
  settings: () => call<SettingsResponse>('/admin/settings'),
  settingsVersion: (version: number) => call<{ settings: ReadinessSettings }>(`/admin/settings/${version}`),
  saveSettings: (base_version: number, note: string, settings: ReadinessSettings) =>
    call<{ version_id: number }>('/admin/settings', 'PUT', { base_version, note, settings }),
};

/** One row per student: details, overall, every skill and every company. An empty cell means not evaluated. */
export function readinessCsv(students: ClassStudent[], data: Pick<ClassReadiness, 'skills' | 'companies'>): string {
  const names = Object.fromEntries(data.companies.map(c => [c.slug, c.name]));
  const header = ['Roll number', 'Name', 'Branch', 'Year', 'Section', 'Overall PRI', 'Classification', 'Evaluated %', 'Target company',
    ...data.skills.map(s => s.label), ...data.companies.flatMap(c => [`${c.name} readiness`, `${c.name} status`]), 'Calculated on'];
  const rows = students.map(s => [s.roll_number, s.name, s.branch, s.year, s.section, s.overall, s.classification, s.coverage,
    s.target ? names[s.target] ?? '' : '', ...data.skills.map(k => s.skills[k.key]),
    ...data.companies.flatMap(c => [s.companies[c.slug]?.score, s.companies[c.slug]?.status]), s.calculated_on]);
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
}
