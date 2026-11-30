import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TestCreator from '@/components/admin/TestCreator';
import { MyAssessmentsDashboard } from '@/components/admin/MyAssessmentsDashboard';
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

it('shows published assessments in Active and offers a scoped preview link and Archive', () => {
  const archive = vi.fn();
  render(<MyAssessmentsDashboard assessments={[assessment]} onArchiveAssessment={archive}
    onCreateClick={vi.fn()} onDeleteAssessment={vi.fn()} onEditAssessment={vi.fn()} />);

  expect(screen.getByRole('button', { name: 'Active (1)' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${assessment.title}` }));
  const preview = screen.getByRole('link', { name: 'Preview as Candidate' });
  expect(new URL((preview as HTMLAnchorElement).href).searchParams.get('trainerTestId')).toBe(assessment.id);
  fireEvent.click(screen.getByRole('button', { name: 'Archive Assessment' }));
  expect(archive).toHaveBeenCalledWith(assessment.id);
});
