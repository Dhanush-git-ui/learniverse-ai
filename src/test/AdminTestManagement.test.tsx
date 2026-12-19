import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MyAssessmentsDashboard } from '@/components/admin/MyAssessmentsDashboard';
import type { AdminAssessment } from '@/types/adminAssessment';
import { kolkataParts, parseRollNumbers } from '@/utils/adminAssessment';

const tomorrow = new Date(Date.now() + 24 * 3600_000);
const scheduled: AdminAssessment = {
  id: 'scheduled-abc', title: 'Domain test', roleName: 'Uploaded MCQ', publishedOn: '', status: 'Published',
  startTime: '19 Dec 2026, 10:00 AM IST', endTime: '19 Dec 2026, 11:00 AM IST', totalScore: 4, totalTime: 30,
  sections: [], scheduledUpload: true, assignedCount: 2, attemptCount: 0, createdByMe: false, createdBy: 'other@hitam.org',
  scheduledStartsAt: tomorrow.toISOString(), scheduledEndsAt: new Date(tomorrow.getTime() + 3600_000).toISOString(),
  description: 'Bring a pen', shuffleQuestions: false, shuffleOptions: false,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderDashboard = (tests: AdminAssessment[], refresh = vi.fn(), remove = vi.fn()) => render(
  <MyAssessmentsDashboard assessments={tests} onCreateClick={vi.fn()} onEditAssessment={vi.fn()}
    onDeleteAssessment={remove} onArchiveAssessment={vi.fn()} onRefresh={refresh} />);

const openMenu = async (title: string) => {
  fireEvent.keyDown(screen.getByRole('button', { name: `Actions for ${title}` }), { key: 'ArrowDown' });
  await screen.findByRole('menu');
};

it('shows who made a test and offers edit, questions, re-conduct and delete', async () => {
  const remove = vi.fn();
  renderDashboard([scheduled], vi.fn(), remove);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  expect(screen.getByText('By other@hitam.org')).toBeInTheDocument();
  await openMenu(scheduled.title);
  expect(screen.getByRole('menuitem', { name: 'Edit details and schedule' })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Edit questions' })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Re-conduct (new date, same questions)' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete test' }));
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Delete' })); });
  expect(remove).toHaveBeenCalledWith(scheduled.id);
});

it('hides delete and locks questions once a student has started', async () => {
  const started = { ...scheduled, attemptCount: 3, scheduledStartsAt: new Date(Date.now() - 60_000).toISOString() };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ id: started.id, title: started.title, attempts: 3, questions: [
    { id: 'q1', section: 'Aptitude', question_type: 'mcq', question: 'Two plus two?', options: ['3', '4'], correct_option: 'B', marks: 2, editable: true },
  ] })));
  renderDashboard([started]);
  expect(screen.getByText(/3 started/)).toBeInTheDocument();
  await openMenu(started.title);
  expect(screen.queryByRole('menuitem', { name: 'Delete test' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('menuitem', { name: 'View questions' }));
  expect(await screen.findByText(/questions are fixed for this sitting/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save questions' })).not.toBeInTheDocument();
});

it('saves edited questions and refreshes the list', async () => {
  const refresh = vi.fn();
  const saved = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      saved(JSON.parse(String(init.body)));
      return Response.json({ id: scheduled.id, question_count: 2, total_score: 5 });
    }
    return Response.json({ id: scheduled.id, title: scheduled.title, attempts: 0, questions: [
      { id: 'q1', section: 'Aptitude', question_type: 'mcq', question: 'Two plus two?', options: ['3', '4'], correct_option: 'B', marks: 2, editable: true },
    ] });
  }));
  renderDashboard([scheduled], refresh);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  await openMenu(scheduled.title);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit questions' }));
  fireEvent.change(await screen.findByLabelText('Question 1'), { target: { value: 'Two plus three?' } });
  fireEvent.change(screen.getByLabelText('Option B'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add MCQ' }));
  fireEvent.change(screen.getByLabelText('Question 2'), { target: { value: 'New one?' } });
  fireEvent.change(screen.getAllByLabelText('Option A')[1], { target: { value: 'yes' } });
  fireEvent.change(screen.getAllByLabelText('Option B')[1], { target: { value: 'no' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save questions' })); });
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  const body = saved.mock.calls[0][0];
  expect(body.questions[0]).toMatchObject({ id: 'q1', question: 'Two plus three?', options: ['3', '5'], correct_option: 'B', marks: '2' });
  expect(body.questions[1]).toMatchObject({ section: 'Aptitude', question: 'New one?', correct_option: 'A' });
  expect(body.questions[1].id).toBeUndefined();
  expect(screen.getByText('Saved 2 questions (5 marks).')).toBeInTheDocument();
});

it('re-conducts a test for the same students', async () => {
  const sent = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent(JSON.parse(String(init?.body)));
    return Response.json({ id: 'scheduled-new', title: 'Domain test (re-run)', question_count: 2, assigned_count: 2 });
  }));
  renderDashboard([scheduled]);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  await openMenu(scheduled.title);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Re-conduct (new date, same questions)' }));
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Schedule re-run' })); });
  expect(sent.mock.calls[0][0]).toMatchObject({ title: 'Domain test (re-run)', same_students: true, open_registration: false,
    description: 'Bring a pen' });
  expect(await screen.findByText('Scheduled Domain test (re-run) for 2 students.')).toBeInTheDocument();
});

it('reads stored times in Asia/Kolkata and parses pasted roll numbers', () => {
  expect(kolkataParts('2026-12-18T04:30:00Z')).toEqual({ date: '2026-12-18', time: '10:00' });
  expect(kolkataParts('2026-12-18T04:30:15Z').time).toBe('10:00:15');
  expect(parseRollNumbers('23e51a0561, 23E51A0562\n23e51a0561')).toEqual(['23E51A0561', '23E51A0562']);
});

it('restarts a started test for chosen students', async () => {
  const started = { ...scheduled, attemptCount: 13, scheduledStartsAt: new Date(Date.now() - 60_000).toISOString() };
  const sent = vi.fn();
  const refresh = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    sent(url, JSON.parse(String(init?.body)));
    return Response.json({ id: started.id, restarted: 2, in_progress_closed: 1 });
  }));
  renderDashboard([started], refresh);
  await openMenu(started.title);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit details and schedule' }));
  fireEvent.click(await screen.findByRole('button', { name: 'restart the test' }));
  fireEvent.change(await screen.findByLabelText(/Roll numbers/), { target: { value: '23e51a0561, 23E51A0562' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restart for 2 student(s)' })); });
  expect(sent).toHaveBeenCalledWith(expect.stringMatching(/\/tests\/scheduled-abc\/restart$/),
    { everyone: false, roll_numbers: ['23E51A0561', '23E51A0562'] });
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(screen.getByText(/Restarted Domain test for 2 student\(s\)/)).toBeInTheDocument();
});

it('labels aptitude tests with their batches, and search finds them by batch or domain', () => {
  const aiml = { ...scheduled, id: 'scheduled-aiml', title: 'Aptitude test', cdcAptitudeBatches: ['AIML 4', 'AIML 5'] };
  const core = { ...scheduled, id: 'scheduled-core', title: 'Aptitude test', cdcAptitudeBatches: ['DES', 'VLSI', 'SW 1'] };
  renderDashboard([aiml, core, scheduled]);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (3)' }));
  expect(screen.getByText('AIML 4, AIML 5')).toHaveAttribute('title', 'AIML');
  expect(screen.getByText('DES, VLSI, SW 1')).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'aiml' } });
  expect(screen.getAllByText('Aptitude test')).toHaveLength(1);
  expect(screen.queryByText('Domain test')).not.toBeInTheDocument();
});
