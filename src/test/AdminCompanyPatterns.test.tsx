import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import AdminAssessmentHub from '@/pages/AdminAssessmentHub';
import { QuestionReviewDialog } from '@/components/admin/QuestionReviewDialog';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const SAMPLE_PATTERNS = {
  combined_pool: { total_questions: 2358, approved_questions: 120, pending_review_questions: 2238 },
  patterns: [
    {
      slug: 'tcs',
      company: 'TCS',
      title: 'TCS NQT Pattern',
      exam_name: 'TCS NQT',
      duration_summary: '4 sections · 68 questions',
      section_timed: false,
      notes: 'Verbal (25), Numerical (20), Reasoning (20), and Coding (3).',
      advisory_stages: [],
      total_target_questions: 68,
      total_duration_minutes: 120,
      estimated_approved_coverage: 48,
      sections: [
        {
          key: 'tcs-verbal', name: 'Verbal Ability', type: 'MCQ', question_type: 'mcq',
          target_count: 25, count_label: '25', time_limit: 25, time_label: 'Sectional / shared',
          marks_per_question: 1, rule_summary: '25 Verbal MCQs', categories: ['Verbal Ability'],
          approved_available: 15, pending_available: 140, company_tagged_total: 100, company_tagged_approved: 0,
          supports_online_delivery: true,
        },
        {
          key: 'tcs-coding', name: 'Coding', type: 'Coding', question_type: 'coding',
          target_count: 3, count_label: '3', time_limit: 45, time_label: 'Coding round',
          marks_per_question: 20, rule_summary: '3 DSA Coding problems', categories: ['Programming and Coding'],
          approved_available: 3, pending_available: 40, company_tagged_total: 16, company_tagged_approved: 3,
          supports_online_delivery: true,
        },
      ],
    },
    {
      slug: 'jman-group',
      company: 'JMAN Group',
      title: 'JMAN Group Recruitment Pattern',
      exam_name: 'JMAN Group',
      duration_summary: '4 sections · 28 questions',
      section_timed: false,
      notes: 'Aptitude/Logical (10), Technical MCQs (10), DSA Coding (4), SQL Queries (4).',
      advisory_stages: [],
      total_target_questions: 28,
      total_duration_minutes: 120,
      estimated_approved_coverage: 28,
      sections: [
        {
          key: 'jman-aptitude', name: 'Aptitude / Logical Reasoning', type: 'MCQ', question_type: 'mcq',
          target_count: 10, count_label: '10', time_limit: 15, time_label: 'Round 1',
          marks_per_question: 1, rule_summary: '10 Aptitude & Logical MCQs', categories: ['Quantitative Aptitude', 'Logical Reasoning'],
          approved_available: 10, pending_available: 20, company_tagged_total: 0, company_tagged_approved: 0,
          supports_online_delivery: true,
        },
        {
          key: 'jman-sql', name: 'SQL', type: 'SQL', question_type: 'sql',
          target_count: 4, count_label: '4', time_limit: 40, time_label: 'Round 2',
          marks_per_question: 10, rule_summary: '4 SQL queries (joins, aggregate functions)', categories: ['DBMS and SQL'],
          approved_available: 4, pending_available: 4, company_tagged_total: 4, company_tagged_approved: 4,
          supports_online_delivery: true,
        },
      ],
    },
  ],
};

it('navigates to Company-Based section, displays patterns, and assembles a draft into SectionStepperWizard', async () => {
  const assembleSpy = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/tests')) return Response.json({ items: [] });
    if (url.endsWith('/facets')) return Response.json({ categories: [], topics: [], question_types: [], companies: [], roles: [] });
    if (url.endsWith('/company-patterns')) return Response.json(SAMPLE_PATTERNS);
    if (url.endsWith('/company-patterns/jman-group/assemble') && options?.method === 'POST') {
      assembleSpy();
      return Response.json({
        company_slug: 'jman-group',
        company: 'JMAN Group',
        title: 'JMAN Group Recruitment Pattern Assessment',
        roleName: 'JMAN Group',
        section_timed: false,
        sections: [
          {
            id: 's1', name: 'Aptitude / Logical Reasoning', type: 'MCQ', timeLimit: 15,
            targetQuestionsCount: 10, questionsCount: 10, marksPerQuestion: 1, score: 10,
            questionBreakdown: [], selectedQuestionIds: Array.from({ length: 10 }, (_, i) => `apt-${i}`),
            ruleSummary: '10 Aptitude & Logical MCQs',
          },
          {
            id: 's2', name: 'SQL', type: 'SQL', timeLimit: 40,
            targetQuestionsCount: 4, questionsCount: 4, marksPerQuestion: 10, score: 40,
            questionBreakdown: [], selectedQuestionIds: ['sql-1', 'sql-2', 'sql-3', 'sql-4'],
            ruleSummary: '4 SQL queries (joins, aggregate functions)',
          },
        ],
        assembly_summary: [
          { section_name: 'Aptitude / Logical Reasoning', section_type: 'MCQ', target_count: 10, filled_count: 10, shortage: 0, approved_pool_count: 10, pending_pool_count: 20, company_matched_count: 0 },
          { section_name: 'SQL', section_type: 'SQL', target_count: 4, filled_count: 4, shortage: 0, approved_pool_count: 4, pending_pool_count: 4, company_matched_count: 4 },
        ],
      });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));

  render(
    <MemoryRouter>
      <AdminAssessmentHub />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Company-Based' }));
  await screen.findByText('Company-Based Patterns');
  expect(screen.getByText('TCS NQT Pattern')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /JMAN Group/i }));
  expect(await screen.findByText('JMAN Group Recruitment Pattern')).toBeInTheDocument();
  expect(screen.getByText('4 SQL queries (joins, aggregate functions)')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Use JMAN Group Pattern' }));
  await waitFor(() => expect(assembleSpy).toHaveBeenCalledTimes(1));

  expect(await screen.findByText('Combined Pool Assembly Summary')).toBeInTheDocument();
  expect(screen.getByDisplayValue('JMAN Group Recruitment Pattern Assessment')).toBeInTheDocument();
  expect(screen.getByText('10 / 10 Questions')).toBeInTheDocument();
  expect(screen.getByText('4 / 4 Questions')).toBeInTheDocument();
});

it('requires picking a verified correct option when approving an unkeyed MCQ', async () => {
  const reviewSpy = vi.fn();
  const onReviewed = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/review') && options?.method === 'PATCH') {
      reviewSpy(JSON.parse(String(options.body)));
      return Response.json({ question_id: 'comp-tcs-verbal-001', review_status: 'Approved' });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));

  render(
    <QuestionReviewDialog
      question={{
        id: 'comp-tcs-verbal-001',
        prompt: 'The team remained steadfast ______ its schedule.',
        topic: 'Prepositions',
        subTopic: 'Prepositions',
        difficulty: 'Medium',
        tags: 'tcs',
        options: ['on', 'in', 'at', 'by'],
        questionType: 'mcq',
      }}
      onClose={vi.fn()}
      onReviewed={onReviewed}
    />,
  );

  fireEvent.change(screen.getByLabelText('Decision'), { target: { value: 'Approved' } });
  const saveButton = screen.getByRole('button', { name: 'Save review' });
  expect(saveButton).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Option B' }));
  fireEvent.change(screen.getByLabelText(/Review reason/i), { target: { value: 'Verified standard preposition usage.' } });
  fireEvent.change(screen.getByLabelText(/Approval evidence/i), { target: { value: 'Checked standard grammar reference: steadfast in commitment.' } });
  expect(saveButton).not.toBeDisabled();

  fireEvent.click(saveButton);
  await waitFor(() => expect(reviewSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'Approved', correct_option: 'B' })));
  expect(onReviewed).toHaveBeenCalledWith('Approved');
});
