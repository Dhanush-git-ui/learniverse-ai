import { useState } from 'react';
import { ArrowRight, CalendarDays, ClipboardCheck, Clock, RefreshCw, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  assessmentCountdown,
  formatAssessmentSchedule,
  publishedStatus,
  useAssessmentClock,
  type PublishedAssessment,
} from '@/utils/scheduledAssessment';
import { trainerTestLink } from '@/utils/trainerTestLink';
import { coverageLabel } from '@/utils/weeklyTests';
import { PracticeTests, WeekCoverageList, WeeklyResultToggle } from './WeeklyTests';

const filters = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
] as const;

const statusStyles = {
  Live: 'border border-tick-200 bg-tick-50 text-tick-800',
  Ready: 'border border-tick-200 bg-tick-50 text-tick-800',
  Upcoming: 'border border-blue-200 bg-blue-50 text-blue-800',
  Completed: 'border border-ink-200 bg-ink-100 text-ink-700',
};

type Filter = (typeof filters)[number]['key'];

export function StudentAssessments({
  tests,
  state,
  clockOffset,
  onRefresh,
}: {
  tests: PublishedAssessment[];
  state: 'idle' | 'loading' | 'ready' | 'error';
  clockOffset: number;
  onRefresh: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [refreshes, setRefreshes] = useState(0);
  const refresh = () => {
    setRefreshes(count => count + 1);
    onRefresh();
  };
  const now = useAssessmentClock(tests.some(test => Boolean(test.starts_at) && !test.submitted), clockOffset);
  const rows = tests.map(test => ({ test, status: publishedStatus(test, now) }));
  const open = rows
    .filter(({ status }) => status === 'Live' || status === 'Ready')
    .sort(
      (a, b) =>
        (Date.parse(a.test.ends_at ?? '') || Number.MAX_SAFE_INTEGER) -
        (Date.parse(b.test.ends_at ?? '') || Number.MAX_SAFE_INTEGER),
    );
  const upcoming = rows
    .filter(({ status }) => status === 'Upcoming')
    .sort((a, b) => Date.parse(a.test.starts_at ?? '') - Date.parse(b.test.starts_at ?? ''));
  const past = rows
    .filter(({ status }) => status === 'Completed')
    .sort((a, b) => Date.parse(b.test.ends_at ?? '') - Date.parse(a.test.ends_at ?? ''));
  const groups = { all: [...open, ...upcoming, ...past], open, upcoming, past };

  return (
    <section
      id="my-assessments"
      tabIndex={-1}
      aria-labelledby="my-assessments-heading"
      aria-busy={state === 'loading'}
      className="scroll-mt-20 rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700">
            <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="my-assessments-heading" className="font-heading text-xl font-semibold text-ink-950">
              My assessments
            </h2>
            {tests.length > 0 && (
              <p className="text-xs text-ink-600 tabular">
                {open.length} open · {upcoming.length} upcoming · {past.length} past
              </p>
            )}
          </div>
        </div>
        {(state === 'ready' || state === 'loading') && (
          <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={state === 'loading'}>
            <RefreshCw aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        )}
      </div>

      {state === 'idle' && (
        <p className="mt-4 text-sm text-ink-600">Sign in with your student account to see your assessments.</p>
      )}
      {state === 'loading' && (
        <p role="status" className="mt-4 text-sm text-ink-600">
          Loading assessments…
        </p>
      )}
      {state === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-mark-200 bg-mark-100 px-4 py-3 text-sm text-mark-800"
        >
          <p className="font-medium">Couldn’t load your assessments.</p>
          <Button type="button" variant="outline" size="sm" onClick={refresh}>
            Retry
          </Button>
        </div>
      )}
      {state === 'ready' && tests.length === 0 && (
        <p className="mt-4 rounded-lg border border-dashed border-ink-300 bg-paper-deep px-4 py-4 text-sm text-ink-600">
          You have no assessments yet. New tests will appear here when they’re published for you.
        </p>
      )}
      {tests.length > 0 && (
        <>
          <div role="group" aria-label="Filter assessments" className="mt-5 flex flex-wrap gap-2">
            {filters.map(({ key, label }) => (
              <Button
                key={key}
                type="button"
                variant="outline"
                size="sm"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={cn(
                  'rounded-md',
                  filter === key &&
                    'border-blue-600 bg-blue-50 font-semibold text-blue-800 hover:bg-blue-100 hover:text-blue-800',
                )}
              >
                {label} <span className="tabular">{groups[key].length}</span>
              </Button>
            ))}
          </div>
          {groups[filter].length === 0 ? (
            <p className="mt-4 text-sm text-ink-600">No {filter} assessments.</p>
          ) : (
            <div className="mt-4 grid gap-3.5 md:grid-cols-2 2xl:grid-cols-3">
              {groups[filter].map(({ test, status }) => {
                const canStart = status === 'Live' || status === 'Ready';
                const badge = status === 'Completed' ? (test.submitted ? 'Submitted' : 'Closed') : status;
                const deadline = status === 'Upcoming' ? test.starts_at : status === 'Live' ? test.ends_at : null;
                const description = test.description || test.role_name;
                const weekly = test.weekly;

                const ruleNotes: string[] = [];
                if (test.sections?.length) ruleNotes.push(`${test.sections.length} timed sections`);
                if (test.negative_marks) ruleNotes.push(`-${test.negative_marks} negative marking`);
                if (test.all_or_nothing_coding) ruleNotes.push('All-or-nothing coding');

                return (
                  <article
                    key={test.test_id}
                    className={cn(
                      'flex min-w-0 flex-col gap-3 rounded-lg border p-4 transition-colors',
                      status === 'Live' ? 'border-blue-300 bg-blue-50/45' : 'border-ink-200 bg-paper-deep',
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <h3 className="font-heading min-w-0 break-words text-base font-semibold leading-snug text-ink-950">
                          {test.title}
                        </h3>
                        {test.description && test.role_name && test.description !== test.role_name && (
                          <span className="inline-block rounded border border-ink-200 bg-white px-2 py-0.5 text-[11px] font-medium text-ink-700">
                            {test.role_name}
                          </span>
                        )}
                      </div>
                      <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold', statusStyles[status])}>
                        {badge}
                      </span>
                    </div>

                    {description && <p className="break-words text-sm text-ink-600">{description}</p>}

                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink-700 tabular">
                      <span className="rounded border border-ink-200 bg-white px-2 py-0.5">
                        {test.question_count ?? 0} questions
                      </span>
                      <span className="rounded border border-ink-200 bg-white px-2 py-0.5">
                        {test.total_score ?? 0} marks
                      </span>
                      <span className="rounded border border-ink-200 bg-white px-2 py-0.5">
                        {test.total_time ?? 0} min
                      </span>
                    </div>

                    {weekly && weekly.weeks.length > 0 && (
                      <details className="group rounded-md border border-ink-200 bg-white px-3 py-2" open={canStart}>
                        <summary className="cursor-pointer text-xs font-semibold text-ink-900">
                          Covers {coverageLabel(weekly.weeks.map(w => w.week))} ·{' '}
                          {weekly.weeks.reduce((sum, w) => sum + w.topics.length, 0)} topics
                        </summary>
                        <div className="mt-2">
                          <WeekCoverageList weeks={weekly.weeks} current={weekly.week} />
                        </div>
                      </details>
                    )}

                    {ruleNotes.length > 0 && (
                      <p className="flex items-center gap-1.5 text-xs text-ink-600">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-ink-500" aria-hidden="true" />
                        <span>{ruleNotes.join(' · ')}</span>
                      </p>
                    )}

                    {test.starts_at && test.ends_at && (
                      <div className="space-y-1.5 border-t border-ink-200 pt-3 text-sm text-ink-700">
                        <p className="flex items-start gap-2">
                          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
                          <span>{formatAssessmentSchedule(test.starts_at, test.ends_at, weekly?.timezone)}</span>
                        </p>
                        {deadline && (
                          <p className="flex items-center gap-2 font-semibold tabular text-blue-800">
                            <Clock className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                            <span>
                              {status === 'Upcoming' ? 'Starts in' : 'Closes in'} {assessmentCountdown(deadline, now)}
                            </span>
                          </p>
                        )}
                      </div>
                    )}

                    {status === 'Completed' && weekly && test.submitted && (
                      <div className="mt-auto">
                        <WeeklyResultToggle testId={test.test_id} />
                      </div>
                    )}

                    {status === 'Completed' && !weekly && test.submitted && test.result && (
                      <div className="mt-auto space-y-1 text-sm">
                        <p className="font-semibold text-ink-950">
                          Your marks: {test.result.total ?? 0} / {test.result.max_marks ?? test.total_score}
                          {test.result.percentage != null && <span className="font-normal text-ink-600"> ({test.result.percentage}%)</span>}
                        </p>
                        {test.result.weak_topics.length > 0 && (
                          <p className="text-xs text-ink-600">Revise: {test.result.weak_topics.join(', ')}</p>
                        )}
                      </div>
                    )}

                    {status === 'Completed' && !(weekly && test.submitted) && !(test.submitted && test.result) && (
                      <p className="mt-auto text-xs font-medium text-ink-600">
                        {test.submitted
                          ? 'Response recorded in your assessment history.'
                          : 'Scheduled window closed.'}
                      </p>
                    )}

                    {canStart && (
                      <Button asChild className="mt-auto w-full">
                        <Link to={trainerTestLink(test.test_id)} aria-label={`Start test: ${test.title}`}>
                          <span>Start test</span>
                          <ArrowRight aria-hidden="true" />
                        </Link>
                      </Button>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
      <PracticeTests enabled={state === 'ready'} reloadKey={refreshes} />
    </section>
  );
}
