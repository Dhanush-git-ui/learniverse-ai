import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, CalendarDays, CheckCircle2, Circle, ClipboardCheck, Code2, PenLine, Play, Target } from 'lucide-react';
import {
  PLAN_CHANGE_EVENT,
  buildTodayPlan,
  companyLabel,
  daysUntil,
  isItemDone,
  loadStudy,
  localDateKey,
  recordMockStarted,
  savePlan,
  type PlanItem,
  type PlanProblem,
} from '@/utils/studyPlan';

const KIND_ICON = { lesson: BookOpen, practice: PenLine, coding: Code2, mock: ClipboardCheck } as const;

/** The coding problem list is large, so it is loaded only when a plan needs it. */
let problemCache: PlanProblem[] | null = null;
function loadProblems(): Promise<PlanProblem[]> {
  if (problemCache) return Promise.resolve(problemCache);
  return import('@/data/top100Data').then(({ TOP_100_QUESTIONS }) => {
    problemCache = TOP_100_QUESTIONS.map(({ id, title, difficulty }) => ({ id, title, difficulty }));
    return problemCache;
  });
}

function useStudy() {
  const [study, setStudy] = useState(loadStudy);
  useEffect(() => {
    const reload = () => setStudy(loadStudy());
    for (const name of [PLAN_CHANGE_EVENT, 'learniverse_auth_change', 'storage', 'focus']) window.addEventListener(name, reload);
    return () => {
      for (const name of [PLAN_CHANGE_EVENT, 'learniverse_auth_change', 'storage', 'focus']) window.removeEventListener(name, reload);
    };
  }, []);
  return study;
}

function Countdown({ testDate, company }: { testDate: string | null; company: string }) {
  const days = daysUntil(testDate, new Date());
  const label = companyLabel(company);
  if (days === null) return <span>Preparing for {label}</span>;
  if (days < 0) return <span>Your {label} date has passed. Set a new one.</span>;
  if (days === 0) return <span><strong className="text-ink-950">{label} is today.</strong> Good luck!</span>;
  return (
    <span>
      <strong className="text-ink-950">{days} day{days === 1 ? '' : 's'}</strong> to {label}
    </span>
  );
}

function ContinueButton({ to, title }: { to: string; title: string }) {
  return (
    <Link to={to} className="btn-ghost group max-w-full">
      <Play className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
      <span className="truncate">Continue: {title}</span>
    </Link>
  );
}

/**
 * Today's study plan built from the student's goal, or an invitation to set a goal.
 * `compact` drops the outer section spacing for use inside other pages.
 */
export function TodayPlan({ compact = false }: { compact?: boolean }) {
  const { goal, activity } = useStudy();
  const [problems, setProblems] = useState<PlanProblem[] | null>(problemCache);
  const today = localDateKey(new Date());

  useEffect(() => {
    if (goal && !problems) void loadProblems().then(setProblems).catch(() => setProblems([]));
  }, [goal, problems]);

  // The plan is frozen for the day, so a finished item stays ticked instead of being replaced by the next one.
  const plan = useMemo(() => {
    if (!goal) return null;
    if (activity.plan && activity.plan.date === today && activity.plan.goalSetAt === goal.setAt) return activity.plan;
    if (!problems) return null;
    return { date: today, goalSetAt: goal.setAt, items: buildTodayPlan(goal, activity, problems, new Date()) };
  }, [goal, activity, problems, today]);

  useEffect(() => {
    if (plan && plan !== activity.plan) savePlan(plan);
  }, [plan, activity.plan]);

  const recent = activity.last && Date.now() - new Date(activity.last.at).getTime() < 14 * 86_400_000 ? activity.last : null;
  const wrap = compact ? '' : 'mx-auto max-w-[1240px] px-5 sm:px-8 py-10';

  if (!goal) {
    return (
      <section aria-labelledby="plan-invite" className={wrap}>
        <div className="rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50 via-white to-indigo-50/60 p-6 sm:p-8 shadow-2xs">
          <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-center">
            <div>
              <p className="inline-flex items-center gap-2 font-sans text-sm font-semibold text-blue-700">
                <Target className="h-4 w-4" aria-hidden="true" /> Your plan
              </p>
              <h2 id="plan-invite" className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink-950">
                Know exactly what to study each day.
              </h2>
              <p className="mt-2 max-w-2xl font-sans text-ink-700 leading-relaxed">
                Pick your target company and test date, and answer 10 quick questions. You get a short plan for
                today, built around your weakest areas.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/start" className="btn-primary group">
                <span>Set your goal · 2 min</span>
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
              {recent && <ContinueButton to={recent.to} title={recent.title} />}
            </div>
          </div>
        </div>
      </section>
    );
  }

  const items: PlanItem[] = plan?.items ?? [];
  const done = items.filter(item => isItemDone(item, activity, plan?.date ?? today));
  const allDone = items.length > 0 && done.length === items.length;
  const nextItem = items.find(item => !done.includes(item));
  const minutesLeft = items.filter(item => !done.includes(item)).reduce((sum, item) => sum + item.minutes, 0);

  return (
    <section aria-labelledby="plan-today" className={wrap}>
      <div className="rounded-xl border border-ink-200 bg-white p-5 sm:p-7 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-2 font-sans text-sm text-ink-600">
              <CalendarDays className="h-4 w-4 text-blue-700" aria-hidden="true" />
              <Countdown testDate={goal.testDate} company={goal.company} />
            </p>
            <h2 id="plan-today" className="mt-1.5 font-display text-2xl sm:text-3xl font-semibold text-ink-950">
              {allDone ? "Today's plan is done." : "Today's plan"}
            </h2>
            <p className="mt-1 font-sans text-sm text-ink-600" aria-live="polite">
              {items.length === 0
                ? 'Building your plan…'
                : allDone
                  ? 'Come back tomorrow for the next step, or keep going on your own.'
                  : `${done.length} of ${items.length} done · about ${minutesLeft} minutes left`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {recent && recent.to !== nextItem?.to && <ContinueButton to={recent.to} title={recent.title} />}
            <Link to="/start" className="font-sans text-sm font-semibold text-blue-700 hover:underline">
              Change goal
            </Link>
          </div>
        </div>

        {items.length > 0 && (
          <div
            className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-ink-100"
            role="progressbar"
            aria-label="Today's plan progress"
            aria-valuemin={0}
            aria-valuemax={items.length}
            aria-valuenow={done.length}
          >
            <div className="h-full rounded-full bg-tick-600 transition-all duration-500" style={{ width: `${(done.length / items.length) * 100}%` }} />
          </div>
        )}

        <ol className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {items.map((item, index) => {
            const finished = done.includes(item);
            const Icon = KIND_ICON[item.kind];
            const isNext = item === nextItem;
            return (
              <li key={item.id}>
                <Link
                  to={item.to}
                  onClick={item.kind === 'mock' ? () => recordMockStarted() : undefined}
                  className={`group flex h-full flex-col rounded-lg border p-4 transition-colors ${
                    finished
                      ? 'border-tick-200 bg-tick-50/60'
                      : isNext
                        ? 'border-blue-300 bg-blue-50/50 hover:border-blue-500'
                        : 'border-ink-200 hover:border-blue-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wide text-ink-500">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" /> Step {index + 1} · {item.minutes} min
                    </span>
                    {finished ? (
                      <CheckCircle2 className="h-5 w-5 text-tick-600" aria-label="Done" />
                    ) : (
                      <Circle className="h-5 w-5 text-ink-300" aria-label="Not done yet" />
                    )}
                  </div>
                  <p className={`mt-2 font-sans font-semibold ${finished ? 'text-ink-500 line-through decoration-ink-300' : 'text-ink-950'}`}>
                    {item.title}
                  </p>
                  <p className="mt-1 flex-1 font-sans text-sm leading-relaxed text-ink-600">{item.detail}</p>
                  {!finished && (
                    <span className="mt-3 inline-flex items-center gap-1 font-sans text-sm font-semibold text-blue-700">
                      {isNext ? 'Start' : 'Open'}
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

export default TodayPlan;
