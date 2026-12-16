import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, BookOpen, Dumbbell, ListChecks } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { trainerTestLink } from '@/utils/trainerTestLink';
import {
  WeeklyApiError,
  coverageLabel,
  createPractice,
  fetchPracticeHistory,
  fetchWeeklyPlan,
  fetchWeeklyResult,
  previewPractice,
  type PracticeHistoryItem,
  type PracticePreview,
  type WeekCoverage,
  type WeeklyPlan,
  type WeeklyResult,
} from '@/utils/weeklyTests';

/** The weeks and topics a test covers, shown before the student starts. */
export function WeekCoverageList({ weeks, current }: { weeks: WeekCoverage[]; current?: number }) {
  return (
    <ul className="space-y-1.5 text-xs text-ink-700">
      {weeks.map(week => (
        <li key={week.week} className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="font-semibold text-ink-900 tabular">
            Week {week.week}
            {week.week === current && <span className="ml-1 font-medium text-blue-800">(this week)</span>}
            {typeof week.question_count === 'number' && (
              <span className="ml-1 font-normal text-ink-600">· {week.question_count} Qs</span>
            )}
          </span>
          <span className="min-w-0 break-words">{week.topics.join(', ')}</span>
        </li>
      ))}
    </ul>
  );
}

/** Overall score, marks per week and the topics to revise. */
export function WeeklyResultPanel({ result }: { result: WeeklyResult }) {
  const { score } = result;
  return (
    <div className="space-y-3 text-left" aria-label="Weekly test result">
      <p className="text-sm text-ink-800">
        <span className="font-heading text-lg font-semibold text-ink-950 tabular">
          {score.total} / {score.max_marks}
        </span>{' '}
        <span className="tabular">({score.percentage}%)</span> · {score.attempted} of {score.question_count} answered
      </p>
      <table className="w-full text-xs">
        <caption className="sr-only">Marks per week</caption>
        <thead>
          <tr className="text-left text-ink-600">
            <th scope="col" className="py-1 font-medium">Week</th>
            <th scope="col" className="py-1 font-medium">Correct</th>
            <th scope="col" className="py-1 font-medium">Marks</th>
            <th scope="col" className="py-1 font-medium">Score</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {result.weeks.map(week => (
            <tr key={week.week} className="border-t border-ink-200">
              <th scope="row" className="py-1 text-left font-semibold text-ink-900">Week {week.week}</th>
              <td className="py-1">{week.correct} / {week.questions}</td>
              <td className="py-1">{week.marks} / {week.max_marks}</td>
              <td className="py-1">
                <span className={cn('font-semibold', week.percentage >= 60 ? 'text-tick-800' : 'text-mark-800')}>
                  {week.percentage}%
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-ink-900">
          <BookOpen className="h-3.5 w-3.5 text-ink-500" aria-hidden="true" />
          Topics to revise
        </h4>
        {result.revise_topics.length === 0 ? (
          <p className="mt-1 text-xs text-ink-600">Nothing to revise: every answer was correct.</p>
        ) : (
          <ul className="mt-1 space-y-0.5 text-xs text-ink-700">
            {result.revise_topics.map(topic => (
              <li key={`${topic.week}:${topic.topic}`}>
                <span className="font-medium text-ink-900">{topic.topic}</span>{' '}
                <span className="text-ink-600 tabular">
                  (Week {topic.week}, missed {topic.missed} of {topic.questions})
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** A "View result" toggle that loads the per-week result of a submitted weekly test. */
export function WeeklyResultToggle({ testId, initial }: { testId: string; initial?: WeeklyResult }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<WeeklyResult | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || result) return;
    try {
      setError(null);
      setResult(await fetchWeeklyResult(testId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the result.');
    }
  };

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={toggle}>
        {open ? 'Hide result' : 'View result'}
      </Button>
      {open && (result ? <WeeklyResultPanel result={result} /> : error ? (
        <p role="alert" className="text-xs text-mark-800">{error}</p>
      ) : (
        <p role="status" className="text-xs text-ink-600">Loading result…</p>
      ))}
    </div>
  );
}

function PracticeBuilder({
  plan,
  open,
  onOpenChange,
}: {
  plan: WeeklyPlan;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<number[]>([]);
  const [preview, setPreview] = useState<PracticePreview | null>(null);
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const requestId = useRef<string>(crypto.randomUUID());
  const weeks = plan.released_weeks;
  const allSelected = weeks.length > 0 && selected.length === weeks.length;

  useEffect(() => {
    if (!open) return;
    setSelected([]);
    setPreview(null);
    setPreviewState('idle');
    setError(null);
    requestId.current = crypto.randomUUID();
  }, [open]);

  useEffect(() => {
    if (!open || selected.length === 0) {
      setPreview(null);
      setPreviewState('idle');
      return;
    }
    const controller = new AbortController();
    setPreviewState('loading');
    const timer = window.setTimeout(() => {
      previewPractice(selected, controller.signal)
        .then(data => {
          setPreview(data);
          setPreviewState('ready');
        })
        .catch(err => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : 'Could not check these weeks.');
          setPreviewState('error');
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, selected]);

  const toggleWeek = (week: number, checked: boolean) => {
    setError(null);
    requestId.current = crypto.randomUUID();
    setSelected(current => (checked ? [...current, week] : current.filter(w => w !== week)).sort((a, b) => a - b));
  };

  const toggleAll = (checked: boolean) => {
    setError(null);
    requestId.current = crypto.randomUUID();
    setSelected(checked ? weeks.map(w => w.week) : []);
  };

  const ready = previewState === 'ready' && preview && preview.problems.length === 0;

  const start = async () => {
    if (!ready) return;
    setStarting(true);
    setError(null);
    try {
      const created = await createPractice(selected, requestId.current);
      onOpenChange(false);
      navigate(trainerTestLink(created.test_id));
    } catch (err) {
      if (err instanceof WeeklyApiError && err.problems.length && preview) {
        setPreview({ ...preview, problems: err.problems });
      }
      setError(err instanceof Error ? err.message : 'Could not create the practice test.');
    } finally {
      setStarting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Build a practice test</DialogTitle>
          <DialogDescription>
            Pick any released weeks of {plan.plan.title}. Practice scores are kept separately and never change your
            weekend test result.
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-2">
          <legend className="sr-only">Weeks to include</legend>
          <label className="flex items-center gap-2.5 rounded-md border border-ink-200 bg-paper-deep px-3 py-2 text-sm font-semibold text-ink-900">
            <Checkbox
              checked={allSelected}
              onCheckedChange={value => toggleAll(value === true)}
              aria-label="Select all weeks"
            />
            Select all ({weeks.length} {weeks.length === 1 ? 'week' : 'weeks'})
          </label>
          <ul className="space-y-1.5">
            {weeks.map(week => {
              const checked = selected.includes(week.week);
              return (
                <li key={week.week}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-sm',
                      checked ? 'border-blue-300 bg-blue-50/60' : 'border-ink-200 bg-white',
                    )}
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={checked}
                      onCheckedChange={value => toggleWeek(week.week, value === true)}
                      aria-label={`Week ${week.week}`}
                    />
                    <span className="min-w-0">
                      <span className="font-semibold text-ink-900">
                        Week {week.week}
                        {week.title ? ` · ${week.title}` : ''}
                      </span>
                      <span className="block break-words text-xs text-ink-600">{week.topics.join(', ')}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>

        <section aria-live="polite" className="space-y-2 rounded-md border border-ink-200 bg-paper-deep p-3 text-sm">
          <h3 className="flex items-center gap-1.5 font-semibold text-ink-900">
            <ListChecks className="h-4 w-4 text-ink-500" aria-hidden="true" />
            {selected.length ? `Covers ${coverageLabel(selected)}` : 'Choose at least one week'}
          </h3>
          {previewState === 'loading' && <p className="text-xs text-ink-600">Checking the question bank…</p>}
          {preview && previewState === 'ready' && (
            <>
              <p className="text-xs font-medium text-ink-700 tabular">
                {preview.question_count} questions · {preview.total_marks} marks · {preview.duration_minutes} min
              </p>
              <WeekCoverageList weeks={preview.weeks} />
              {preview.problems.length > 0 && (
                <div role="alert" className="space-y-1 rounded-md border border-mark-200 bg-mark-100 p-2 text-xs text-mark-800">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    This practice test can’t be built yet
                  </p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {preview.problems.map(problem => (
                      <li key={problem.message}>{problem.message}</li>
                    ))}
                  </ul>
                  <p>Untick that week, or ask your trainer to add questions for it.</p>
                </div>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-xs font-medium text-mark-800">
              {error}
            </p>
          )}
        </section>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={start} disabled={!ready || starting}>
            {starting ? 'Creating…' : 'Start practice test'}
            <ArrowRight aria-hidden="true" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const practiceBadge: Record<PracticeHistoryItem['status'], string> = {
  'Not started': 'border border-blue-200 bg-blue-50 text-blue-800',
  'In progress': 'border border-tick-200 bg-tick-50 text-tick-800',
  Submitted: 'border border-ink-200 bg-ink-100 text-ink-700',
  Expired: 'border border-ink-200 bg-ink-100 text-ink-600',
};

/**
 * The "Build practice test" button and the student's practice history. Renders nothing
 * for a student who has no learning plan.
 */
export function PracticeTests({ enabled, reloadKey }: { enabled: boolean; reloadKey?: number }) {
  const [plan, setPlan] = useState<WeeklyPlan | null>(null);
  const [history, setHistory] = useState<PracticeHistoryItem[]>([]);
  const [builderOpen, setBuilderOpen] = useState(false);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const loaded = await fetchWeeklyPlan(signal);
      if (signal.aborted) return;
      if (!loaded?.plan || !Array.isArray(loaded.released_weeks)) throw new Error('No learning plan.');
      setPlan(loaded);
      const practice = await fetchPracticeHistory(signal);
      if (!signal.aborted) setHistory(Array.isArray(practice?.items) ? practice.items : []);
    } catch {
      if (!signal.aborted) {
        setPlan(null);
        setHistory([]);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [enabled, load, reloadKey]);

  const canBuild = useMemo(() => Boolean(plan && plan.released_weeks.length > 0), [plan]);
  if (!plan) return null;

  return (
    <div className="mt-6 border-t border-ink-200 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-heading flex items-center gap-2 text-base font-semibold text-ink-950">
            <Dumbbell className="h-4 w-4 text-blue-700" aria-hidden="true" />
            Practice tests
          </h3>
          <p className="text-xs text-ink-600">
            {plan.plan.title} · Week {Math.min(plan.plan.current_week, plan.plan.total_weeks)} of {plan.plan.total_weeks}
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setBuilderOpen(true)} disabled={!canBuild}>
          Build practice test
        </Button>
      </div>
      {!canBuild && <p className="mt-2 text-xs text-ink-600">Practice opens once week 1 of your plan begins.</p>}
      {history.length === 0 ? (
        canBuild && (
          <p className="mt-3 text-sm text-ink-600">No practice tests yet. Build one from any weeks released so far.</p>
        )
      ) : (
        <ul className="mt-3 grid gap-3 md:grid-cols-2 2xl:grid-cols-3" aria-label="Practice history">
          {history.map(item => (
            <li key={item.test_id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-ink-200 bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="font-heading text-sm font-semibold text-ink-950">{coverageLabel(item.weeks)}</p>
                <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold', practiceBadge[item.status])}>
                  {item.status}
                </span>
              </div>
              <p className="text-xs text-ink-600 tabular">
                {item.question_count} questions · {item.total_score} marks · {item.total_time} min
                {item.result && ` · scored ${item.result.score.total} / ${item.result.score.max_marks}`}
              </p>
              {(item.status === 'Not started' || item.status === 'In progress') && (
                <Button asChild size="sm" className="mt-auto">
                  <Link to={trainerTestLink(item.test_id)} aria-label={`${item.status === 'In progress' ? 'Resume' : 'Start'} practice: ${coverageLabel(item.weeks)}`}>
                    {item.status === 'In progress' ? 'Resume' : 'Start'}
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              )}
              {item.status === 'Submitted' && item.result && (
                <WeeklyResultToggle testId={item.test_id} initial={item.result} />
              )}
            </li>
          ))}
        </ul>
      )}
      <PracticeBuilder plan={plan} open={builderOpen} onOpenChange={setBuilderOpen} />
    </div>
  );
}
