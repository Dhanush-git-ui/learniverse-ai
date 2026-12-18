import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MyAssessmentsDashboard } from '@/components/admin/MyAssessmentsDashboard';
import type { AdminAssessment } from '@/types/adminAssessment';

const hour = 3600_000;
const base: AdminAssessment = {
  id: 'scheduled-abc', title: 'Domain test', roleName: 'Uploaded MCQ', publishedOn: '', status: 'Published',
  startTime: '19 Dec 2026, 10:00 AM IST', endTime: '19 Dec 2026, 11:00 AM IST', totalScore: 4, totalTime: 30,
  sections: [], scheduledUpload: true, assignedCount: 2, attemptCount: 0, createdByMe: true, createdBy: 'me@hitam.org',
  scheduledStartsAt: new Date(Date.now() + 24 * hour).toISOString(),
  scheduledEndsAt: new Date(Date.now() + 25 * hour).toISOString(),
};
const live = { ...base, scheduledStartsAt: new Date(Date.now() - hour).toISOString(), scheduledEndsAt: new Date(Date.now() + hour).toISOString() };

type Call = { url: string; method: string; body: unknown };

/** Answers the admin API from a table of `METHOD path` → JSON, recording every call. */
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

const renderDashboard = (tests: AdminAssessment[], refresh = vi.fn()) => render(
  <MyAssessmentsDashboard assessments={tests} onCreateClick={vi.fn()} onEditAssessment={vi.fn()}
    onDeleteAssessment={vi.fn()} onArchiveAssessment={vi.fn()} onRefresh={refresh} />);

const openMenu = async (title: string) => {
  fireEvent.keyDown(screen.getByRole('button', { name: `Actions for ${title}` }), { key: 'ArrowDown' });
  await screen.findByRole('menu');
};

it('starts an upcoming test now for at least its duration', async () => {
  const calls = stubApi({ 'POST /api/admin/question-bank/tests/scheduled-abc/open': { id: base.id, status: 'Published' } });
  const refresh = vi.fn();
  renderDashboard([base], refresh);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Start now' }));
  const minutes = await screen.findByLabelText('Keep it open for (minutes)');
  fireEvent.change(minutes, { target: { value: '10' } });
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Start now' })).toBeDisabled();
  fireEvent.change(minutes, { target: { value: '45' } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Start now' })); });
  expect(calls).toEqual([{ url: '/api/admin/question-bank/tests/scheduled-abc/open', method: 'POST', body: { window_minutes: 45 } }]);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});

it('stops a live test and can end the attempts in progress', async () => {
  const calls = stubApi({ 'POST /api/admin/question-bank/tests/scheduled-abc/close':
    { id: base.id, status: 'Completed', ended_attempts: 3, still_writing: 0 } });
  renderDashboard([live]);
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  fireEvent.click(await screen.findByRole('radio', { name: /End their attempts now/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop test' })); });
  expect(calls.find(call => call.url.endsWith('/close'))?.body).toEqual({ end_attempts: true });
  expect(await screen.findByText(/3 attempt\(s\) in progress are being submitted/)).toBeInTheDocument();
});

it('shows a held test as on hold, with start but no student link', async () => {
  renderDashboard([{ ...base, status: 'On Hold' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  expect(screen.getByText('Starts when you start it')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start now' })).toBeInTheDocument();
  await openMenu(base.title);
  expect(screen.queryByRole('menuitem', { name: /Copy student link/ })).not.toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: /Activity log/ })).toBeInTheDocument();
});

it('duplicates a test so it can be started separately', async () => {
  const calls = stubApi({ 'POST /api/admin/question-bank/tests/scheduled-abc/duplicate':
    { id: 'scheduled-copy', title: 'Domain test (copy)', status: 'On Hold', assigned_count: 2, open_registration: false } });
  renderDashboard([base]);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  await openMenu(base.title);
  fireEvent.click(screen.getByRole('menuitem', { name: /Duplicate \(start separately\)/ }));
  expect(await screen.findByLabelText('Name of the copy')).toHaveValue('Domain test (copy)');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Duplicate' })); });
  expect(calls[0].body).toMatchObject({ title: 'Domain test (copy)', same_students: true });
  expect(typeof (calls[0].body as { request_id: string }).request_id).toBe('string');
  expect(await screen.findByText(/Created Domain test \(copy\) on hold with 2 students/)).toBeInTheDocument();
});

const roster = {
  max_marks: 4, open_registration: false,
  students: [
    { key: 'R1', roll_number: 'R1', name: 'Asha', email: '', registered: false, academic_year: '3rd Year', department: 'CSE',
      section: 'A', status: 'completed', attempts: 1, total_marks: 3, percentage: 75, started_at: null, retake_open: false },
    { key: 'R2', roll_number: 'R2', name: 'Ravi', email: '', registered: false, academic_year: '3rd Year', department: 'CSE',
      section: 'B', status: 'not_started', attempts: 0, total_marks: null, percentage: null, started_at: null, retake_open: false },
  ],
};

it('lists a test\'s students and removes, edits and allows a retake', async () => {
  const path = '/api/admin/question-bank/tests/scheduled-abc/students';
  const calls = stubApi({
    [`GET ${path}`]: roster,
    [`POST ${path}/remove`]: { id: base.id, removed: ['R2'], kept_started: [], assigned_count: 1 },
    [`PATCH ${path}/R2`]: { id: base.id, key: 'R2' },
    'POST /api/assessment/admin/tests/scheduled-abc/retake-grants': { grant_id: 'g1' },
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderDashboard([live]);
  await openMenu(base.title);
  fireEvent.click(screen.getByRole('menuitem', { name: /Students/ }));
  expect(await screen.findByText('3 / 4')).toBeInTheDocument();
  // Only students who have not started can be removed.
  expect(screen.getByRole('checkbox', { name: 'Select R1' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Search students'), { target: { value: 'ravi' } });
  expect(screen.queryByText('Asha', { exact: false })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Search students'), { target: { value: '' } });

  fireEvent.click(screen.getByRole('checkbox', { name: 'Select R2' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove selected (1)' })); });
  expect(calls.find(call => call.url.endsWith('/remove'))?.body).toEqual({ keys: ['R2'] });

  const rows = screen.getAllByRole('row');
  const ravi = rows.find(row => within(row).queryByText('R2'))!;
  fireEvent.click(within(ravi).getByRole('button', { name: 'Edit' }));
  const form = screen.getByRole('form', { name: 'Edit student' });
  // Roster students' names come from the roster, so only the class can change.
  expect(within(form).queryByLabelText('Name')).not.toBeInTheDocument();
  fireEvent.change(within(form).getByLabelText('Section'), { target: { value: 'C' } });
  await act(async () => { fireEvent.click(within(form).getByRole('button', { name: 'Save' })); });
  expect(calls.find(call => call.method === 'PATCH')?.body).toEqual({ academic_year: '3rd Year', department: 'CSE', section: 'C' });

  const asha = screen.getAllByRole('row').find(row => within(row).queryByText('R1'))!;
  fireEvent.click(within(asha).getByRole('button', { name: 'Allow retake' }));
  const retake = screen.getByRole('form', { name: 'Allow a retake' });
  fireEvent.change(within(retake).getByLabelText('Reason for the retake'), { target: { value: 'ok' } });
  expect(within(retake).getByRole('button', { name: 'Allow retake' })).toBeDisabled();
  fireEvent.change(within(retake).getByLabelText('Reason for the retake'), { target: { value: 'Power cut in lab' } });
  await act(async () => { fireEvent.click(within(retake).getByRole('button', { name: 'Allow retake' })); });
  expect(calls.find(call => call.url.endsWith('/retake-grants'))?.body).toEqual({ roll_number: 'R1', reason: 'Power cut in lab' });
});

const BANK = '/api/admin/question-bank';
const pickerRoutes = {
  [`GET ${BANK}/tests/scheduled-abc/students`]: roster,
  [`GET ${BANK}/custom-tests/audiences`]: { groups: [
    { academic_year: '3rd Year', department: 'CSE', section: 'A', student_count: 2 },
    { academic_year: '3rd Year', department: 'CSE', section: 'B', student_count: 2 },
  ] },
  [`GET ${BANK}/custom-tests/audiences/students`]: { students: [
    { roll_number: 'R1', name: 'Asha', academic_year: '3rd Year', department: 'CSE', section: 'A' },
    { roll_number: 'R3', name: 'Meena', academic_year: '3rd Year', department: 'CSE', section: 'A' },
    { roll_number: 'R2', name: 'Ravi', academic_year: '3rd Year', department: 'CSE', section: 'B' },
    { roll_number: 'R4', name: 'Kiran', academic_year: '3rd Year', department: 'CSE', section: 'B' },
  ] },
};

it('shows the test\'s students ticked when editing, to tick and untick one by one', async () => {
  const calls = stubApi({ ...pickerRoutes,
    [`PATCH ${BANK}/tests/scheduled-abc/schedule`]: { id: base.id, title: base.title, assigned_count: 3, attempts: 1,
      added: ['R3', 'R4'], removed: ['R2'] } });
  renderDashboard([live]);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const picker = await screen.findByRole('checkbox', { name: 'Select R3' });
  // Current students are ticked; one who has started can't be unticked.
  expect(screen.getByRole('checkbox', { name: 'Select R1' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Select R1' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Select R2' })).toBeChecked();
  expect(picker).not.toBeChecked();
  expect(screen.getByText('Meena')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('checkbox', { name: 'Select R2' }));
  fireEvent.click(picker);
  expect(screen.getByText(/2 selected · 1 to add · 1 to remove/)).toBeInTheDocument();
  // A whole class at once; unticking a class keeps the student who started.
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all of CSE · B' }));
  expect(screen.getByRole('checkbox', { name: 'Select R4' })).toBeChecked();
  const classA = screen.getByRole('checkbox', { name: 'Select all of CSE · A' });
  expect(classA).toBeChecked();
  fireEvent.click(classA);
  expect(screen.getByRole('checkbox', { name: 'Select R1' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Select R3' })).not.toBeChecked();
  expect(classA).not.toBeChecked();
  expect((classA as HTMLInputElement).indeterminate).toBe(true);
  fireEvent.click(classA);
  expect(screen.getByRole('checkbox', { name: 'Select R3' })).toBeChecked();
  // Search narrows the list; a typed roll number joins "Other students".
  fireEvent.change(screen.getByLabelText('Search students to pick'), { target: { value: 'kiran' } });
  expect(screen.queryByRole('checkbox', { name: 'Select R3' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Search students to pick'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Add roll numbers'), { target: { value: 'x9, R4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(within(screen.getByRole('region', { name: 'Other students' })).getByRole('checkbox', { name: 'Select X9' })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select X9' }));

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save changes' })); });
  const body = calls.find(call => call.method === 'PATCH')!.body as { audience: { mode: string; roll_numbers: string[] } };
  expect(body.audience.mode).toBe('set');
  expect([...body.audience.roll_numbers].sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
  expect(await screen.findByText(/2 added, 1 removed; 3 students on the test/)).toBeInTheDocument();
});

it('keeps the students as they are when the ticks are unchanged', async () => {
  const calls = stubApi({ ...pickerRoutes,
    [`PATCH ${BANK}/tests/scheduled-abc/schedule`]: { id: base.id, title: base.title, assigned_count: 2, attempts: 0 } });
  renderDashboard([base]);
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await screen.findByRole('checkbox', { name: 'Select R3' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select R3' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select R3' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save changes' })); });
  expect((calls.find(call => call.method === 'PATCH')!.body as { audience: unknown }).audience).toEqual({ mode: 'keep' });
});

it('chooses students from the students window', async () => {
  const calls = stubApi({ ...pickerRoutes,
    [`PUT ${BANK}/tests/scheduled-abc/students`]: { added: ['R4'], removed: [], assigned_count: 3 } });
  renderDashboard([live]);
  await openMenu(base.title);
  fireEvent.click(screen.getByRole('menuitem', { name: /Students/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Choose students' }));
  const region = screen.getByRole('region', { name: 'Choose students' });
  fireEvent.click(await within(region).findByRole('checkbox', { name: 'Select R4' }));
  expect(within(region).getByText(/3 selected · 1 to add · 0 to remove/)).toBeInTheDocument();
  await act(async () => { fireEvent.click(within(region).getByRole('button', { name: 'Save students' })); });
  expect(calls.find(call => call.method === 'PUT')?.body).toEqual({ roll_numbers: ['R1', 'R2', 'R4'] });
  expect(await screen.findAllByText(/1 added, 0 removed; 3 on the test/)).not.toHaveLength(0);
});
