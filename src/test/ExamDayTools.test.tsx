import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MyAssessmentsDashboard } from '@/components/admin/MyAssessmentsDashboard';
import type { AdminAssessment } from '@/types/adminAssessment';

const hour = 3600_000;
const live: AdminAssessment = {
  id: 'scheduled-apt', title: 'Aptitude test', roleName: 'Uploaded MCQ', publishedOn: '', status: 'Published',
  startTime: '19 Dec 2026, 10:00 AM IST', endTime: '19 Dec 2026, 11:00 AM IST', totalScore: 50, totalTime: 60,
  sections: [], scheduledUpload: true, assignedCount: 3, attemptCount: 2, createdByMe: true,
  scheduledStartsAt: new Date(Date.now() - hour / 4).toISOString(),
  scheduledEndsAt: new Date(Date.now() + hour).toISOString(),
};

type Call = { url: string; method: string; body: unknown };

const stubApi = (routes: Record<string, unknown>) => {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    calls.push({ url: path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = `${method} ${path}`;
    if (!(key in routes)) return Response.json({ detail: `No stub for ${key}` }, { status: 500 });
    return Response.json(routes[key]);
  }));
  return calls;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const counts = { 'scheduled-apt': { assigned: 3, joined: 2, writing: 1, submitted: 1, flagged: 1, not_started: 1 } };
const flaggedItem = {
  session_id: 's-1', roll_number: '25E51A6601', name: 'Asha', status: 'disqualified', review: 'disqualified',
  finished: true, violations: 5, total_marks: 12, started_at: '', submitted_at: '',
  violation_log: [{ type: 'tab_switch', label: 'Switched tab or app', at: '2026-12-19T04:40:00Z', counted: true }],
};

const renderDashboard = () => render(
  <MyAssessmentsDashboard assessments={[live]} onCreateClick={vi.fn()} onEditAssessment={vi.fn()}
    onDeleteAssessment={vi.fn()} onArchiveAssessment={vi.fn()} onRefresh={vi.fn()} />);

it('shows live counts on a running test and opens the flagged list to resume an attempt', async () => {
  const calls = stubApi({
    'GET /api/admin/exam-day/counts': { counts },
    'GET /api/admin/exam-day/tests/scheduled-apt/flagged': { id: live.id, title: live.title, waiting: 0, items: [flaggedItem] },
    'POST /api/admin/exam-day/tests/scheduled-apt/attempts/s-1/resume': { session_id: 's-1', status: 'started', minutes: 9, deadline_at: '' },
  });
  renderDashboard();
  const line = await screen.findByLabelText('Live counts');
  expect(line.textContent).toContain('Joined 2/3');
  expect(line.textContent).toContain('Writing 1');
  fireEvent.click(within(line).getByRole('button', { name: 'Flagged 1' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Disqualified at the strike limit')).toBeTruthy();
  expect(within(dialog).getByText('Switched tab or app')).toBeTruthy();
  vi.spyOn(window, 'prompt').mockReturnValueOnce('').mockReturnValueOnce('Network dropped');
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Resume attempt' })); });
  await waitFor(() => expect(within(dialog).getByRole('status').textContent).toContain('carry on for 9 min'));
  expect(calls.find(call => call.method === 'POST')).toEqual({
    url: '/api/admin/exam-day/tests/scheduled-apt/attempts/s-1/resume', method: 'POST', body: { reason: 'Network dropped' } });
});

it('lists students who have not started, filtered by batch', async () => {
  stubApi({
    'GET /api/admin/exam-day/counts': { counts },
    'GET /api/admin/exam-day/tests/scheduled-apt/absent': {
      id: live.id, title: live.title, assigned: 3, absent: 2, starts_at: '', minutes_since_start: 12,
      students: [
        { roll_number: '25E51A0501', name: 'Bala', batch: 'AIML 1', department: 'CSE', section: 'A' },
        { roll_number: '25E51A0402', name: 'Chitra', batch: 'ES', department: 'ECE', section: 'A' },
      ],
    },
  });
  renderDashboard();
  const line = await screen.findByLabelText('Live counts');
  fireEvent.click(within(line).getByRole('button', { name: 'Not started 1' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText(/2 of 3 picked students have not started, 12 min after/)).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText('Batch'), { target: { value: 'ES' } });
  expect(within(dialog).queryByText('25E51A0501')).toBeNull();
  expect(within(dialog).getByText('25E51A0402')).toBeTruthy();
});
