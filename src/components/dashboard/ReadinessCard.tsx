/** The Placement Readiness Index in short, on the student dashboard. */
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { summaryLines } from '@/components/readiness/Overview';
import { ScoreRing, StatusBadge, points } from '@/components/readiness/parts';
import { myKey, readinessApi } from '@/utils/readinessApi';

export function ReadinessCard() {
  const { data, error, refetch } = useQuery({ queryKey: myKey('me'), queryFn: () => readinessApi.mine(), staleTime: 60_000, retry: 1 });
  return (
    <section aria-labelledby="dashboard-readiness" className="rounded-xl border border-ink-200 bg-white p-5 shadow-2xs sm:p-6">
      {!data ? (
        <div className="text-sm text-ink-600">
          <h2 id="dashboard-readiness" className="font-heading text-lg font-semibold text-ink-950">Placement readiness</h2>
          {error ? <p role="alert" className="mt-1">{error.message} <button type="button" onClick={() => void refetch()} className="min-h-[32px] font-semibold text-blue-700 hover:underline">Try again</button></p>
            : <p role="status" className="mt-1">Working out your readiness…</p>}
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-7 lg:grid-cols-[auto_1fr_minmax(0,20rem)]">
          <ScoreRing score={data.overall.score} size={112} label="Overall placement readiness" />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 id="dashboard-readiness" className="font-heading text-lg font-semibold text-ink-950">Placement readiness</h2>
              {data.overall.classification && <StatusBadge status={data.overall.classification} />}
            </div>
            {data.overall.score === null && <p className="mt-1.5 text-sm text-ink-700">A score appears when at least 40% of the index is evaluated. So far {data.overall.coverage}% is.</p>}
            {data.change && data.change.points > 0 && <p className="mt-1.5 text-sm text-ink-700">Up {points(data.change.points)} since the last comparison.</p>}
            <p className="mt-1.5 text-sm text-ink-700">{summaryLines(data)[0]}</p>
            <Link to="/readiness" className="btn-primary mt-4">See what to improve<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
          </div>
          {data.next_steps.length > 0 && (
            <div className="sm:col-span-2 lg:col-span-1 lg:border-l lg:border-ink-200 lg:pl-6">
              <h3 className="text-sm font-semibold text-ink-950">Work on next</h3>
              <ul className="mt-1.5 space-y-1.5 text-sm">
                {data.next_steps.map(s => <li key={s.skill}><Link to={s.path} className="inline-block py-0.5 text-blue-700 hover:text-blue-800 hover:underline">{s.label}: {s.title.charAt(0).toLowerCase() + s.title.slice(1)}</Link></li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
