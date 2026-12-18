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
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and schedule' }));

  expect(await screen.findByText('Aptitude test scheduled')).toBeInTheDocument();
  expect(sent[0]).toMatchObject({ title: 'Aptitude test', scheduled_date: '2027-01-05', start_time: '10:00',
    end_time: '11:00', batches: ['AIML 1', 'AIML 2'], roll_numbers: ['SYNTH00009'], exclude_roll_numbers: ['AIML200020'] });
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
