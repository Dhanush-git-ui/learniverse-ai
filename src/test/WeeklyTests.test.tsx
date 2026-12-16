import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { StudentAssessments } from '@/components/dashboard/StudentAssessments';
import { WeeklyResultPanel } from '@/components/dashboard/WeeklyTests';
import { setAuthSession } from '@/utils/apiAuth';
import type { PublishedAssessment } from '@/utils/scheduledAssessment';
import { coverageLabel } from '@/utils/weeklyTests';

const TOPICS: Record<number, string[]> = {
  1: ['Percentages', 'Averages'],
  2: ['Ratios', 'Time and Work'],
  3: ['Syllogisms', 'Blood Relations'],
  4: ['Puzzles', 'Series'],
  5: ['Reading Comprehension', 'Spotting Errors'],
};
const weeks = (numbers: number[], perWeek?: (week: number) => number) =>
  numbers.map(week => ({ week, title: `Block ${week}`, topics: TOPICS[week], question_count: perWeek?.(week) }));

const weekFourTest: PublishedAssessment = {
  test_id: 'scheduled-weekly-placement-core-w4',
  title: 'Week 4 cumulative test',
  role_name: 'Placement core',
  description: 'Covers Weeks 1–4 of Placement core.',
  total_time: 30,
  question_count: 20,
  total_score: 20,
  starts_at: '2026-12-12T03:30:00+00:00',
  ends_at: '2026-12-13T15:30:00+00:00',
  weekly: {
    kind: 'scheduled', plan_id: 'placement-core', plan_title: 'Placement core', week: 4, timezone: 'Asia/Kolkata',
    weeks: weeks([1, 2, 3, 4], week => (week === 4 ? 8 : 4)),
  },
};

const plan = {
  plan: { id: 'placement-core', title: 'Placement core', timezone: 'Asia/Kolkata', current_week: 5, total_weeks: 8 },
  released_weeks: weeks([1, 2, 3, 4, 5]),
};

function Location() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}

function renderAssessments(tests: PublishedAssessment[], now = '2026-12-12T05:00:00Z') {
  vi.setSystemTime(new Date(now));
  setAuthSession({ token: 'test-token', student: { roll_number: 'WEEK00001', name: 'Test Student' } });
  return render(
    <MemoryRouter initialEntries={['/dashboard']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/dashboard" element={<StudentAssessments tests={tests} state="ready" clockOffset={0} onRefresh={() => {}} />} />
        <Route path="/assessment" element={<Location />} />
      </Routes>
    </MemoryRouter>,
  );
}

type Handler = (url: string, body: { weeks?: number[]; request_id?: string } | null) => Response | undefined;

function stubApi(handler: Handler = () => undefined) {
  const calls: { url: string; body: { weeks?: number[]; request_id?: string } | null }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    const handled = handler(url, body);
    if (handled) return handled;
    if (url === '/api/assessment/weekly/plan') return Response.json(plan);
    if (url === '/api/assessment/weekly/practice' && !body) return Response.json({ items: [] });
    if (url === '/api/assessment/weekly/practice/preview') {
      const selected = body?.weeks ?? [];
      return Response.json({
        weeks: weeks(selected, () => 5), question_count: selected.length * 5, total_marks: selected.length * 5,
        duration_minutes: Math.ceil(selected.length * 7.5), problems: [],
      });
    }
    return Response.json({ detail: 'Not found' }, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

it('labels week coverage compactly', () => {
  expect(coverageLabel([4, 1, 2, 3])).toBe('Weeks 1–4');
  expect(coverageLabel([5, 1, 3])).toBe('Weeks 1, 3, 5');
  expect(coverageLabel([2])).toBe('Week 2');
});

it('shows the Week 4 weekend test with every week, topic, count, mark, duration and window before starting', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubApi();
  renderAssessments([weekFourTest]);
  const card = within((await screen.findByRole('heading', { name: 'Week 4 cumulative test' })).closest('article')!);
  expect(card.getByText('Covers Weeks 1–4 · 8 topics')).toBeInTheDocument();
  for (const week of [1, 2, 3]) {
    expect(card.getByText(TOPICS[week].join(', '))).toBeInTheDocument();
  }
  expect(card.getByText('(this week)')).toBeInTheDocument();
  expect(card.getByText('20 questions')).toBeInTheDocument();
  expect(card.getByText('20 marks')).toBeInTheDocument();
  expect(card.getByText('30 min')).toBeInTheDocument();
  expect(card.getByText(/12 Dec 2026.*9:00 am – 13 Dec 2026.*9:00 pm IST/i)).toBeInTheDocument();
  expect(card.getByRole('link', { name: 'Start test: Week 4 cumulative test' }))
    .toHaveAttribute('href', '/assessment?trainerTestId=scheduled-weekly-placement-core-w4');

  // The existing filters include it.
  fireEvent.click(screen.getByRole('button', { name: /^Open/ }));
  expect(screen.getByRole('heading', { name: 'Week 4 cumulative test' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Upcoming/ }));
  expect(screen.queryByRole('heading', { name: 'Week 4 cumulative test' })).not.toBeInTheDocument();
});

it('builds a practice test from weeks 1 and 3 and opens it in the runner', async () => {
  const calls = stubApi(url =>
    url === '/api/assessment/weekly/practice' && calls.at(-1)?.body
      ? Response.json({ test_id: 'scheduled-practice-abc' }, { status: 201 })
      : undefined);
  renderAssessments([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Build practice test' }));
  const dialog = within(await screen.findByRole('dialog'));
  for (const week of [1, 2, 3, 4, 5]) expect(dialog.getByText(TOPICS[week].join(', '))).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: /start practice test/i })).toBeDisabled();

  fireEvent.click(dialog.getByRole('checkbox', { name: 'Week 1' }));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Week 3' }));
  expect(await dialog.findByText('10 questions · 10 marks · 15 min')).toBeInTheDocument();
  expect(dialog.getByText('Covers Weeks 1, 3')).toBeInTheDocument();
  const previews = calls.filter(call => call.url.endsWith('/practice/preview'));
  expect(previews.at(-1)?.body?.weeks).toEqual([1, 3]);

  fireEvent.click(dialog.getByRole('button', { name: /start practice test/i }));
  expect(await screen.findByTestId('location')).toHaveTextContent('/assessment?trainerTestId=scheduled-practice-abc');
  const create = calls.find(call => call.url === '/api/assessment/weekly/practice' && call.body);
  expect(create?.body?.weeks).toEqual([1, 3]);
  expect(create?.body?.request_id).toMatch(/^[0-9a-f-]{36}$/);
});

it('selects every released week at once', async () => {
  const calls = stubApi();
  renderAssessments([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Build practice test' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Select all weeks' }));
  expect(await dialog.findByText('Covers Weeks 1–5')).toBeInTheDocument();
  await waitFor(() => expect(calls.filter(c => c.url.endsWith('/preview')).at(-1)?.body?.weeks).toEqual([1, 2, 3, 4, 5]));
});

it('names the week that lacks questions and does not start', async () => {
  stubApi((url, body) =>
    url.endsWith('/practice/preview')
      ? Response.json({
          weeks: weeks(body?.weeks ?? [], () => 5), question_count: 10, total_marks: 10, duration_minutes: 15,
          problems: [{ week: 5, message: 'Week 5 needs 5 questions but the bank has only 2 for its topics (Reading Comprehension, Spotting Errors).' }],
        })
      : undefined);
  renderAssessments([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Build practice test' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Week 1' }));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Week 5' }));
  expect(await dialog.findByText(/Week 5 needs 5 questions but the bank has only 2/)).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: /start practice test/i })).toBeDisabled();
});

it('keeps practice history separate and hides the builder without a plan', async () => {
  stubApi(url =>
    url === '/api/assessment/weekly/practice'
      ? Response.json({
          items: [{
            test_id: 'scheduled-practice-1', title: 'Practice · Weeks 1, 3', weeks: [1, 3], created_at: '', ends_at: '',
            question_count: 10, total_score: 10, total_time: 15, status: 'Submitted',
            result: {
              score: { total: 5, max_marks: 10, percentage: 50, attempted: 5, question_count: 10 },
              weeks: [{ week: 1, questions: 5, correct: 5, wrong: 0, marks: 5, max_marks: 5, percentage: 100 },
                      { week: 3, questions: 5, correct: 0, wrong: 0, marks: 0, max_marks: 5, percentage: 0 }],
              revise_topics: [{ week: 3, topic: 'Syllogisms', missed: 3, questions: 3 }],
            },
          }],
        })
      : undefined);
  renderAssessments([weekFourTest]);
  const history = within(await screen.findByRole('list', { name: 'Practice history' }));
  expect(history.getByText('scored 5 / 10', { exact: false })).toBeInTheDocument();
  // The scheduled test card is still open to start: practice did not change it.
  expect(screen.getByRole('link', { name: 'Start test: Week 4 cumulative test' })).toBeInTheDocument();
  fireEvent.click(history.getByRole('button', { name: 'View result' }));
  expect(history.getByText('Syllogisms')).toBeInTheDocument();

  cleanup();
  stubApi(url => (url === '/api/assessment/weekly/plan' ? Response.json({ detail: 'No plan' }, { status: 404 }) : undefined));
  renderAssessments([]);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Build practice test' })).not.toBeInTheDocument();
});

it('shows the overall score, each week and the topics to revise', () => {
  render(
    <WeeklyResultPanel
      result={{
        score: { total: 12, max_marks: 20, percentage: 60, attempted: 18, question_count: 20 },
        weeks: [
          { week: 1, questions: 4, correct: 4, wrong: 0, marks: 4, max_marks: 4, percentage: 100 },
          { week: 4, questions: 8, correct: 2, wrong: 5, marks: 2, max_marks: 8, percentage: 25 },
        ],
        revise_topics: [{ week: 4, topic: 'Puzzles', missed: 4, questions: 4 }],
      }}
    />,
  );
  expect(screen.getByText('12 / 20')).toBeInTheDocument();
  const rows = screen.getAllByRole('row');
  expect(within(rows[1]).getByText('Week 1')).toBeInTheDocument();
  expect(within(rows[2]).getByText('25%')).toBeInTheDocument();
  expect(screen.getByText('Puzzles')).toBeInTheDocument();
  expect(screen.getByText('(Week 4, missed 4 of 4)')).toBeInTheDocument();
});
