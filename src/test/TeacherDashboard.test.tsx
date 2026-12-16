import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminStudents from '@/pages/AdminStudents';
import { sortStudents } from '@/components/admin/teacher/StudentRoster';
import { studentsToCsv, teacherApi } from '@/utils/teacherApi';
import type { Overview, StudentRow } from '@/types/teacher';

vi.mock('@/utils/teacherApi', async importOriginal => {
  const actual = await importOriginal<typeof import('@/utils/teacherApi')>();
  return {
    ...actual,
    teacherApi: {
      filters: vi.fn(), overview: vi.fn(), students: vi.fn(), top100: vi.fn(), top100Problem: vi.fn(),
      quizzes: vi.fn(), report: vi.fn(), coding: vi.fn(),
    },
  };
});

const api = vi.mocked(teacherApi);

function student(overrides: Partial<StudentRow>): StudentRow {
  return {
    user_id: overrides.roll_number ?? 'u', roll_number: '22E51A0501', name: 'Asha Rao', email: '', branch: 'CSE',
    year: '3rd Year', section: 'A', top100_solved: 10, top100_attempted: 12, topics_covered: 6, topics_total: 18,
    quiz_answered: 40, quiz_accuracy: 72, tests_taken: 2, avg_test_pct: 64, interviews_taken: 1, avg_interview_score: 70,
    tutor_messages: 5, study_minutes: 90, last_active_at: new Date().toISOString(), risk: { level: 'ok', reasons: [] },
    ...overrides,
  };
}

const risky = student({ roll_number: '22E51A0502', name: 'Ravi Kumar', top100_solved: 1,
  risk: { level: 'high', reasons: ['No activity for 20 days'] } });

const overview: Overview = {
  kpis: { students: 2, active_7d: 1, avg_top100_solved: 5.5, top100_total: 175, avg_topics_covered: 4, topics_total: 18,
    quiz_accuracy: 61.5, quiz_answers: 80, avg_test_pct: 52, tests_taken: 4, interviews_taken: 2, needs_attention: 1, watch: 0 },
  activity: [{ day: '2026-12-15', active_students: 2, quiz_answers: 10, code_runs: 4, tutor_messages: 1 }],
  weakest_topics: [{ slug: 'dynamic-programming', title: 'Dynamic Programming', track: 'dsa', students_started: 2,
    students_practised: 2, students_struggling: 1, answered: 20, accuracy: 35, avg_seconds_per_question: 40,
    hint_rate: 10, study_minutes: 30 }],
  needs_attention: [risky],
  top_students: [student({})],
  coverage_histogram: [],
  top100_by_difficulty: [{ name: 'Easy', solves: 8, attempts: 10 }],
};

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AdminStudents />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.filters.mockResolvedValue({ branches: ['CSE', 'ECE'], years: [], sections: [], topics: [], pass_mark: 40 });
});

describe('Teacher dashboard', () => {
  it('shows class numbers, the weakest topic and who needs attention', async () => {
    api.overview.mockResolvedValue(overview);
    renderAt('/');
    expect(await screen.findByText('Dynamic Programming')).toBeInTheDocument();
    expect(screen.getByText('62%')).toBeInTheDocument();
    const attention = screen.getByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByText('Ravi Kumar')).toHaveAttribute('href', '/admin/students/report/22E51A0502');
    expect(within(attention).getByText('No activity for 20 days')).toBeInTheDocument();
  });

  it('passes the branch filter to the server', async () => {
    api.overview.mockResolvedValue(overview);
    renderAt('/?branch=CSE');
    await screen.findByText('Dynamic Programming');
    expect(api.overview).toHaveBeenCalledWith({ branch: 'CSE', year: '', section: '' });
  });

  it('lists students and filters to those needing attention', async () => {
    api.students.mockResolvedValue({ students: [student({}), risky], total: 2 });
    renderAt('/roster');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Needs attention/ }));
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
    expect(screen.getByText('Ravi Kumar')).toBeInTheDocument();
  });

  it('shows a clear message when the analytics database is down', async () => {
    api.overview.mockRejectedValue(new Error('Student analytics database is unavailable.'));
    renderAt('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Student analytics database is unavailable.');
  });
});

describe('roster helpers', () => {
  it('sorts by status with the most urgent first, then by roll number', () => {
    const rows = sortStudents([student({}), risky], 'risk', true);
    expect(rows.map(r => r.roll_number)).toEqual(['22E51A0502', '22E51A0501']);
  });

  it('writes a CSV that spreadsheets cannot run as a formula', () => {
    const csv = studentsToCsv([student({ name: '=HYPERLINK("x")' })]);
    const [header, line] = csv.split('\r\n');
    expect(header).toContain('"Top-100 solved"');
    expect(line).toContain(`"'=HYPERLINK(""x"")"`);
    expect(line).toContain('"ok"');
  });
});
