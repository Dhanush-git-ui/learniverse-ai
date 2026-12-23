import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CdcTrainingTests } from '@/components/admin/CdcTrainingTests';
import { ScheduledResultsPanel } from '@/components/admin/ScheduledResultsPanel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const groups = [
  { name: 'SW 1', track: 'Software Engineering', question_counts: { mcq: 100, coding: 4, sql: 0 },
    pattern: { mcq_questions: 20, mcq_marks: 20, practical_type: 'Coding', practical_questions: 2, practical_marks: 30, total_marks: 50, minutes: 60 } },
  { name: 'DES', track: 'Design & CAE', question_counts: { mcq: 100, coding: 0, sql: 0 },
    pattern: { mcq_questions: 50, mcq_marks: 50, practical_type: '', practical_questions: 0, practical_marks: 0, total_marks: 50, minutes: 60 } },
];

it('schedules a training group test for pasted roll numbers and shows the student link', async () => {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/cdc-training/groups')) return Response.json({ groups });
    if (url.endsWith('/cdc-training/tests')) {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ id: 'scheduled-abc', title: 'SW 1 domain test', question_count: 22, assigned_count: 2,
        group: 'SW 1', total_marks: 50, duration_minutes: 60 }, { status: 201 });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CdcTrainingTests onBack={vi.fn()} onCreated={vi.fn()} />);
  expect(await screen.findByText('20 MCQ (20 marks) + 2 Coding (30 marks)')).toBeInTheDocument();
  expect(screen.getByText('50 MCQ (50 marks)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /SW 1/ }));

  fireEvent.change(screen.getByLabelText('Test date'), { target: { value: '2027-01-05' } });
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:30' } });
  fireEvent.change(screen.getByLabelText(/Roll numbers of SW 1/), { target: { value: 'synth00001, Name Here\nsynth00002\nSYNTH00001\nsynth00003' } });
  expect(screen.getByText('3 roll numbers found, 3 selected.')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('SYNTH00003'));
  expect(screen.getByText('3 roll numbers found, 2 selected.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Schedule for 2 students' }));

  expect(await screen.findByText('Training test scheduled')).toBeInTheDocument();
  expect(sent[0]).toMatchObject({ group: 'SW 1', title: 'SW 1 domain test', scheduled_date: '2027-01-05',
    start_time: '10:00', end_time: '11:30', roll_numbers: ['SYNTH00001', 'SYNTH00002'] });
  expect(screen.getByText(/assessment\?trainerTestId=scheduled-abc/)).toBeInTheDocument();
});

const aptitude = {
  aptitude: { name: 'Aptitude', track: 'Quantitative & logical reasoning', bank_questions: 500,
    pattern: { topics: ['Ages', 'Percentages', 'Syllogisms'], per_topic: 4, extra: 2, questions: 14, total_marks: 14, minutes: 60 } },
  batches: [{ name: 'AIML 1', student_count: 65 }, { name: 'AIML 2', student_count: 64 }, { name: 'VLSI', student_count: 29 }],
};

it('schedules the aptitude test for the batches the admin ticks', async () => {
  const sent: Record<string, unknown>[] = [];
  const clashChecks: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/cdc-training/groups')) return Response.json({ groups });
    if (url.endsWith('/cdc-training/aptitude')) return Response.json(aptitude);
    const roster = url.match(/\/cdc-training\/batches\/([^/]+)\/students$/);
    if (roster) {
      const name = decodeURIComponent(roster[1]);
      return Response.json({ name, students: [
        { roll_number: `${name.replace(/\W/g, '')}0001`.padEnd(10, '0'), name: `Synthetic ${name} A`, branch: 'CSM' },
        { roll_number: `${name.replace(/\W/g, '')}0002`.padEnd(10, '0'), name: `Synthetic ${name} B`, branch: 'CSM' }] });
    }
    if (url.endsWith('/cdc-training/aptitude/clashes')) {
      clashChecks.push(JSON.parse(String(init?.body)));
      return Response.json({ clashes: [{ test_id: 'scheduled-old', title: 'Morning mock', starts_at: '05 Jan 2027, 10:30 AM',
        ends_at: '11:30 AM', student_count: 1, roll_numbers: ['AIML100010'] }] });
    }
    if (url.endsWith('/cdc-training/aptitude/tests')) {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ id: 'scheduled-apt', title: 'Aptitude test', question_count: 14, assigned_count: 130,
        group: 'AIML 1, AIML 2', batches: ['AIML 1', 'AIML 2'], total_marks: 14, duration_minutes: 60 }, { status: 201 });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CdcTrainingTests onBack={vi.fn()} onCreated={vi.fn()} />);
  expect(await screen.findByText('14 MCQ (14 marks) · 4 from each of 3 topics + 2 random')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Aptitude/ }));

  fireEvent.change(screen.getByLabelText('Test date'), { target: { value: '2027-01-05' } });
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review and schedule' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one batch');
  // Batches are grouped by domain, each with a tick-all.
  fireEvent.click(screen.getByLabelText('All AIML batches'));
  expect(screen.getByText('2 batches (129 students).')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('All AIML batches'));
  expect(screen.getByText('0 batches (0 students).')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Select all batches' }));
  expect(screen.getByText('3 batches (158 students).')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/^VLSI/));
  // The ticked batches' roster, with names; unticking a student leaves them out.
  expect(await screen.findByText('Synthetic AIML 2 B')).toBeInTheDocument();
  expect(screen.queryByText('Synthetic VLSI A')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('AIML200020'));
  // Search narrows the roster; Select all and Clear act on the students shown.
  fireEvent.change(screen.getByLabelText('Search the roster'), { target: { value: 'aiml 1' } });
  expect(screen.getByText('2 of 4 students match.')).toBeInTheDocument();
  expect(screen.queryByText('Synthetic AIML 2 A')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(screen.getByLabelText('AIML100010')).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
  expect(screen.getByLabelText('AIML100010')).toBeChecked();
  fireEvent.change(screen.getByLabelText('Search the roster'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText(/More roll numbers/), { target: { value: 'synth00009' } });
  expect(screen.getByText('2 batches (128 students, 1 left out) + 1 pasted roll numbers.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Review and schedule' }));
  // A summary, and a warning (not a block) about students with another test at the same time.
  expect(screen.getByTestId('schedule-summary')).toHaveTextContent('Aptitude test: AIML 1, AIML 2 · 129 students · 5 Jan 2027, 10:00 AM to 11:00 AM');
  expect(await screen.findByText(/already have a test at this time/)).toBeInTheDocument();
  expect(screen.getByText(/Morning mock/)).toHaveTextContent('AIML100010');
  expect(clashChecks[0]).toMatchObject({ batches: ['AIML 1', 'AIML 2'], exclude_roll_numbers: ['AIML200020'] });
  // Changing anything after review closes the summary, so a stale clash check can't be confirmed.
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:30' } });
  expect(screen.queryByRole('button', { name: 'Confirm and schedule' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review and schedule' }));
  expect(await screen.findByText(/already have a test at this time/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and schedule' }));

  expect(await screen.findByText('Aptitude test scheduled')).toBeInTheDocument();
  expect(sent[0]).toMatchObject({ title: 'Aptitude test', scheduled_date: '2027-01-05', start_time: '10:00',
    end_time: '11:00', batches: ['AIML 1', 'AIML 2'], roll_numbers: ['SYNTH00009'], exclude_roll_numbers: ['AIML200020'] });
});

it('lists the groups and batches of the year picked at the top', async () => {
  const yearThree = { ...groups[1], name: 'CST-SW 1', track: 'Software Industries', year: 3,
    pattern: { ...groups[1].pattern, mcq_questions: 30, mcq_marks: 30, aptitude_questions: 20, aptitude_marks: 20 } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/cdc-training/groups')) return Response.json({ groups: [...groups, yearThree] });
    if (url.endsWith('/cdc-training/aptitude/tests')) return Response.json({ tests: [{ id: 'scheduled-y2', title: 'Year 2 aptitude',
      status: 'Published', scheduled_date: '2027-01-06', start_time: '13:00', end_time: '14:00', starts_at: '', ends_at: '',
      batches: ['VLSI'], exclude_roll_numbers: [], roll_numbers: [], assigned_count: 29, attempts: 0, editable: true, past: false }] });
    if (url.endsWith('/cdc-training/aptitude')) {
      return Response.json({ ...aptitude, batches: [...aptitude.batches, { name: 'CST-SW 1', year: 3, student_count: 40 }] });
    }
    if (url.endsWith('/students')) return Response.json({ name: 'VLSI', students: [] });
    return Response.json({ checked: 0, not_in_roster: [], no_attempt_yet: [] });
  }));
  render(<CdcTrainingTests onBack={vi.fn()} onCreated={vi.fn()} />);
  // Groups with no year in the bank file are Year 2, the year the page opens on.
  expect(await screen.findByRole('button', { name: /^SW 1/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^CST-SW 1/ })).not.toBeInTheDocument();
  const year = screen.getByLabelText('Year');
  expect(year).toHaveValue('2');
  expect([...year.querySelectorAll('option')].map(option => option.textContent)).toEqual(['Year 1', 'Year 2', 'Year 3', 'Year 4']);

  fireEvent.change(year, { target: { value: '1' } });
  expect(screen.getByText('No domain tests for Year 1 yet: its question banks have not been added.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Aptitude/ })).toHaveTextContent('no Year 1 batches yet, paste roll numbers instead');
  expect(screen.getByRole('button', { name: /Aptitude/ })).toHaveTextContent('0 batches');

  fireEvent.change(year, { target: { value: '3' } });
  expect(screen.getByRole('button', { name: /^CST-SW 1/ })).toBeInTheDocument();
  expect(screen.getByText('30 domain MCQ (30 marks) + 20 aptitude MCQ (20 marks)')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^SW 1/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Aptitude/ })).toHaveTextContent('1 batches');
  // The picker is hidden while a group or the aptitude form is open; the subtitle says the year instead.
  fireEvent.click(screen.getByRole('button', { name: /^CST-SW 1/ }));
  expect(screen.queryByLabelText('Year')).not.toBeInTheDocument();
  expect(screen.getByText('Year 3 · Software Industries')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByLabelText('Year')).toHaveValue('3');
  fireEvent.click(screen.getByRole('button', { name: /Aptitude/ }));
  expect(screen.queryByLabelText('Year')).not.toBeInTheDocument();
  expect(screen.getByText(/^Year 3 · One aptitude test/)).toBeInTheDocument();
  expect(screen.getByLabelText(/^CST-SW 1/)).toBeInTheDocument();
  expect(screen.queryByLabelText(/^VLSI/)).not.toBeInTheDocument();
  // A test from another year keeps its batch when it is edited.
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Year 2 aptitude' }));
  expect(screen.getByLabelText(/^VLSI/)).toBeChecked();
});

it('edits a scheduled aptitude test, duplicates one, and marks students to chase', async () => {
  const puts: Array<{ url: string; body: Record<string, unknown> }> = [];
  const scheduled = [
    { id: 'scheduled-next', title: 'Aptitude day 2', status: 'Published', scheduled_date: '2027-01-06', start_time: '13:00',
      end_time: '14:00', starts_at: '', ends_at: '', batches: ['AIML 1'], exclude_roll_numbers: ['AIML100010'], roll_numbers: [],
      assigned_count: 65, attempts: 0, editable: true, past: false },
    { id: 'scheduled-old', title: 'Aptitude day 1', status: 'Completed', scheduled_date: '2026-12-19', start_time: '10:00',
      end_time: '11:00', starts_at: '', ends_at: '', batches: ['AIML 2'], exclude_roll_numbers: ['AIML200020'],
      roll_numbers: ['SYNTH00009'], assigned_count: 65, attempts: 60, editable: false, past: true },
  ];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/cdc-training/groups')) return Response.json({ groups });
    if (url.endsWith('/cdc-training/aptitude')) return Response.json(aptitude);
    if (url.endsWith('/cdc-training/aptitude/tests') && !init?.method) return Response.json({ tests: scheduled });
    if (url.includes('/cdc-training/aptitude/readiness')) {
      return Response.json({ checked: 2, not_in_roster: ['SYNTH00009'], no_attempt_yet: [{ roll_number: 'AIML200010', name: 'Synthetic AIML 2 A', batch: 'AIML 2' }] });
    }
    if (url.includes('/cdc-training/aptitude/clashes')) return Response.json({ clashes: [] });
    const roster = url.match(/\/cdc-training\/batches\/([^/]+)\/students$/);
    if (roster) {
      const name = decodeURIComponent(roster[1]);
      // AIML 1's roster fails to load: its saved exclusion must still be sent.
      if (name === 'AIML 1') return new Response('down', { status: 503 });
      return Response.json({ name, students: [
        { roll_number: `${name.replace(/\W/g, '')}0001`.padEnd(10, '0'), name: `Synthetic ${name} A`, branch: 'CSM' },
        { roll_number: `${name.replace(/\W/g, '')}0002`.padEnd(10, '0'), name: `Synthetic ${name} B`, branch: 'CSM' }] });
    }
    if (url.includes('/cdc-training/aptitude/tests/') && init?.method === 'PUT') {
      puts.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ id: 'scheduled-next', assigned_count: 129, batches: ['AIML 1', 'AIML 2'] });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CdcTrainingTests onBack={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /Aptitude/ }));

  // A finished test can only be duplicated; its batches, left-out and pasted students come back, with a new date.
  expect(await screen.findByText('Aptitude day 1')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Edit Aptitude day 1' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate Aptitude day 1' }));
  expect(screen.getByDisplayValue('Aptitude day 1 (copy)')).toBeInTheDocument();
  expect(screen.getByLabelText('Test date')).toHaveValue('');
  expect(screen.getByLabelText(/^AIML 2/)).toBeChecked();
  expect(await screen.findByText('Synthetic AIML 2 A')).toBeInTheDocument();
  expect(screen.getByLabelText('AIML200020')).not.toBeChecked();
  // Students to chase: a pasted roll number in no roster, and a student with no attempt yet, marked in the list.
  expect(await screen.findByText(/Not in any batch roster/)).toHaveTextContent('SYNTH00009');
  expect(screen.getByText('No test attempt yet')).toBeInTheDocument();

  // An upcoming test can be edited: change the time and add a batch.
  fireEvent.click(screen.getByRole('button', { name: 'Edit Aptitude day 2' }));
  expect(screen.getByDisplayValue('Aptitude day 2')).toBeInTheDocument();
  expect(screen.getByLabelText('Test date')).toHaveValue('2027-01-06');
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '15:00' } });
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '16:00' } });
  fireEvent.click(screen.getByLabelText(/^AIML 2/));
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(await screen.findByText('No picked student has another test at this time.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm changes' }));
  expect(await screen.findByText('Aptitude test updated')).toBeInTheDocument();
  expect(puts[0].url).toMatch(/aptitude\/tests\/scheduled-next$/);
  expect(puts[0].body).toMatchObject({ title: 'Aptitude day 2', scheduled_date: '2027-01-06', start_time: '15:00',
    end_time: '16:00', batches: ['AIML 1', 'AIML 2'], exclude_roll_numbers: ['AIML100010'] });
});

it('publishes results and lists topics weakest first', async () => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${url} ${init?.body}`);
    return Response.json({ id: 'scheduled-abc', results_published: true });
  }));
  const onChanged = vi.fn();
  render(<ScheduledResultsPanel testId="scheduled-abc" published={false} completed={3} onChanged={onChanged}
    topics={[{ topic: 'Hashing', correct: 4, questions: 12, percentage: 33.3, weak_students: 2 }]} />);
  expect(screen.getByText('Hashing')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Publish results' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(calls[0]).toContain('/tests/scheduled-abc/results {"published":true}');
});

it('lets an admin decide on a flagged attempt', async () => {
  const { AttemptReview } = await import('@/components/admin/AttemptReview');
  const sent: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    sent.push(`${url} ${String(options?.body)}`);
    return Response.json({ session_id: 'a1', review: 'zeroed', status: 'completed' });
  }));
  const prompt = vi.spyOn(window, 'prompt').mockReturnValueOnce(null).mockReturnValueOnce('Phone seen');
  const onChanged = vi.fn();
  const props = { testId: 'scheduled-abc', sessionId: 'a1', student: 'R1', finished: true, onChanged };
  const { rerender } = render(<AttemptReview {...props} state="flagged" />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel attempt' }));
  expect(sent).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Mark zero' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(prompt).toHaveBeenCalledTimes(2);
  expect(sent[0]).toContain('/tests/scheduled-abc/attempts/a1/review {"action":"zero","reason":"Phone seen"}');
  rerender(<AttemptReview {...props} state="zeroed" />);
  expect(screen.getByText('Marked zero')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('lists each violation with its time and reason for the admin', async () => {
  const { ViolationReasons } = await import('@/components/admin/ViolationReasons');
  render(<ViolationReasons log={[
    { type: 'tab_switch', label: 'Switched tab or app', details: 'The student switched tabs.', at: '2026-12-18T05:12:05+00:00' },
    { type: 'dual_screen', label: 'Second screen connected', at: '2026-12-18T05:20:00+00:00' },
    { type: 'copy_paste_attempt', label: 'Tried to copy or paste', at: '2026-12-18T05:21:00+00:00', counted: false },
  ]} />);
  expect(screen.getByText('Switched tab or app')).toBeInTheDocument();
  expect(screen.getByText('The student switched tabs.')).toBeInTheDocument();
  expect(screen.getByText('Second screen connected')).toBeInTheDocument();
  expect(screen.getByText(/10:42:05/)).toBeInTheDocument();
  expect(screen.getAllByText('(not counted)')).toHaveLength(1);
});
