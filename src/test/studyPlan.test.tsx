import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StartPage from '@/pages/StartPage';
import { TodayPlan } from '@/components/plan/TodayPlan';
import { QUICK_CHECK, scoreQuickCheck } from '@/data/quickCheck';
import { clearAuthSession, setAuthSession } from '@/utils/apiAuth';
import {
  buildTodayPlan,
  companyFocusAreas,
  daysUntil,
  isItemDone,
  loadStudy,
  rankAreas,
  recordLessonVisit,
  recordProblemSolved,
  saveGoal,
  type StudyActivity,
  type StudyGoal,
} from '@/utils/studyPlan';

const PROBLEMS = [
  { id: 1, title: 'Positive or Negative Number', difficulty: 'Easy' as const },
  { id: 2, title: 'Even or Odd Number', difficulty: 'Easy' as const },
  { id: 50, title: 'Two Sum', difficulty: 'Medium' as const },
];
const empty = (): StudyActivity => ({ lessons: {}, practice: {}, solved: [], last: null, mocks: [], plan: null });
const goal = (over: Partial<StudyGoal> = {}): StudyGoal => ({
  company: 'general',
  testDate: null,
  scores: { quant: 2, logical: 2, verbal: 2, cs: 2, coding: 2 },
  setAt: '2026-12-01T00:00:00.000Z',
  ...over,
});
const wrap = (ui: React.ReactNode) => render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{ui}</MemoryRouter>);

afterEach(() => localStorage.clear());

describe('quick check', () => {
  it('has two questions per area, each with a valid answer index', () => {
    const perArea: Record<string, number> = {};
    for (const q of QUICK_CHECK) {
      perArea[q.area] = (perArea[q.area] ?? 0) + 1;
      expect(q.answer).toBeGreaterThanOrEqual(0);
      expect(q.answer).toBeLessThan(q.options.length);
      expect(new Set(q.options).size).toBe(q.options.length);
    }
    expect(perArea).toEqual({ quant: 2, logical: 2, verbal: 2, cs: 2, coding: 2 });
  });

  it('spreads the right answers over the option letters', () => {
    expect(new Set(QUICK_CHECK.map(q => q.answer)).size).toBe(4);
  });

  it('scores correct answers per area', () => {
    const answers = Object.fromEntries(QUICK_CHECK.map(q => [q.id, q.area === 'verbal' ? (q.answer + 1) % 4 : q.answer]));
    expect(scoreQuickCheck(answers)).toEqual({ quant: 2, logical: 2, verbal: 0, cs: 2, coding: 2 });
  });
});

describe('planning', () => {
  it('maps company focus areas', () => {
    expect(companyFocusAreas('jman-group')).toEqual(['cs', 'coding']);
    expect(companyFocusAreas('general')).toEqual([]);
  });

  it('puts the weakest area first and uses the company to break ties', () => {
    expect(rankAreas(goal({ scores: { quant: 2, logical: 2, verbal: 0, cs: 2, coding: 2 } }))[0]).toBe('verbal');
    expect(rankAreas(goal({ company: 'jman-group', scores: null }))[0]).toBe('cs');
  });

  it('counts days to the test date', () => {
    const today = new Date(2026, 11, 14);
    expect(daysUntil('2026-12-21', today)).toBe(7);
    expect(daysUntil('2026-12-14', today)).toBe(0);
    expect(daysUntil(null, today)).toBeNull();
  });

  it('builds lesson, practice and coding items for the weakest area', () => {
    const items = buildTodayPlan(goal({ scores: { quant: 0, logical: 2, verbal: 2, cs: 2, coding: 2 } }), empty(), PROBLEMS, new Date(2026, 11, 14));
    expect(items.map(i => [i.kind, i.to])).toEqual([
      ['lesson', '/topics/quantitative-aptitude'],
      ['practice', '/topics/quantitative-aptitude?tab=mcq'],
      ['coding', '/top-100-codes?problem=1'],
    ]);
  });

  it('moves on to unread topics and unsolved problems', () => {
    const activity = { ...empty(), lessons: { 'sql-queries': '2026-12-10T10:00:00Z' }, solved: [1] };
    const items = buildTodayPlan(goal({ scores: { quant: 2, logical: 2, verbal: 2, cs: 0, coding: 2 } }), activity, PROBLEMS, new Date(2026, 11, 14));
    expect(items[0].to).toBe('/topics/dbms-fundamentals');
    expect(items[2].to).toBe('/top-100-codes?problem=2');
  });

  it('adds a timed mock test in the final week only', () => {
    const near = buildTodayPlan(goal({ testDate: '2026-12-18' }), empty(), PROBLEMS, new Date(2026, 11, 14));
    const far = buildTodayPlan(goal({ testDate: '2027-02-18' }), empty(), PROBLEMS, new Date(2026, 11, 14));
    expect(near.at(-1)?.kind).toBe('mock');
    expect(far.some(i => i.kind === 'mock')).toBe(false);
  });

  it('ticks off items from recorded activity', () => {
    saveGoal({ company: 'general', testDate: null, scores: null });
    recordLessonVisit('quantitative-aptitude', 'overview');
    recordProblemSolved(1);
    const { activity } = loadStudy();
    const today = new Date().toISOString().slice(0, 10);
    const [lesson, practice, coding] = buildTodayPlan(goal(), empty(), PROBLEMS, new Date());
    expect(isItemDone({ ...lesson, target: 'quantitative-aptitude' }, activity, '2000-01-01')).toBe(true);
    expect(isItemDone(practice, activity, today)).toBe(false);
    expect(isItemDone(coding, activity, today)).toBe(true);
  });

  it('ignores visits to pages that are not lessons', () => {
    recordLessonVisit('not-a-topic', 'overview');
    expect(loadStudy().activity.last).toBeNull();
  });
});

describe('setup and plan card', () => {
  it('invites a new visitor to set a goal', () => {
    wrap(<TodayPlan />);
    expect(screen.getByRole('link', { name: /Set your goal/ })).toHaveAttribute('href', '/start');
  });

  it('walks through target, date and the quick check, then shows the plan', async () => {
    wrap(<StartPage />);
    fireEvent.click(screen.getByRole('radio', { name: /JMAN Group/ }));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    fireEvent.click(screen.getByRole('button', { name: /I don.t know yet/ }));
    for (const q of QUICK_CHECK) {
      fireEvent.click(screen.getByRole('radio', { name: new RegExp(q.options[q.answer].replace(/[()]/g, '\\$&')) }));
      fireEvent.click(screen.getByRole('button', { name: /Next question|See my plan/ }));
    }
    expect(await screen.findByText('Your plan is ready.')).toBeInTheDocument();
    expect(screen.getByText(/You got 10 of 10/)).toBeInTheDocument();
    const saved = loadStudy().goal;
    expect(saved).toMatchObject({ company: 'jman-group', testDate: null, scores: { quant: 2, logical: 2, verbal: 2, cs: 2, coding: 2 } });
    expect(await screen.findByText(/Solve: /)).toBeInTheDocument();
  });

  it('keeps a guest goal when the student signs in, and keeps students apart', () => {
    saveGoal({ company: 'tcs', testDate: null, scores: null });
    const claims = btoa(JSON.stringify({ exp: Date.now() / 1000 + 600, role: 'student', student_identity_version: 2 }));
    setAuthSession({ token: `h.${claims}.s`, student: { roll_number: '24E51A0501', principal_id: 'student-a' } });
    expect(loadStudy()).toMatchObject({ identity: 'student-a', goal: { company: 'tcs' } });
    expect(localStorage.getItem('learniverse_plan:v1:guest')).toBeNull();

    setAuthSession({ token: `h.${claims}.s`, student: { roll_number: '24E51A0502', principal_id: 'student-b' } });
    expect(loadStudy()).toMatchObject({ identity: 'student-b', goal: null });
    clearAuthSession();
  });
});
