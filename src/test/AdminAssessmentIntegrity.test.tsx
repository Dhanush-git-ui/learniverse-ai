import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TestCreator from '@/components/admin/TestCreator';
import { MyAssessmentsDashboard } from '@/components/admin/MyAssessmentsDashboard';
import AdminAssessmentHub from '@/pages/AdminAssessmentHub';
import { MyQuestionsManager } from '@/components/admin/MyQuestionsManager';
import { AdminAssessment } from '@/types/adminAssessment';

const assessment: AdminAssessment = {
  id: 'drive id&version=1',
  title: 'Synthetic assessment',
  roleName: 'Engineering',
  publishedOn: '',
  startTime: '',
  endTime: '',
  totalScore: 1,
  totalTime: 15,
  status: 'Published',
  sections: [],
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('selects a persisted custom question only after a separate approval', async () => {
  const questionId = 'question-persisted';
  const question = 'Which format uses keys and values?';
  const create = vi.fn();
  const review = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/questions?')) return Response.json({ items: [], page: 1, pages: 1 });
    if (url === '/api/admin/question-bank/questions' && options?.method === 'POST') {
      create(JSON.parse(String(options.body)));
      return Response.json({ id: questionId, question, status: 'Pending Review' });
    }
    if (url === `/api/admin/question-bank/questions/${questionId}/review` && options?.method === 'PATCH') {
      review(JSON.parse(String(options.body)));
      return Response.json({ question_id: questionId, review_status: 'Approved' });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));
  const save = vi.fn().mockResolvedValue(true);
  render(<TestCreator editingAssessment={assessment} onBack={vi.fn()} onSave={save} />);

  fireEvent.click(screen.getByRole('button', { name: 'Continue to Question Selection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add one question' }));
  fireEvent.change(screen.getByPlaceholderText('Enter the question statement...'), { target: { value: question } });
  fireEvent.change(screen.getByPlaceholderText('Option A'), { target: { value: 'CSV' } });
  fireEvent.change(screen.getByPlaceholderText('Option C'), { target: { value: 'JSON' } });
  fireEvent.click(screen.getByRole('button', { name: 'C' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save for Review' }));

  await screen.findByText(/saved as pending review/i);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ options: ['CSV', 'JSON'], correct_option: 'B' }));
  expect(review).not.toHaveBeenCalled();
  expect(screen.getByText('0 Selected for Test')).toBeInTheDocument();
  expect(screen.queryByText(question)).not.toBeInTheDocument();

  const evidence = 'Checked the JSON specification and compared the supplied examples.';
  fireEvent.change(screen.getByLabelText('Review evidence'), { target: { value: evidence } });
  fireEvent.click(screen.getByRole('button', { name: 'Approve & Add to Test' }));
  await screen.findByText('1 Selected for Test');
  expect(review).toHaveBeenCalledWith(expect.objectContaining({ status: 'Approved', evidence }));

  fireEvent.click(screen.getByRole('button', { name: 'Review & Publish' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ sections: [expect.objectContaining({ selectedQuestionIds: [questionId] })] }),
    'Draft',
  ));
});

it('shows published assessments in Active and offers a scoped preview link and Archive', async () => {
  const archive = vi.fn();
  render(<MyAssessmentsDashboard assessments={[assessment]} onArchiveAssessment={archive}
    onCreateClick={vi.fn()} onDeleteAssessment={vi.fn()} onEditAssessment={vi.fn()} />);

  expect(screen.getByRole('button', { name: 'Active (1)' })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('button', { name: `Actions for ${assessment.title}` }), { key: 'ArrowDown' });
  const preview = await screen.findByRole('menuitem', { name: 'Preview as Candidate' });
  expect(new URL((preview as HTMLAnchorElement).href).searchParams.get('trainerTestId')).toBe(assessment.id);
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Archive Assessment' })); });
  expect(archive).toHaveBeenCalledWith(assessment.id);
});

it('saves, reopens, and schedules a mixed assessment from the admin dashboard', async () => {
  let saved: AdminAssessment | undefined;
  const schedule = vi.fn();
  const bankQuestion = (id: string, question_type: string) => ({
    id, question: id, question_type, review_status: 'Approved', topic: 'DSA', difficulty: 'Easy',
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/tests')) return Response.json({ items: saved ? [saved] : [] });
    if (url.endsWith('/facets')) return Response.json({ categories: [], topics: [], question_types: [], companies: [], roles: [] });
    if (url.includes('/questions?')) {
      const params = new URL(url, 'http://localhost').searchParams;
      const type = params.get('question_type') || 'mcq';
      const items = params.get('sample')
        ? [bankQuestion('sample-first', type), bankQuestion('sample-second', type)]
        : [bankQuestion('bank-' + type, type)];
      return Response.json({ items, total: items.length, page: 1, pages: 1 });
    }
    if (url.endsWith('/custom-tests/audiences')) return Response.json({ groups: [
      { academic_year: 'Year 3', department: 'CSE', section: 'A', student_count: 25 },
      { academic_year: 'Year 3', department: 'ECE', section: 'B', student_count: 18 },
    ] });
    if (url.endsWith('/candidate-preview')) return Response.json({ questions: [
      { id: 'sample-first', section_name: 'Multiple choice', question: 'First candidate prompt', marks: 1, options: ['Option A', 'Option B'] },
      { id: 'sample-second', section_name: 'Multiple choice', question: 'Second candidate prompt', marks: 1, options: ['Option C', 'Option D'] },
      { id: 'bank-coding', section_name: 'Coding', question: 'Candidate coding prompt', marks: 5, options: [] },
    ] });
    if (options?.method === 'PUT' && url.includes('/tests/')) {
      saved = JSON.parse(String(options.body));
      return Response.json({ id: saved?.id });
    }
    if (url.endsWith('/publish')) {
      schedule(JSON.parse(String(options?.body)));
      return Response.json({ id: 'scheduled-synthetic', title: saved?.title, question_count: 3, assigned_count: 25 });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<AdminAssessmentHub hideNavbar />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create Assessment' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Blank assessment' }));
  fireEvent.change(screen.getByLabelText('Assessment name'), { target: { value: 'Cohort coding test' } });

  fireEvent.click(screen.getByRole('button', { name: 'Create New Section' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Multiple choice' }));
  fireEvent.click(screen.getByRole('button', { name: 'Choose questions' }));
  await screen.findByText('bank-mcq');
  fireEvent.click(screen.getByRole('switch', { name: 'Pick questions randomly' }));
  fireEvent.click(screen.getByRole('button', { name: 'Auto Pick' }));
  await screen.findByText('Added 2 matching approved questions.');
  fireEvent.click(screen.getAllByRole('button', { name: 'Done' }).at(-1)!);
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));

  fireEvent.click(screen.getByRole('button', { name: 'Create New Section' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Coding' }));
  fireEvent.change(screen.getByLabelText('Marks per question'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Choose questions' }));
  await screen.findByText('bank-coding');
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Done' }).at(-1)!);
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  fireEvent.click(screen.getByRole('button', { name: 'Proceed to Final Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Drafts (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue editing' }));
  fireEvent.click(screen.getByRole('button', { name: 'Proceed to Final Review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Choose schedule and cohorts' }));
  await screen.findByLabelText('Academic year');
  fireEvent.change(screen.getByLabelText('Academic year'), { target: { value: 'Year 3' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /CSE · A/ }));
  fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2030-08-01' } });
  fireEvent.change(screen.getByLabelText('Opens at'), { target: { value: '09:00' } });
  fireEvent.change(screen.getByLabelText('Closes at'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/Student instructions/), { target: { value: 'Read each question before answering.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview as candidate' }));
  const candidatePreview = await screen.findByRole('dialog', { name: 'Candidate preview' });
  expect(await screen.findByText('First candidate prompt')).toBeInTheDocument();
  expect(within(candidatePreview).getByText('Read each question before answering.')).toBeInTheDocument();
  expect(screen.getByText('Option A')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
  expect(screen.getByText('Second candidate prompt')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
  expect(screen.getByText('Candidate coding prompt')).toBeInTheDocument();
  expect(schedule).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish and assign' }));
  await screen.findByText('Cohort coding test has 3 questions and 25 assigned students.');
  expect(saved?.sections).toEqual([
    expect.objectContaining({ selectedQuestionIds: ['sample-first', 'sample-second'], type: 'MCQ' }),
    expect.objectContaining({ selectedQuestionIds: ['bank-coding'], marksPerQuestion: 5, type: 'Coding' }),
  ]);
  expect(schedule).toHaveBeenCalledWith(expect.objectContaining({ groups: [{ department: 'CSE', section: 'A' }] }));
  expect(screen.getByRole('link', { name: 'Open monitor' })).toHaveAttribute('href', '/assessment?admin=true&monitorTestId=scheduled-synthetic');
}, 10000);

it('saves an incomplete assessment from the builder and protects later unsaved edits', async () => {
  let draft: AdminAssessment | undefined;
  const confirmLeave = vi.spyOn(window, 'confirm').mockReturnValue(false);
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === 'PUT') {
      draft = JSON.parse(String(options.body));
      return Response.json({ id: draft?.id });
    }
    if (url.endsWith('/tests')) return Response.json({ items: [] });
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<AdminAssessmentHub hideNavbar />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Blank assessment' }));
  const title = screen.getByLabelText('Assessment name');
  fireEvent.change(title, { target: { value: 'Incomplete test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
  expect(await screen.findByText('Draft saved')).toBeInTheDocument();
  expect(draft).toEqual(expect.objectContaining({ title: 'Incomplete test', status: 'Draft', sections: [] }));
  fireEvent.change(title, { target: { value: 'Unsaved test title' } });
  fireEvent.click(screen.getByRole('button', { name: /Back to assessments/ }));
  expect(confirmLeave).toHaveBeenCalledTimes(1);
  expect(title).toHaveValue('Unsaved test title');
  confirmLeave.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: /Back to assessments/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Drafts (1)' }));
  expect(screen.getByText('Incomplete test')).toBeInTheDocument();
});

it.each(['Approved', 'Rejected'] as const)('records a %s question review from the admin bank', async (decision) => {
  let status = 'Pending Review';
  const record = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/facets')) return Response.json({ categories: [], topics: [], question_types: [], companies: [], roles: [] });
    if (url.includes('/questions?')) return Response.json({
      items: [{ id: 'review-fixture', question: 'Which data structure uses last-in first-out?',
        topic: 'DSA', options: ['Queue', 'Stack'], correct_option: 'B', review_status: status }],
      total: 1, page: 1, pages: 1,
    });
    if (url.endsWith('/review')) {
      const body = JSON.parse(String(options?.body));
      record(body);
      status = body.status;
      return Response.json({ question_id: 'review-fixture', review_status: status });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<MyQuestionsManager questions={[]} onDeleteQuestion={vi.fn()} onUpdateQuestion={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review question' }));
  await screen.findByRole('dialog', { name: 'Review question' });
  fireEvent.change(screen.getByLabelText('Decision'), { target: { value: decision } });
  fireEvent.change(screen.getByLabelText(/Review reason/), { target: { value: 'Checked the example and the answer key.' } });
  if (decision === 'Approved') {
    expect(screen.getByRole('button', { name: 'Save review' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Approval evidence/), { target: { value: 'Traced three pushes and two pops independently.' } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
  await screen.findByText(`Question ${decision.toLowerCase()}.`);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ status: decision, note: 'Checked the example and the answer key.' }));
  if (decision === 'Approved') expect(record.mock.calls[0][0].evidence).toBe('Traced three pushes and two pops independently.');
  else expect(record.mock.calls[0][0]).not.toHaveProperty('evidence');
});
