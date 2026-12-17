/**
 * The student's goal (target company, test date, starting-check scores) and recent
 * study activity, kept in this browser per signed-in student (or "guest"), plus the
 * pure function that turns them into today's plan.
 *
 * Nothing here is sensitive, so it lives in localStorage. It is keyed by student so a
 * shared lab computer does not show one student's plan to the next.
 */
import { COMPANY_PATTERN_TRACKS } from '@/components/dashboard/dashboardHelpers';
import { PLACEMENT_ORDER, SYLLABUS_ORDER } from '@/data/syllabus';
import { STUDY_AREAS, type StudyArea } from '@/data/quickCheck';
import { getTopicBySlug } from '@/services/TopicService';
import { hasAuthSession } from '@/utils/apiAuth';
import { logActivity } from '@/utils/activityLog';

export const PLAN_CHANGE_EVENT = 'learniverse_plan_change';
const PREFIX = 'learniverse_plan:v1:';
const GUEST = 'guest';

export interface StudyGoal {
  /** A company track slug, or 'general' when the student is not aiming at one company yet. */
  company: string;
  /** YYYY-MM-DD, or null when no date is known. */
  testDate: string | null;
  /** Correct answers per area in the starting check (0-2), or null if it was skipped. */
  scores: Record<StudyArea, number> | null;
  setAt: string;
}

export interface LastActivity {
  kind: 'lesson' | 'practice' | 'coding';
  title: string;
  to: string;
  at: string;
}

export interface StudyActivity {
  /** Lesson slug -> last time its overview was opened. */
  lessons: Record<string, string>;
  /** Lesson slug -> last time its practice tab was opened. */
  practice: Record<string, string>;
  /** Coding problem ids whose examples all passed. */
  solved: number[];
  last: LastActivity | null;
  /** Times a mock test was started from the plan. */
  mocks: string[];
  /** Today's plan, frozen for the day so finished items stay ticked instead of being replaced. */
  plan: { date: string; goalSetAt: string; items: PlanItem[] } | null;
}

export interface PlanItem {
  id: string;
  kind: 'lesson' | 'practice' | 'coding' | 'mock';
  title: string;
  detail: string;
  minutes: number;
  to: string;
  /** What finishes the item: a lesson/practice slug or a problem id. */
  target: string;
}

export interface PlanProblem {
  id: number;
  title: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
}

interface Stored {
  goal: StudyGoal | null;
  activity: StudyActivity;
}

const emptyActivity = (): StudyActivity => ({ lessons: {}, practice: {}, solved: [], last: null, mocks: [], plan: null });

/** Which student this browser is signed in as, or "guest". */
export function studyIdentity(): string {
  try {
    if (!hasAuthSession()) return GUEST;
    const student = JSON.parse(localStorage.getItem('learniverse_student') || 'null') || {};
    const user = JSON.parse(localStorage.getItem('learniverse_user') || 'null') || {};
    if (student.is_admin || student.role === 'admin' || user.role === 'admin') return GUEST;
    const id = student.principal_id || student.roll_number || student.rollNumber || user.id;
    return typeof id === 'string' && id ? id : GUEST;
  } catch {
    return GUEST;
  }
}

function read(identity: string): Stored | null {
  try {
    const raw = localStorage.getItem(PREFIX + identity);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { goal: parsed.goal ?? null, activity: { ...emptyActivity(), ...(parsed.activity ?? {}) } };
  } catch {
    return null;
  }
}

function write(identity: string, data: Stored): void {
  try {
    localStorage.setItem(PREFIX + identity, JSON.stringify(data));
  } catch {
    // Storage full or blocked: the plan still works for this page view.
  }
  window.dispatchEvent(new Event(PLAN_CHANGE_EVENT));
}

/**
 * The current student's data. A student who signs in after setting a goal as a guest
 * takes that guest goal and activity over, so the setup is not lost.
 */
export function loadStudy(): Stored & { identity: string } {
  const identity = studyIdentity();
  const own = read(identity);
  if (own || identity === GUEST) return { identity, ...(own ?? { goal: null, activity: emptyActivity() }) };
  const guest = read(GUEST);
  if (guest?.goal) {
    write(identity, guest);
    try { localStorage.removeItem(PREFIX + GUEST); } catch { /* ignore */ }
    return { identity, ...guest };
  }
  return { identity, goal: null, activity: emptyActivity() };
}

export function saveGoal(goal: Omit<StudyGoal, 'setAt'>): StudyGoal {
  const { identity, activity } = loadStudy();
  const full = { ...goal, setAt: new Date().toISOString() };
  write(identity, { goal: full, activity: { ...activity, plan: null } });
  logActivity('study_goal_set', { ...full });
  return full;
}

export function clearGoal(): void {
  const { identity, activity } = loadStudy();
  write(identity, { goal: null, activity: { ...activity, plan: null } });
  logActivity('study_goal_cleared');
}

function update(change: (activity: StudyActivity) => StudyActivity): void {
  const { identity, goal, activity } = loadStudy();
  write(identity, { goal, activity: change(activity) });
}

export function recordLessonVisit(slug: string, tab: 'overview' | 'practice' | 'other'): void {
  const title = getTopicBySlug(slug)?.title;
  if (!title) return;
  const at = new Date().toISOString();
  update(a => ({
    ...a,
    lessons: tab === 'overview' ? { ...a.lessons, [slug]: at } : a.lessons,
    practice: tab === 'practice' ? { ...a.practice, [slug]: at } : a.practice,
    last: tab === 'practice'
      ? { kind: 'practice', title: `${title} · practice`, to: `/topics/${slug}?tab=mcq`, at }
      : { kind: 'lesson', title, to: `/topics/${slug}`, at },
  }));
}

export function recordProblemOpened(problem: PlanProblem): void {
  logActivity('problem_opened', { problem_id: problem.id, title: problem.title });
  update(a => ({
    ...a,
    last: { kind: 'coding', title: problem.title, to: `/top-100-codes?problem=${problem.id}`, at: new Date().toISOString() },
  }));
}

export function recordProblemSolved(id: number): void {
  update(a => (a.solved.includes(id) ? a : { ...a, solved: [...a.solved, id] }));
}

export function recordMockStarted(): void {
  logActivity('mock_started');
  update(a => ({ ...a, mocks: [...a.mocks, new Date().toISOString()].slice(-20) }));
}

export function savePlan(plan: StudyActivity['plan']): void {
  if (plan) logActivity('study_plan_saved', { plan });
  update(a => ({ ...a, plan }));
}

// ── Planning (pure) ──────────────────────────────────────────────────────────

const AREA_TOPICS: Record<StudyArea, string[]> = {
  quant: ['quantitative-aptitude'],
  logical: ['logical-reasoning'],
  verbal: ['verbal-ability'],
  cs: PLACEMENT_ORDER.filter(s => !['quantitative-aptitude', 'logical-reasoning', 'verbal-ability'].includes(s)),
  coding: SYLLABUS_ORDER,
};

const AREA_MATCH: [StudyArea, RegExp][] = [
  ['quant', /aptitude|quant|numerical/i],
  ['logical', /aptitude|reason|logical|cognitive/i],
  ['verbal', /verbal|english|communication|essay/i],
  ['cs', /cs core|technical|sql|pseudocode/i],
  ['coding', /coding|dsa/i],
];

/** The areas a company's test weighs most. "general" weighs everything equally. */
export function companyFocusAreas(company: string): StudyArea[] {
  const track = COMPANY_PATTERN_TRACKS.find(t => t.slug === company);
  if (!track) return [];
  return STUDY_AREAS.map(a => a.id).filter(area =>
    track.focusAreas.some(focus => AREA_MATCH.some(([a, re]) => a === area && re.test(focus))),
  );
}

export function companyLabel(company: string): string {
  const track = COMPANY_PATTERN_TRACKS.find(t => t.slug === company);
  return track ? track.examName : 'your placement tests';
}

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Whole days from today to the test date; 0 on the day, negative once it has passed. */
export function daysUntil(testDate: string | null, today: Date): number | null {
  if (!testDate || !/^\d{4}-\d{2}-\d{2}$/.test(testDate)) return null;
  const [y, m, d] = testDate.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - now) / 86_400_000);
}

/** Areas from most to least in need of work: low starting-check score first, company focus breaks ties. */
export function rankAreas(goal: StudyGoal): StudyArea[] {
  const focus = companyFocusAreas(goal.company);
  const order = STUDY_AREAS.map(a => a.id);
  const need = (area: StudyArea) => {
    const score = goal.scores ? goal.scores[area] : 1;
    return (2 - score) * 2 + (focus.includes(area) ? 1.5 : 0);
  };
  return [...order].sort((a, b) => need(b) - need(a) || order.indexOf(a) - order.indexOf(b));
}

function nextTopic(area: StudyArea, activity: StudyActivity): string {
  const topics = AREA_TOPICS[area];
  const unread = topics.find(slug => !activity.lessons[slug]);
  if (unread) return unread;
  // Everything read: review the one read longest ago.
  return [...topics].sort((a, b) => activity.lessons[a].localeCompare(activity.lessons[b]))[0];
}

function nextProblem(activity: StudyActivity, problems: PlanProblem[]): PlanProblem | null {
  const solved = new Set(activity.solved);
  const level: PlanProblem['difficulty'] = solved.size < 15 ? 'Easy' : solved.size < 40 ? 'Medium' : 'Hard';
  return problems.find(p => p.difficulty === level && !solved.has(p.id)) ?? problems.find(p => !solved.has(p.id)) ?? null;
}

/** Today's three or four items: learn the weakest area, practise it, solve one problem, and a mock test near the date. */
export function buildTodayPlan(goal: StudyGoal, activity: StudyActivity, problems: PlanProblem[], today: Date): PlanItem[] {
  const ranked = rankAreas(goal);
  const lessonArea = ranked[0];
  const slug = nextTopic(lessonArea, activity);
  const topic = getTopicBySlug(slug);
  const title = topic?.title ?? slug;
  const reviewing = Boolean(activity.lessons[slug]);
  const areaLabel = STUDY_AREAS.find(a => a.id === lessonArea)?.label ?? '';

  const items: PlanItem[] = [
    {
      id: `lesson:${slug}`,
      kind: 'lesson',
      title: `${reviewing ? 'Review' : 'Read'}: ${title}`,
      detail: `${areaLabel} is where you can gain the most right now.`,
      minutes: 10,
      to: `/topics/${slug}`,
      target: slug,
    },
    {
      id: `practice:${slug}`,
      kind: 'practice',
      title: `Practise: ${title}`,
      detail: 'Answer the practice questions straight after reading, while it is fresh.',
      minutes: 10,
      to: `/topics/${slug}?tab=mcq`,
      target: slug,
    },
  ];

  const problem = nextProblem(activity, problems);
  if (problem) {
    items.push({
      id: `coding:${problem.id}`,
      kind: 'coding',
      title: `Solve: ${problem.title}`,
      detail: `${problem.difficulty} · ${activity.solved.length} solved so far. Pass all the examples to tick it off.`,
      minutes: problem.difficulty === 'Easy' ? 15 : 25,
      to: `/top-100-codes?problem=${problem.id}`,
      target: String(problem.id),
    });
  }

  const days = daysUntil(goal.testDate, today);
  if (days !== null && days >= 0 && days <= 7) {
    items.push({
      id: 'mock',
      kind: 'mock',
      title: 'Take a timed mock test',
      detail: days === 0 ? 'Your test is today: a short warm-up helps.' : `${days} day${days === 1 ? '' : 's'} to go: practise under exam timing.`,
      minutes: 60,
      to: '/assessment',
      target: 'mock',
    });
  }
  return items;
}

/** Whether an item has been done since the plan was made (today). */
export function isItemDone(item: PlanItem, activity: StudyActivity, planDate: string): boolean {
  const since = (iso?: string) => Boolean(iso && localDateKey(new Date(iso)) >= planDate);
  switch (item.kind) {
    case 'lesson': return since(activity.lessons[item.target]);
    case 'practice': return since(activity.practice[item.target]);
    case 'coding': return activity.solved.includes(Number(item.target));
    case 'mock': return activity.mocks.some(at => since(at));
  }
}
