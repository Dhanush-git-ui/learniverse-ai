import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AdminAssessmentHub from '@/pages/AdminAssessmentHub';
import { AIPoweredModal } from '@/components/admin/AIPoweredModal';
import { matchTemplates } from '@/utils/roleTemplateMatch';
import type { AdminAssessment } from '@/types/adminAssessment';
import { assessmentBlockers, scheduleWindowError, sectionIssue } from '@/utils/adminAssessment';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bankItem = (id: string, extra: Record<string, unknown> = {}) => ({
  id, question: `Prompt ${id}`, question_type: 'mcq', review_status: 'Approved', topic: 'Arrays', difficulty: 'Easy', ...extra,
});

const publishedTest: AdminAssessment = {
  id: 'scheduled-abc', title: 'Placement round 1', publishedOn: '', startTime: '', endTime: '', totalScore: 4, totalTime: 20,
  status: 'Published', scheduled: true, sourceDraftId: 'draft-1',
  sections: [{ id: 'scheduled-abc-s1', name: 'Aptitude', type: 'MCQ', timeLimit: 20, marksPerQuestion: 2, questionsCount: 2, score: 4,
    questionBreakdown: [], selectedQuestionIds: ['q-1', 'q-2'] }],
};
const archivedSource: AdminAssessment = { ...publishedTest, id: 'draft-1', status: 'Archived', scheduled: false, sourceDraftId: undefined };

it('duplicates a published test into a new draft and publishes it by open link with negative marks', async () => {
  const saved: AdminAssessment[] = [];
  const publish = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/tests')) return Response.json({ items: [publishedTest, archivedSource] });
    if (url.endsWith('/candidate-preview')) return Response.json({ questions: [
      { ...bankItem('q-1'), section_name: 'Aptitude', marks: 2, options: ['A', 'B'] },
      { ...bankItem('q-2'), section_name: 'Aptitude', marks: 2, options: ['A', 'B'] },
    ] });
    if (options?.method === 'PUT') {
      saved.push(JSON.parse(String(options.body)));
      return Response.json({ id: saved.at(-1)?.id });
    }
    if (url.endsWith('/publish')) {
      publish(JSON.parse(String(options?.body)));
      return Response.json({ id: 'scheduled-new', title: 'Placement round 1 (copy)', question_count: 2, assigned_count: 0, open_registration: true });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<AdminAssessmentHub hideNavbar />);
  await screen.findByText('Placement round 1');
  expect(screen.getByRole('button', { name: 'Archived (0)' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Placement round 1' }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate as new draft' }));

  expect(screen.getByLabelText('Assessment name')).toHaveValue('Placement round 1 (copy)');
  fireEvent.click(screen.getByLabelText(/Time each section separately/));
  fireEvent.click(screen.getByRole('button', { name: /Proceed to Final Review/ }));
  expect(await screen.findByText('Prompt q-1')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove question 2 from Aptitude' }));
  expect(screen.queryByText('Prompt q-2')).not.toBeInTheDocument();
  expect(screen.getByText('1 questions · 20 min · 2 marks')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Choose schedule and cohorts' }));
  fireEvent.click(screen.getByLabelText('Anyone with the link'));
  fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2030-08-01' } });
  fireEvent.change(screen.getByLabelText('Opens at'), { target: { value: '09:00' } });
  fireEvent.change(screen.getByLabelText('Closes at'), { target: { value: '09:10' } });
  expect(screen.getByText(/The window leaves 10 minutes, but the test takes 20/)).toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Publish and get link' });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Closes at'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/Negative marks/), { target: { value: '3' } });
  expect(screen.getByText(/can cost at most 2/)).toBeInTheDocument();
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Negative marks/), { target: { value: '0.5' } });
  fireEvent.click(submit);

  await screen.findByText(/Students join with the link below/);
  const draft = saved.at(-1)!;
  expect(draft.id).not.toBe(publishedTest.id);
  expect(draft.status).toBe('Draft');
  expect(draft.sections[0]).toEqual(expect.objectContaining({ selectedQuestionIds: ['q-1'], useSectionTimer: true }));
  expect(draft.sections[0].id).not.toBe(publishedTest.sections[0].id);
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ open_registration: true, negative_marks: '0.5', groups: [] }));
}, 10000);

it('keeps template targets and auto-fills them from the approved bank', async () => {
  const requests: URLSearchParams[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/tests')) return Response.json({ items: [] });
    if (url.includes('/questions?')) {
      const params = new URL(url, 'http://localhost').searchParams;
      requests.push(params);
      const size = Number(params.get('page_size'));
      const items = Array.from({ length: Math.min(size, 2) }, (_, index) => bankItem(`${params.get('topic') ?? params.get('search')}-${params.get('difficulty')}-${index}`, {
        question_type: params.get('question_type'), topic: params.get('topic') ?? 'Other', difficulty: params.get('difficulty'),
      }));
      return Response.json({ items, total: items.length, page: 1, pages: 1 });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<AdminAssessmentHub hideNavbar />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Role template' }));
  fireEvent.click(await screen.findByRole('button', { name: /Proceed with Frontend Developer/ }));
  const table = await screen.findByRole('table');
  expect(within(table).getAllByText(/^0 \/ \d+$/).length).toBeGreaterThan(0);
  expect(within(table).getAllByText('No questions yet').length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole('button', { name: /Auto-fill from bank/ }));
  await screen.findByText(/^Added \d+ approved questions?\./);
  expect(requests.every(params => params.get('sample') === 'true' && params.get('status') === 'Approved')).toBe(true);
  expect(requests.some(params => params.get('search'))).toBe(true);
  expect(screen.getByText(/The bank had no more approved questions for/)).toBeInTheDocument();
  expect(within(table).getAllByText(/short of/).length).toBeGreaterThan(0);
  expect(within(table).queryByText('No questions yet')).not.toBeInTheDocument();
});

it('suggests templates only for skills the job description mentions', () => {
  expect(matchTemplates('We need Spring Boot and Java microservices')[0].role.id).toBe('java-dev');
  expect(matchTemplates('Looking for a great communicator')).toEqual([]);
  const generate = vi.fn();
  render(<AIPoweredModal isOpen onClose={vi.fn()} onGenerate={generate} />);
  fireEvent.change(screen.getByLabelText('Job description'), { target: { value: 'Pandas, statistics and machine learning' } });
  fireEvent.click(screen.getByRole('button', { name: 'Use Data Scientist' }));
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ id: 'data-scientist' }));
  fireEvent.change(screen.getByLabelText('Job description'), { target: { value: 'Great communicator' } });
  expect(screen.getByText(/No template matches/)).toBeInTheDocument();
});

it('reports what blocks scheduling and checks the exam window like the server', () => {
  const section = { id: 's', name: 'Quant', type: 'MCQ' as const, timeLimit: 500, questionsCount: 0, score: 0, questionBreakdown: [], selectedQuestionIds: [] };
  expect(sectionIssue(section)).toBe('No questions yet');
  expect(sectionIssue({ ...section, selectedQuestionIds: ['a'], targetQuestionsCount: 5 })).toBe('4 short of 5');
  expect(assessmentBlockers('x', [section])).toEqual([
    'Give the assessment a name.', 'Add questions to Quant.', 'Cut the total time to 480 minutes or less (now 500).',
  ]);
  const now = new Date('2030-08-01T03:45:00Z'); // 09:15 in Kolkata
  expect(scheduleWindowError('2030-08-01', '09:00', '08:00', 30, now)).toMatch(/after the opening/);
  expect(scheduleWindowError('2030-08-01', '08:00', '09:00', 30, now)).toMatch(/already closed/);
  expect(scheduleWindowError('2030-08-01', '09:00', '09:40', 30, now)).toMatch(/leaves 25 minutes/);
  expect(scheduleWindowError('2030-08-01', '09:00', '10:00', 30, now)).toBeNull();
});

it('asks before deleting a section that has questions', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/tests')) return Response.json({ items: [{ ...publishedTest, status: 'Draft', id: 'draft-x', scheduled: false }] });
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<AdminAssessmentHub hideNavbar />);
  fireEvent.click(await screen.findByRole('button', { name: 'Drafts (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue editing' }));
  fireEvent.keyDown(screen.getByRole('button', { name: 'Section actions for Aptitude' }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete section' }));
  expect(confirm).toHaveBeenCalledWith('Delete Aptitude and its 2 selected questions?');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Aptitude' })).toBeInTheDocument());
});
