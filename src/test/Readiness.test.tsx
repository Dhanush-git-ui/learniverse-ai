import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groups } from '@/components/admin/readiness/Institution';
import { settingsProblems } from '@/components/admin/readiness/SettingsPage';
import { filterStudents } from '@/components/admin/readiness/Students';
import { summaryLines } from '@/components/readiness/Overview';
import { monthly } from '@/components/readiness/Progress';
import AdminReadiness from '@/pages/AdminReadiness';
import ReadinessPage from '@/pages/ReadinessPage';
import type { ClassReadiness, ClassStudent, CompanyReadiness, Criterion, ReadinessSettings, ReadinessView, SettingsResponse } from '@/types/readiness';
import { myKey, readinessCsv } from '@/utils/readinessApi';

const criterion = (skill: string, label: string, score: number | null, required: number): Criterion => ({
  skill, label, score, required, weight: 50, gap: score === null ? null : score - required,
  level: score === null ? 'not_evaluated' : score >= required ? 'above' : score >= required - 10 ? 'close' : 'below',
});

function company(slug: string, name: string, type: 'service' | 'product', criteria: Criterion[]): CompanyReadiness {
  const missing = criteria.filter(c => c.score === null).map(c => c.label);
  return {
    slug, name, type, criteria, missing, complete: !missing.length, score: 80, status: missing.length ? 'Insufficient data' : 'Good',
    meets_all: !missing.length && criteria.every(c => c.gap! >= 0), change: null, steps: [], verified: false, source: 'Not an official cutoff.',
    process: 'One online test.', links: ['https://example.test/careers'], eligibility: { min_cgpa: 6, max_backlogs: 0, branches: [], notes: '' },
  };
}

const view: ReadinessView = {
  overall: { score: 67, classification: 'Developing', coverage: 70, parameters: [
    { key: 'dsa', label: 'DSA and problem solving', weight: 20, skills: ['dsa'], score: 70 },
    { key: 'experience', label: 'Practical experience', weight: 10, skills: ['experience'], score: null }] },
  change: { since: '2026-12-01', previous: 60, points: 7, settings_changed: false },
  skills: [{ key: 'dsa', label: 'DSA', score: 70, sources: [], weak_topics: [], pending: 0 }],
  companies: [company('tcs', 'TCS', 'service', [criterion('aptitude', 'Aptitude', 69, 75), criterion('dsa', 'DSA', 70, 55)]),
    company('google', 'Google', 'product', [criterion('dsa', 'DSA', 70, 90), criterion('interview', 'Interview performance', null, 80)])],
  target: 'tcs', settings_version: 1, calculated_at: '2027-01-01T00:00:00Z',
  next_steps: [{ skill: 'aptitude', label: 'Aptitude', title: 'Practise quantitative aptitude', why: 'Improve by 6 points', path: '/topics/quantitative-aptitude', weak_topics: [] }],
};

const student = (over: Partial<ClassStudent>): ClassStudent => ({
  key: 'A', roll_number: 'A', name: 'Sample', branch: 'CSE', year: '4th Year', section: 'A', overall: 70, classification: 'Developing', coverage: 80,
  skills: { dsa: 70 }, companies: { tcs: { score: 80, status: 'Good', complete: true, meets_all: false } }, target: null, current_settings: true, calculated_on: '2027-01-01', ...over,
});
const classData: ClassReadiness = {
  students: [student({}), student({ key: 'B', roll_number: 'B', name: '=cmd()', overall: 40, classification: 'Below average', branch: 'ECE' }),
    student({ key: 'C', roll_number: 'C', overall: null, classification: null, skills: { dsa: null }, companies: {} })],
  pending_reviews: 2, settings_version: 1, last_calculated: '2027-01-01T00:00:00Z', skills: [{ key: 'dsa', label: 'DSA' }],
  companies: [{ slug: 'tcs', name: 'TCS' }], classes: ['Excellent', 'Strong', 'Developing', 'Below average', 'Critical'],
};
const settings: ReadinessSettings = {
  weights: { dsa: 100 },
  companies: [{ slug: 'tcs', name: 'TCS', type: 'service', active: true, verified: false, source: 'Estimate', process: '', links: [],
    benchmarks: { aptitude: { required: 75, weight: 60 }, dsa: { required: 55, weight: 40 } }, eligibility: { min_cgpa: null, max_backlogs: null, branches: [], notes: '' } }],
};
const settingsResponse: SettingsResponse = {
  version_id: 1, settings, versions: [{ version_id: 1, note: 'Starting estimates', created_by: 'Learniverse', created_at: '2027-01-01T00:00:00Z' }],
  parameters: [{ key: 'dsa', label: 'DSA and problem solving' }], benchmark_skills: [{ key: 'aptitude', label: 'Aptitude' }, { key: 'dsa', label: 'DSA' }],
};

type Call = { method: string; path: string; body: unknown };

function open(page: 'student' | 'admin', path: string, answers: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const at = new URL(String(input instanceof Request ? input.url : input), window.location.href).pathname.replace('/api/readiness', '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path: at, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method !== 'GET') return new Response(null, { status: 204 });
    return at in answers ? Response.json(answers[at]) : Response.json({ detail: 'Not available.' }, { status: 503 });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path={page === 'student' ? '/readiness/*' : '/admin/readiness/*'} element={page === 'student' ? <ReadinessPage /> : <AdminReadiness />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('student pages', () => {
  it('says where the student stands and never shows a missing area as zero', async () => {
    open('student', '/readiness', { '/me': view });
    expect(await screen.findByText('Your placement readiness is 67/100')).toBeInTheDocument();
    expect(screen.getByText('Aptitude is 6 points below the TCS benchmark.')).toBeInTheDocument();
    expect(screen.getByText('DSA is 15 points above the TCS benchmark.')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Practical experience' })).toHaveAttribute('aria-valuetext', 'Not evaluated');
  });

  it('asks for more data instead of giving a score', async () => {
    open('student', '/readiness', { '/me': { ...view, change: null, overall: { ...view.overall, score: null, classification: null, coverage: 25 } } });
    expect(await screen.findByText('Not enough data for a score yet')).toBeInTheDocument();
    expect(screen.getByText(/So far 25% is/)).toBeInTheDocument();
  });

  it('filters companies and saves a target', async () => {
    const calls = open('student', '/readiness/companies', { '/me': view });
    await screen.findByRole('heading', { name: 'TCS' });
    fireEvent.click(screen.getByRole('button', { name: 'Product' }));
    expect(screen.queryByRole('heading', { name: 'TCS' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Set as target.*Google/ }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'PUT', path: '/me/target', body: { company: 'google' } }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.getByText(/No company matches/)).toBeInTheDocument();
  });

  it('labels estimated benchmarks and links the source', async () => {
    open('student', '/readiness/companies/google', { '/me': view });
    expect(await screen.findByText('Estimated benchmarks.')).toBeInTheDocument();
    expect(screen.getByText(/Not evaluated yet: Interview performance/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'example.test' })).toHaveAttribute('href', 'https://example.test/careers');
  });

  it('shows the error and a way to retry', async () => {
    open('student', '/readiness', {});
    expect(await screen.findByRole('alert')).toHaveTextContent('Not available.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('keeps each student in a separate cache', () => {
    localStorage.setItem('learniverse_student', JSON.stringify({ roll_number: 'ONE' }));
    const first = myKey('me');
    localStorage.setItem('learniverse_student', JSON.stringify({ roll_number: 'TWO' }));
    expect(myKey('me')).not.toEqual(first);
  });
});

describe('staff pages', () => {
  it('blocks a save until the weights add up, then saves against the version that was read', async () => {
    const calls = open('admin', '/admin/readiness/settings', { '/admin/settings': settingsResponse, '/admin/students': classData });
    const weight = await screen.findByLabelText('Aptitude weight');
    fireEvent.change(weight, { target: { value: '50' } });
    const bar = within(screen.getByRole('region', { name: 'Unsaved changes' }));
    expect(bar.getByText(/weights of TCS add up to 90/)).toBeInTheDocument();
    expect(bar.getByRole('button', { name: 'Save as a new version' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('DSA weight'), { target: { value: '50' } });
    fireEvent.click(bar.getByRole('button', { name: 'Save as a new version' }));
    await waitFor(() => expect(calls.find(c => c.method === 'PUT')?.body).toMatchObject({ base_version: 1 }));
  });

  it('will not accept an entry without a score or refuse one without a reason', async () => {
    const item = { evidence_id: 'e1', kind: 'project', title: 'App', description: '', link: '', status: 'pending', score: null, feedback: '',
      created_at: '2027-01-01T00:00:00Z', student_key: 'A', name: 'Sample', roll_number: 'A', branch: 'CSE' };
    const calls = open('admin', '/admin/readiness/reviews', { '/admin/evidence': { items: [item] }, '/admin/students': classData });
    const accept = await screen.findByRole('button', { name: /^Accept/ });
    expect(accept).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Don.t accept/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Score / 100'), { target: { value: '70' } });
    fireEvent.click(accept);
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', path: '/admin/evidence/e1/review', body: { accepted: true, score: 70, feedback: '' } }));
  });

  it('compares departments using evaluated students only', async () => {
    open('admin', '/admin/readiness', { '/admin/students': classData });
    expect(await screen.findByText('Compare groups')).toBeInTheDocument();
    expect(groups(classData.students, 'branch', 'overall')).toEqual([
      { name: 'CSE', students: 2, scored: 1, average: 70, needing: 0 }, { name: 'ECE', students: 1, scored: 1, average: 40, needing: 1 }]);
  });
});

describe('numbers and exports', () => {
  it('finds the students who need preparation', () => {
    expect(filterStudents(classData.students, new URLSearchParams('show=preparation')).map(s => s.key)).toEqual(['B']);
    expect(filterStudents(classData.students, new URLSearchParams('show=unscored')).map(s => s.key)).toEqual(['C']);
    expect(filterStudents(classData.students, new URLSearchParams('branch=CSE')).map(s => s.key)).toEqual(['A', 'C']);
  });

  it('exports blanks for missing scores and defuses spreadsheet formulas', () => {
    const [header, , second, third] = readinessCsv(classData.students, classData).split('\r\n');
    expect(header).toContain('"TCS readiness","TCS status"');
    expect(second).toContain(`"'=cmd()"`);
    expect(third).toContain('"A","","","80","","",');
  });

  it('reports monthly change from the last score of each month', () => {
    const point = (day: string, overall: number | null) => ({ day, overall, version: 1, coverage: 50, skills: {}, companies: {} });
    expect(monthly([point('2026-11-02', 40), point('2026-11-28', 50), point('2026-12-05', null), point('2027-01-01', 57)])).toEqual([
      { month: '2027-01', score: 57, change: 7 }, { month: '2026-11', score: 50, change: null }]);
  });

  it('counts a company as met only when it is', () => {
    expect(summaryLines(view)[0]).toBe('You are meeting the benchmarks of 0 of 2 companies. 1 cannot be judged fully yet.');
  });

  it('wants a source before benchmarks are called checked', () => {
    expect(settingsProblems(settings)).toEqual([]);
    const checked = { ...settings, companies: [{ ...settings.companies[0], verified: true, source: ' ' }] };
    expect(settingsProblems(checked)).toEqual(['Say who confirmed the benchmarks of TCS.']);
  });
});
