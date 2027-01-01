import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import StudentDashboard from '@/pages/StudentDashboard';
import { setAuthSession } from '@/utils/apiAuth';

function setStudentSession() {
  setAuthSession({ token: 'test-token', student: { roll_number: 'SCHED0001', name: 'Test Student' } });
}

function renderDashboard() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <StudentDashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('renders the clean readiness header, multi-insight roadmap, and top navbar destinations', async () => {
  setStudentSession();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [], data: { mcq_by_topic: [] } })));
  const { container } = renderDashboard();
  await screen.findByText('Start a practice session');
  expect(screen.getByRole('heading', { name: /CDC Placement Assessment · Not attempted/ })).toBeInTheDocument();

  // Redundant horizontal link row inside the header card is removed
  expect(screen.queryByRole('navigation', { name: 'Student dashboard' })).not.toBeInTheDocument();

  // Readiness strip and search/report controls are present in the header
  const readiness = screen.getByLabelText('Readiness summary');
  expect(within(readiness).getByText(/0 active days \(30d\)/)).toBeInTheDocument();
  expect(within(readiness).getByRole('link', { name: /0 \/ 10 topics explored/ })).toHaveAttribute('href', '/topics');
  expect(screen.getByPlaceholderText('Search topics')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Download report/i })).toBeDisabled();

  // Multi-insight smart next actions section replaces the single-card container
  expect(container.querySelector('#learning-roadmap')).toHaveTextContent('Smart next actions & gap remediation');
  expect(container.querySelector('#learning-roadmap')).toHaveTextContent('Solve 5 Easy coding problems');

  // Top navbar still provides main navigation links
  const mainNav = within(screen.getByRole('navigation', { name: 'Main navigation' }));
  expect(mainNav.getByRole('link', { name: 'Learn' })).toHaveAttribute('href', '/topics');
  expect(mainNav.getByRole('link', { name: 'Coding practice' })).toHaveAttribute('href', '/top-100-codes');
  const explorer = mainNav.getByRole('link', { name: 'CDC Explorer (opens another site)' });
  expect(explorer).toHaveAttribute('href', 'https://cdc-hitam.onrender.com/');
  expect(explorer).toHaveAttribute('target', '_blank');
});

it('prioritizes open tests, shows IST windows, and filters assessments by status', async () => {
  setStudentSession();
  const base = { role_name: 'Uploaded MCQ', total_time: 15, total_score: 5, question_count: 2 };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') {
      return Response.json({
        server_time: '2030-02-01T04:30:00Z',
        items: [
          { ...base, test_id: 'scheduled-future', title: 'Upcoming quiz', starts_at: '2030-02-01T05:00:00Z', ends_at: '2030-02-01T06:00:00Z' },
          { ...base, test_id: 'scheduled-live', title: 'Live quiz', starts_at: '2030-02-01T04:00:00Z', ends_at: '2030-02-01T05:00:00Z' },
          { ...base, test_id: 'scheduled-past', title: 'Completed quiz', starts_at: '2030-02-01T03:00:00Z', ends_at: '2030-02-01T04:00:00Z' },
          { ...base, test_id: 'scheduled-submitted', title: 'Submitted quiz', starts_at: '2030-02-01T04:00:00Z', ends_at: '2030-02-01T05:00:00Z', submitted: true },
        ],
      });
    }
    if (url === '/api/interview/sessions') return Response.json({ sessions: [], daily_limit: 5 });
    return Response.json({ data: { mcq_by_topic: [] } });
  }));
  renderDashboard();
  expect(await screen.findByRole('link', { name: 'Start live test' })).toHaveAttribute('href', '/assessment?trainerTestId=scheduled-live');
  const card = async (name: string) => within((await screen.findByRole('heading', { name })).closest('article')!);
  const upcoming = await card('Upcoming quiz');
  expect(upcoming.queryByRole('link', { name: /start test/i })).not.toBeInTheDocument();
  expect(upcoming.getByText(/Starts in/)).toBeInTheDocument();
  expect(upcoming.getByText(/IST/)).toBeInTheDocument();
  const live = await card('Live quiz');
  expect(live.getByRole('link', { name: 'Start test: Live quiz' })).toHaveAttribute('href', '/assessment?trainerTestId=scheduled-live');
  expect(live.getByText(/Closes in/)).toBeInTheDocument();
  expect((await card('Completed quiz')).getByText('Closed')).toBeInTheDocument();
  expect((await card('Submitted quiz')).getByText('Submitted')).toBeInTheDocument();

  const assessments = within(screen.getByRole('region', { name: 'My assessments' }));
  expect(assessments.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
    .toEqual(['Live quiz', 'Upcoming quiz', 'Submitted quiz', 'Completed quiz']);
  fireEvent.click(assessments.getByRole('button', { name: 'Upcoming 1' }));
  expect(assessments.getByRole('button', { name: 'Upcoming 1' })).toHaveAttribute('aria-pressed', 'true');
  expect(assessments.getAllByRole('heading', { level: 3 })).toEqual([assessments.getByRole('heading', { name: 'Upcoming quiz' })]);
  fireEvent.click(assessments.getByRole('button', { name: 'Past 2' }));
  expect(assessments.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual(['Submitted quiz', 'Completed quiz']);
  expect(assessments.queryByRole('link', { name: /start test/i })).not.toBeInTheDocument();
});

it('keeps the assessments section visible and lets students retry or refresh', async () => {
  setStudentSession();
  const loadAssessments = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(async () => Response.json({ items: [] }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') return loadAssessments();
    if (url === '/api/interview/sessions') return Response.json({ sessions: [], daily_limit: 5 });
    return Response.json({ data: { mcq_by_topic: [] } });
  }));
  renderDashboard();
  const assessments = within(screen.getByRole('region', { name: 'My assessments' }));
  expect(await assessments.findByRole('alert')).toHaveTextContent('Couldn’t load your assessments.');
  fireEvent.click(assessments.getByRole('button', { name: 'Retry' }));
  expect(await assessments.findByText(/You have no assessments yet/)).toBeInTheDocument();
  fireEvent.click(assessments.getByRole('button', { name: 'Refresh' }));
  expect(await assessments.findByText(/You have no assessments yet/)).toBeInTheDocument();
  expect(loadAssessments).toHaveBeenCalledTimes(3);
});

it('guards student data without a session and removes all saved identity on sign out', async () => {
  localStorage.setItem('learniverse_roll_number', 'SCHED0001');
  const fetchDashboard = vi.fn(async () => Response.json({ items: [], data: { mcq_by_topic: [] } }));
  vi.stubGlobal('fetch', fetchDashboard);
  const view = renderDashboard();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  expect(fetchDashboard).not.toHaveBeenCalled();
  view.unmount();
  setStudentSession();
  localStorage.setItem('learniverse_user', '{"token":"other-token"}');
  renderDashboard();
  await screen.findByText('Start a practice session');
  fireEvent.click(screen.getByRole('button', { name: 'Log out of Learniverse' }));
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  for (const key of ['learniverse_token', 'learniverse_student', 'learniverse_user', 'learniverse_roll_number']) {
    expect(localStorage.getItem(key)).toBeNull();
  }
});

it('offers to continue the last topic and recommends practice using recorded quiz attempts', async () => {
  setStudentSession();
  const data = {
    mcq_attempts: 4,
    mcq_topics_attempted: 1,
    mcq_accuracy_pct: 25,
    mcq_by_topic: [{ topic_slug: 'linked-lists', questions_attempted: 4, accuracy_pct: 25 }],
    recent_topics_visited: [{ topic_slug: 'sorting-algorithms', topic_name: 'Sorting Algorithms', duration_seconds: 90 }],
    recent_mcq_attempts: [{ topic_slug: 'linked-lists', question_id: 'list-01', is_correct: false }],
    streak_days: 2,
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/assessment/published-tests'
    ? Response.json({ items: [] })
    : url === '/api/interview/sessions'
      ? Response.json({ sessions: [], daily_limit: 5 })
      : Response.json({ data })));
  renderDashboard();
  expect(await screen.findByRole('link', { name: 'Continue learning' })).toHaveAttribute('href', '/topics/sorting-algorithms');
  expect(screen.getByRole('link', { name: /Review linked lists/i })).toHaveAttribute('href', '/topics/linked-lists');
  expect(screen.getByText('4 attempts')).toBeInTheDocument();
  expect(screen.getByText(/2 active days in the last 30 days/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Quizzes (1)' }));
  expect(screen.getByText('Question list-01')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Topics (1)' }));
  expect(screen.getByText(/1m 30s study time/)).toBeInTheDocument();
});

it('shows the saved practice solution and links to the completed question', async () => {
  setStudentSession();
  const code = 'def solve(n):\n    return "Even" if n % 2 == 0 else "Odd"';
  const data = {
    top100_solved: 1,
    recent_submissions: [{
      id: 1, problem_id: '2', problem_title: 'Even or Odd Number', topic_slug: 'top-100-codes',
      verdict: 'examples_passed', language: 'python', code, passed: 2, total: 2,
    }],
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/assessment/published-tests'
    ? Response.json({ items: [] })
    : url === '/api/interview/sessions'
      ? Response.json({ sessions: [], daily_limit: 5 })
      : Response.json({ data })));
  renderDashboard();
  const submission = within((await screen.findByText('Even or Odd Number')).closest('article')!);
  expect(submission.getByText('Completed')).toBeVisible();
  expect(submission.getByText('Examples passed 2 / 2')).toBeVisible();
  expect(submission.getByRole('link', { name: 'Open question' })).toHaveAttribute('href', '/top-100-codes?problem=2');
  fireEvent.click(submission.getByText('View saved solution (python)'));
  expect(submission.getByText(/def solve\(n\)/)).toBeVisible();
});

it('distinguishes 503 unavailable analytics from valid empty analytics and retries', async () => {
  setStudentSession();
  const loadSummary = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({
      data: {
        empty: true,
        coding_solved: 0,
        verified_coding_solved: 0,
        top100_solved: 0,
        mcq_by_topic: [],
      },
    }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') return Response.json({ items: [] });
    if (url === '/api/interview/sessions') return Response.json({ sessions: [], daily_limit: 5 });
    if (url === '/api/analytics/dashboard') return loadSummary();
    return new Response(null, { status: 503 });
  }));

  renderDashboard();
  expect(await screen.findByText('Couldn’t load your learning progress.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry progress' }));
  expect(await screen.findByText('Coding practice completed')).toBeVisible();
  expect(screen.queryByText('Couldn’t load your learning progress.')).not.toBeInTheDocument();
});

it('displays prerequisite gap links, AI mock interview snapshot, and CDC placement outcome details', async () => {
  setStudentSession();
  const data = {
    topics_viewed: 4,
    streak_days: 5,
    total_study_seconds: 1850,
    chat_messages_count: 14,
    mcq_attempts: 10,
    mcq_topics_attempted: 2,
    mcq_accuracy_pct: 60,
    mcq_by_topic: [
      { topic_slug: 'sorting-algorithms', questions_attempted: 5, accuracy_pct: 80 },
      { topic_slug: 'dynamic-programming', questions_attempted: 5, accuracy_pct: 40 },
    ],
    top100_solved: 12,
    top100_summary: {
      solved_total: 12,
      attempted_total: 16,
      easy_solved: 8,
      medium_solved: 4,
      hard_solved: 0,
    },
    placement: {
      total_marks: 16,
      max_marks: 20,
      percentage: 80,
      placement_tier: 'Tier 1: Super Dream (12+ LPA)',
      readiness_band: 'Product & AI High-Frequency Engineering',
      target_recruiters: ['Google', 'Amazon'],
      proctoring_clearance: 'PASSED',
      violations_count: 0,
      total_questions: 20,
      attempted: 19,
      correct_count: 16,
      wrong_count: 3,
      unanswered_count: 1,
      role: 'Software Engineer',
      submitted_at: '2026-12-10T10:00:00Z',
    },
  };
  const sessions = [
    {
      session_id: 'int-abc',
      type: 'technical',
      company: 'Amazon',
      role: 'SDE Intern',
      difficulty: 'medium',
      status: 'reported',
      overall_score: 78,
      started_at: '2026-12-12T09:30:00Z',
      round_title: null,
    },
  ];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') return Response.json({ items: [] });
    if (url === '/api/interview/sessions') return Response.json({ sessions, daily_limit: 5 });
    return Response.json({ data });
  }));

  renderDashboard();

  // Prerequisite gap insight + foundational cue for dynamic-programming
  const focusRegion = await screen.findByRole('region', { name: 'Focus areas & prerequisite gaps' });
  expect(within(focusRegion).getByText('Dynamic Programming')).toBeInTheDocument();
  expect(within(focusRegion).getByText(/Recursion, overlapping subproblems & memoization/)).toBeInTheDocument();
  expect(within(focusRegion).getByRole('link', { name: 'Sorting Algorithms' })).toHaveAttribute('href', '/topics/sorting-algorithms');
  expect(within(focusRegion).getByRole('link', { name: 'Hash Tables' })).toHaveAttribute('href', '/topics/hash-tables');
  expect(within(focusRegion).getByRole('link', { name: 'Binary Trees' })).toHaveAttribute('href', '/topics/binary-trees');

  // AI Tutor & DSA coverage
  expect(screen.getByText('14 AI tutor messages')).toBeInTheDocument();
  expect(screen.getByText(/4 \/ 10 topics explored/)).toBeInTheDocument();

  // AI Mock Interviews snapshot + Interviews tab
  const interviewRegion = screen.getByRole('region', { name: 'AI Mock Interviews' });
  expect(within(interviewRegion).getByText(/1 total session · 1 evaluated/)).toBeInTheDocument();
  expect(within(interviewRegion).getByText('78/100')).toBeInTheDocument();
  expect(within(interviewRegion).getByRole('link', { name: 'View report' })).toHaveAttribute('href', '/interview?session=int-abc');

  fireEvent.click(screen.getByRole('button', { name: 'Interviews (1)' }));
  expect(screen.getByRole('link', { name: 'Open report' })).toHaveAttribute('href', '/interview?session=int-abc');

  // CDC placement outcome details
  const cdcRegion = screen.getByRole('region', { name: 'HITAM CDC Placement Assessment' });
  expect(within(cdcRegion).getByText('80% Diagnostic Score')).toBeInTheDocument();
  expect(within(cdcRegion).getByText('0 proctoring flags')).toBeInTheDocument();
  expect(within(cdcRegion).getByText('16 correct')).toBeInTheDocument();
  expect(within(cdcRegion).getByText('3 wrong')).toBeInTheDocument();
  expect(within(cdcRegion).getByText('Google')).toBeInTheDocument();
  expect(within(cdcRegion).getByRole('button', { name: /Download Official CDC Report/i })).toBeEnabled();
  expect(within(cdcRegion).getByRole('link', { name: /Review Assessment Breakdown/i })).toHaveAttribute('href', '/assessment');
});

it('handles partial analytics data safely without NaN or undefined', async () => {
  setStudentSession();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') return Response.json({ items: [] });
    if (url === '/api/interview/sessions') return new Response(null, { status: 503 });
    return Response.json({ data: { empty: true } });
  }));

  const { container } = renderDashboard();
  await screen.findByText('Coding practice completed');
  expect(container.textContent).not.toContain('NaN');
  expect(container.textContent).not.toContain('undefined');
});

it('shows company-pattern readiness tracks, AI tutor activity, and readiness badge dialog', async () => {
  setStudentSession();
  localStorage.setItem('learniverse_streak', JSON.stringify({ current_streak: 4 }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/assessment/published-tests') {
      return Response.json({
        items: [
          {
            test_id: 'tcs-drive-1',
            title: 'TCS NQT Mock Drive',
            role_name: 'TCS',
            total_time: 60,
            total_score: 50,
            question_count: 30,
          },
        ],
      });
    }
    if (url === '/api/interview/sessions') return Response.json({ sessions: [], daily_limit: 5 });
    if (url.startsWith('/api/portfolio/')) {
      return Response.json({
        roll_number: 'SCHED0001',
        student_name: 'Test Student',
        problems_solved: 12,
        topics_attempted: 4,
        placement_tier: 'Tier 2: Dream (7 - 12 LPA)',
        strongest_topic: 'sorting-algorithms',
      });
    }
    return Response.json({
      data: {
        topics_viewed: 4,
        streak_days: 5,
        chat_messages_count: 9,
        code_review_count: 3,
        mcq_attempts: 5,
        mcq_accuracy_pct: 80,
        mcq_by_topic: [{ topic_slug: 'sorting-algorithms', questions_attempted: 5, accuracy_pct: 80 }],
        top100_solved: 12,
      },
    });
  }));

  renderDashboard();

  // Current streak + active days in readiness strip
  const readiness = await screen.findByLabelText('Readiness summary');
  expect(within(readiness).getByText(/4d streak · 5 active days \(30d\)/)).toBeInTheDocument();

  // AI Tutor, RAG & Code Review activity
  expect(screen.getByText('AI Tutor, RAG & Code Review activity')).toBeInTheDocument();
  expect(screen.getByText('9 msgs')).toBeInTheDocument();
  expect(screen.getByText('3 reviews')).toBeInTheDocument();

  // Company-Pattern & Assessment Readiness across the 8 tracks
  const companySection = screen.getByRole('region', { name: 'Company-pattern & assessment readiness' });
  for (const exam of ['TCS NQT', 'Infosys', 'Wipro NLTH', 'CTS GenC', 'Deloitte NLA', 'HCLTech OA', 'Birlasoft OA', 'JMAN Group']) {
    expect(within(companySection).getByRole('heading', { name: exam })).toBeInTheDocument();
  }
  expect(within(companySection).getByText('Scheduled test')).toBeInTheDocument();

  // Quick-launch coding problem & DSA syllabus overview
  expect(screen.getByRole('link', { name: /Quick launch:/i })).toHaveAttribute('href', '/top-100-codes?problem=1');
  expect(screen.getByText('DSA syllabus overview')).toBeInTheDocument();

  // Portfolio Readiness Badge dialog & SVG badge control
  fireEvent.click(within(readiness).getByRole('button', { name: /Readiness badge/i }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Student Readiness Badge & Portfolio');
  expect(screen.getByRole('dialog')).toHaveTextContent('Tier 2: Dream (7 - 12 LPA)');
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: /Download SVG badge/i })).toBeInTheDocument();
});
