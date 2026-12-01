import { useState } from 'react';
import { ArrowRight, CalendarDays, ClipboardCheck, Clock, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  assessmentCountdown, formatAssessmentSchedule, publishedStatus, useAssessmentClock,
  type PublishedAssessment,
} from '@/utils/scheduledAssessment';
import { trainerTestLink } from '@/utils/trainerTestLink';

const filters = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
] as const;

const statusStyles = {
  Live: 'bg-emerald-100 text-emerald-800',
  Ready: 'bg-emerald-100 text-emerald-800',
  Upcoming: 'bg-blue-100 text-blue-800',
  Completed: 'bg-slate-200 text-slate-700',
};

type Filter = typeof filters[number]['key'];

export function StudentAssessments({ tests, state, clockOffset, onRefresh }: {
  tests: PublishedAssessment[];
  state: 'idle' | 'loading' | 'ready' | 'error';
  clockOffset: number;
  onRefresh: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const now = useAssessmentClock(tests.some(test => Boolean(test.starts_at) && !test.submitted), clockOffset);
  const rows = tests.map(test => ({ test, status: publishedStatus(test, now) }));
  const open = rows.filter(({ status }) => status === 'Live' || status === 'Ready')
    .sort((a, b) => (Date.parse(a.test.ends_at ?? '') || Number.MAX_SAFE_INTEGER)
      - (Date.parse(b.test.ends_at ?? '') || Number.MAX_SAFE_INTEGER));
  const upcoming = rows.filter(({ status }) => status === 'Upcoming')
    .sort((a, b) => Date.parse(a.test.starts_at ?? '') - Date.parse(b.test.starts_at ?? ''));
  const past = rows.filter(({ status }) => status === 'Completed')
    .sort((a, b) => Date.parse(b.test.ends_at ?? '') - Date.parse(a.test.ends_at ?? ''));
  const groups = { all: [...open, ...upcoming, ...past], open, upcoming, past };

  return (
    <section id="my-assessments" tabIndex={-1} aria-labelledby="my-assessments-heading" aria-busy={state === 'loading'}
      className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 id="my-assessments-heading" className="text-xl font-extrabold tracking-tight text-slate-950">My assessments</h2>
        </div>
        {(state === 'ready' || state === 'loading') && (
          <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={state === 'loading'}>
            <RefreshCw aria-hidden="true" /> Refresh
          </Button>
        )}
      </div>

      {state === 'idle' && <p className="mt-4 text-sm text-slate-600">Sign in with your student account to see your assessments.</p>}
      {state === 'loading' && <p role="status" className="mt-4 text-sm text-slate-600">Loading assessments…</p>}
      {state === 'error' && (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>Couldn’t load your assessments.</p>
          <Button type="button" variant="outline" size="sm" onClick={onRefresh}>Retry</Button>
        </div>
      )}
      {state === 'ready' && tests.length === 0 && (
        <p className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-5 text-sm text-slate-600">
          You have no assessments yet. New tests will appear here when they’re published for you.
        </p>
      )}
      {tests.length > 0 && (
        <>
          <div role="group" aria-label="Filter assessments" className="mt-5 flex flex-wrap gap-2">
            {filters.map(({ key, label }) => (
              <Button key={key} type="button" variant="outline" size="sm" aria-pressed={filter === key} onClick={() => setFilter(key)}
                className={cn('rounded-lg', filter === key && 'border-blue-200 bg-blue-50 font-semibold text-blue-800 hover:bg-blue-100 hover:text-blue-800')}>
                {label} <span className="tabular-nums">{groups[key].length}</span>
              </Button>
            ))}
          </div>
          {groups[filter].length === 0 ? (
            <p className="mt-4 text-sm text-slate-600">No {filter} assessments.</p>
          ) : (
            <div className="mt-4 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {groups[filter].map(({ test, status }) => {
                const canStart = status === 'Live' || status === 'Ready';
                const badge = status === 'Completed' ? (test.submitted ? 'Submitted' : 'Closed') : status;
                const deadline = status === 'Upcoming' ? test.starts_at : status === 'Live' ? test.ends_at : null;
                const description = test.description || test.role_name;
                return (
                  <article key={test.test_id} className={cn('flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 p-4',
                    status === 'Live' ? 'border-emerald-200 bg-emerald-50/40' : 'bg-slate-50/50')}>
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="min-w-0 break-words font-bold leading-snug text-slate-950">{test.title}</h3>
                      <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', statusStyles[status])}>{badge}</span>
                    </div>
                    {description && <p className="break-words text-sm text-slate-600">{description}</p>}
                    <p className="text-xs font-medium text-slate-600">
                      {test.question_count} questions · {test.total_score ?? 0} marks · {test.total_time} min
                    </p>
                    {test.starts_at && test.ends_at && (
                      <div className="space-y-1.5 border-t border-slate-200 pt-3 text-sm text-slate-700">
                        <p className="flex items-start gap-2">
                          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          {formatAssessmentSchedule(test.starts_at, test.ends_at)}
                        </p>
                        {deadline && (
                          <p className="flex items-center gap-2 font-semibold tabular-nums text-blue-800">
                            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                            {status === 'Upcoming' ? 'Starts in' : 'Closes in'} {assessmentCountdown(deadline, now)}
                          </p>
                        )}
                      </div>
                    )}
                    {canStart && (
                      <Button asChild className="mt-auto w-full rounded-lg bg-blue-700 text-white hover:bg-blue-800">
                        <Link to={trainerTestLink(test.test_id)} aria-label={`Start test: ${test.title}`}>
                          Start test <ArrowRight aria-hidden="true" />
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
    </section>
  );
}
