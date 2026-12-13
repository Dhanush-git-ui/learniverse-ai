import { ArrowRight, CalendarDays } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { type RecentTopic } from '@/types/studentDashboard';
import {
  formatAssessmentSchedule, publishedStatus, useAssessmentClock, type PublishedAssessment,
} from '@/utils/scheduledAssessment';
import { trainerTestLink } from '@/utils/trainerTestLink';

export function StudentPriority({ tests, clockOffset, lastTopic, loading }: {
  tests: PublishedAssessment[];
  clockOffset: number;
  lastTopic?: RecentTopic;
  loading: boolean;
}) {
  const now = useAssessmentClock(tests.some(test => Boolean(test.starts_at) && !test.submitted), clockOffset);
  const scheduled = tests.filter(test => test.starts_at && test.ends_at && !test.submitted);
  const live = scheduled.filter(test => publishedStatus(test, now) === 'Live')
    .sort((a, b) => Date.parse(a.ends_at!) - Date.parse(b.ends_at!))[0];
  const upcoming = scheduled.filter(test => publishedStatus(test, now) === 'Upcoming')
    .sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!))[0];
  const deadline = live ?? upcoming;
  const title = live?.title ?? (lastTopic ? (lastTopic.topic_name || lastTopic.topic_slug.replace(/-/g, ' ')) : 'Start a practice session');
  const path = live ? trainerTestLink(live.test_id) : lastTopic ? `/topics/${encodeURIComponent(lastTopic.topic_slug)}` : '/top-100-codes';

  return (
    <section
      aria-labelledby="student-priority-heading"
      className="grid gap-5 rounded-xl border border-blue-900 bg-blue-950 p-6 text-white sm:grid-cols-[1fr_auto] sm:items-center sm:p-7"
    >
      <div>
        <h2 id="student-priority-heading" className="font-sans text-sm font-semibold text-blue-200">
          Today’s priority
        </h2>
        {loading && !live && !lastTopic ? (
          <p role="status" className="mt-2 text-sm text-ink-200">
            Checking your assessments and recent topics…
          </p>
        ) : (
          <>
            <p className="mt-1.5 break-words font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-white">
              {title}
            </p>
            <Button asChild className="mt-4 bg-blue-600 text-white border-blue-500 hover:bg-blue-500">
              <Link to={path}>
                <span>{live ? 'Start live test' : lastTopic ? 'Continue learning' : 'Start practice'}</span>
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </>
        )}
      </div>
      {deadline?.starts_at && deadline.ends_at && (
        <div className="flex items-start gap-3 rounded-lg border border-blue-800 bg-blue-900/70 p-4 text-sm sm:max-w-xs">
          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-blue-200" aria-hidden="true" />
          <div>
            <p className="font-semibold text-white">{live ? 'Open now' : `Next test · ${deadline.title}`}</p>
            <p className="mt-1 text-ink-200 tabular">{formatAssessmentSchedule(deadline.starts_at, deadline.ends_at)}</p>
          </div>
        </div>
      )}
    </section>
  );
}
