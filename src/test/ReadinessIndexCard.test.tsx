import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import StudentDashboard from '@/pages/StudentDashboard';
import type { ReadinessIndex } from '@/types/studentDashboard';
import { setAuthSession } from '@/utils/apiAuth';

const index: ReadinessIndex = {
  index: 54,
  band: 'building',
  band_label: 'Building up',
  tests_pending: false,
  components: [
    { key: 'tests', label: 'Tests', score: 60, points: 21, max_points: 35, detail: 'Average of your last 2 tests' },
    { key: 'coding', label: 'Coding practice', score: 40, points: 10, max_points: 25, detail: '18 problems solved' },
  ],
  next_steps: [{ key: 'coding', title: 'Solve more medium coding problems', path: '/top-100-codes', up_to_points: 15 }],
};

function renderDashboard(readiness: () => Response) {
  setAuthSession({ token: 'test-token', student: { roll_number: 'SCHED0001', name: 'Test Student' } });
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url === '/api/analytics/readiness' ? readiness() : Response.json({ items: [], data: { mcq_by_topic: [] } })));
  render(<MemoryRouter><StudentDashboard /></MemoryRouter>);
  return within(screen.getByRole('region', { name: 'Placement readiness index' }));
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('shows the index, its parts and next steps, and the same number in the header', async () => {
  const card = renderDashboard(() => Response.json({ data: index }));
  expect(await card.findByText('Building up')).toBeInTheDocument();
  expect(card.getByText('21 of 35 points')).toBeInTheDocument();
  expect(card.getByRole('link', { name: /Solve more medium coding problems.*Up to 15 more points/ }))
    .toHaveAttribute('href', '/top-100-codes');
  expect(within(screen.getByLabelText('Readiness summary')).getByText(/54 \/ 100 · Building up/)).toBeInTheDocument();
});

it('says tests are not counted while marks are unreleased', async () => {
  const card = renderDashboard(() => Response.json({ data: {
    ...index, tests_pending: true,
    components: [{ ...index.components[0], score: null, points: null, max_points: null, detail: 'Not released' }],
  } }));
  expect(await card.findByText('Not counted')).toBeInTheDocument();
  expect(card.getByText(/once your test marks are released/)).toBeInTheDocument();
});

it('offers another try when the index cannot be loaded', async () => {
  let calls = 0;
  const card = renderDashboard(() => (calls++ ? Response.json({ data: index }) : new Response(null, { status: 503 })));
  fireEvent.click(await card.findByRole('button', { name: 'Try again' }));
  expect(await card.findByText('Building up')).toBeInTheDocument();
});
