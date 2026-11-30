import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import StudentDashboard from '@/pages/StudentDashboard';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

it('offers distinct destinations for learning, practice, the topic catalog, and CDC Explorer', () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/dashboard']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <StudentDashboard />
    </MemoryRouter>,
  );
  const sidebar = within(screen.getByRole('navigation'));

  expect(sidebar.getByRole('link', { name: 'Learn' })).toHaveAttribute('href', '#learning-roadmap');
  expect(container.querySelector('#learning-roadmap')).toHaveTextContent('Tailored Learning Roadmap');
  expect(sidebar.getByRole('link', { name: 'Practice' })).toHaveAttribute('href', '/top-100-codes');
  expect(sidebar.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/topics');

  const explorer = sidebar.getByRole('link', { name: 'CDC Explorer' });
  expect(explorer).toHaveAttribute('href', 'https://cdc-hitam.onrender.com/');
  expect(explorer).toHaveAttribute('target', '_blank');
});

it('shows assigned test windows in IST and opens only live tests', async () => {
  localStorage.setItem('learniverse_student', JSON.stringify({ roll_number: 'SCHED0001', name: 'Test Student' }));
  const base = { role_name: 'Uploaded MCQ', total_time: 15, total_score: 5, question_count: 2 };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') {
      return Response.json({
        server_time: '2030-02-01T04:30:00Z',
        items: [
          { ...base, test_id: 'scheduled-future', title: 'Upcoming quiz', starts_at: '2030-02-01T05:00:00Z', ends_at: '2030-02-01T06:00:00Z' },
          { ...base, test_id: 'scheduled-live', title: 'Live quiz', starts_at: '2030-02-01T04:00:00Z', ends_at: '2030-02-01T05:00:00Z' },
          { ...base, test_id: 'scheduled-past', title: 'Completed quiz', starts_at: '2030-02-01T03:00:00Z', ends_at: '2030-02-01T04:00:00Z' },
        ],
      });
    }
    return Response.json({});
  }));
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><StudentDashboard /></MemoryRouter>);
  const card = async (name: string) => within((await screen.findByRole('heading', { name })).closest('article')!);
  const upcoming = await card('Upcoming quiz');
  expect(upcoming.getByRole('button', { name: 'Start test' })).toBeDisabled();
  expect(upcoming.getByText(/Starts in/)).toBeInTheDocument();
  expect(upcoming.getByText(/IST/)).toBeInTheDocument();
  const live = await card('Live quiz');
  expect(live.getByRole('link', { name: 'Start test' })).toHaveAttribute('href', '/assessment?trainerTestId=scheduled-live');
  expect(live.getByText(/Closes in/)).toBeInTheDocument();
  expect((await card('Completed quiz')).getByRole('button', { name: 'Test closed' })).toBeDisabled();
});
