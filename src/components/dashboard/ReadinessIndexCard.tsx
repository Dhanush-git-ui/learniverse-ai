import { ArrowRight, Gauge } from 'lucide-react';
import { Link } from 'react-router-dom';
import { READINESS_TONE } from '@/components/dashboard/dashboardHelpers';
import type { ReadinessIndex } from '@/types/studentDashboard';

interface ReadinessIndexCardProps {
  data: ReadinessIndex | null;
  state: 'loading' | 'ready' | 'error';
  retry: () => void;
}

const bandClass = {
  emerald: 'border-tick-200 bg-tick-50 text-tick-800',
  blue: 'border-blue-200 bg-blue-50 text-blue-800',
  amber: 'border-mark-200 bg-mark-50 text-mark-800',
  neutral: 'border-ink-200 bg-paper-deep text-ink-700',
};

export function ReadinessIndexCard({ data, state, retry }: ReadinessIndexCardProps) {
  return (
    <section
      aria-labelledby="readiness-index-heading"
      className="rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 mt-0.5">
          <Gauge className="w-4 h-4" aria-hidden="true" />
        </div>
        <div>
          <h2 id="readiness-index-heading" className="font-heading text-base font-semibold text-ink-950 leading-snug">
            Placement readiness index
          </h2>
          <p className="text-xs text-ink-600 mt-0.5">
            Your tests, coding, quizzes, interviews and regular practice in one score out of 100.
          </p>
        </div>
      </div>

      {data ? (
        <div className="mt-5 grid gap-6 lg:grid-cols-[200px_1fr_260px]">
          <div>
            <p className="font-display text-6xl font-semibold text-ink-950 leading-none">
              {data.index}
              <span className="font-sans text-lg font-medium text-ink-500"> / 100</span>
            </p>
            <p
              className={`mt-3 inline-block rounded-md border px-2.5 py-1 text-xs font-semibold ${bandClass[READINESS_TONE[data.band]]}`}
            >
              {data.band_label}
            </p>
            <p className="mt-3 text-xs text-ink-600 leading-relaxed">
              {data.tests_pending
                ? 'This will change once your test marks are released.'
                : '75 and above is placement ready.'}
            </p>
          </div>

          <ul className="space-y-3.5" aria-label="What makes up your index">
            {data.components.map(part => (
              <li key={part.key}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold text-ink-900">{part.label}</span>
                  <span className="shrink-0 text-xs font-semibold text-ink-700 tabular">
                    {part.points === null ? 'Not counted' : `${part.points} of ${part.max_points} points`}
                  </span>
                </div>
                {part.points !== null && (
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-ink-100" aria-hidden="true">
                    <div className="h-full rounded-full bg-blue-700" style={{ width: `${part.score ?? 0}%` }} />
                  </div>
                )}
                <p className="mt-1 text-xs text-ink-600 tabular">{part.detail}</p>
              </li>
            ))}
          </ul>

          {data.next_steps.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-ink-950">What would raise it most</h3>
              <ul className="mt-2.5 space-y-2">
                {data.next_steps.map(step => (
                  <li key={step.key}>
                    <Link
                      to={step.path}
                      className="group flex items-center justify-between gap-3 rounded-lg border border-ink-200 bg-paper-deep px-3 py-2.5 hover:border-blue-400 hover:bg-blue-50/60 transition-colors"
                    >
                      <span>
                        <span className="block text-sm font-semibold text-ink-900 group-hover:text-blue-800">
                          {step.title}
                        </span>
                        <span className="block text-xs text-ink-600 tabular">Up to {step.up_to_points} more points</span>
                      </span>
                      <ArrowRight className="w-4 h-4 shrink-0 text-blue-700" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : state === 'error' ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-ink-700">
          <p>Couldn’t load your readiness index.</p>
          <button type="button" onClick={retry} className="ink-link font-semibold">
            Try again
          </button>
        </div>
      ) : (
        <p role="status" className="mt-4 text-sm text-ink-600">
          Working out your index…
        </p>
      )}
    </section>
  );
}
