/** How the index, one skill or one company moved over time, month by month, and the released test marks. */
import { useState } from 'react';
import type { HistoryPoint, ReadinessHistory, ReadinessView } from '@/types/readiness';
import { TrendChart } from './charts';
import { card, field, points } from './parts';

/** The last overall score of each month with the change from the month before, newest first. */
export function monthly(history: HistoryPoint[]): { month: string; score: number; change: number | null }[] {
  const last = new Map<string, number>();
  for (const p of history) if (p.overall !== null) last.set(p.day.slice(0, 7), p.overall);
  const months = [...last].map(([month, score], i, all) => ({ month, score, change: i ? score - all[i - 1][1] : null }));
  return months.reverse();
}

export function Progress({ view, history }: { view: ReadinessView; history: ReadinessHistory }) {
  const [series, setSeries] = useState('overall');
  const [kind, key] = series.split(':');
  const label = kind === 'skill' ? view.skills.find(s => s.key === key)?.label ?? key
    : kind === 'company' ? `${view.companies.find(c => c.slug === key)?.name ?? key} readiness` : 'Overall readiness';
  const data = history.points.map(p => ({
    day: p.day, value: kind === 'skill' ? p.skills[key] ?? null : kind === 'company' ? p.companies[key] ?? null : p.overall,
  }));
  const target = view.companies.find(c => c.slug === view.target);
  const benchmark = kind === 'skill' ? target?.criteria.find(c => c.skill === key)?.required : undefined;
  const months = monthly(history.points);
  return (
    <div className="space-y-6">
      <section aria-labelledby="progress-chart" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="progress-chart" className="font-heading text-lg font-semibold text-ink-950">{label}</h2>
          <label className="w-full sm:w-64">
            <span className="sr-only">Show progress of</span>
            <select value={series} onChange={e => setSeries(e.target.value)} className={field}>
              <option value="overall">Overall readiness</option>
              <optgroup label="Skills">{view.skills.map(s => <option key={s.key} value={`skill:${s.key}`}>{s.label}</option>)}</optgroup>
              <optgroup label="Companies">{view.companies.map(c => <option key={c.slug} value={`company:${c.slug}`}>{c.name}</option>)}</optgroup>
            </select>
          </label>
        </div>
        <p className="mb-3 mt-1 text-sm text-ink-600">
          {kind === 'company' ? 'Days when a required skill was not evaluated are left out.'
            : benchmark !== undefined ? `Compared with the ${target!.name} benchmark.` : 'One score per day, kept from the first day this page was used.'}
        </p>
        <TrendChart key={series} data={data} label={label} benchmark={benchmark} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="progress-months" className={card}>
          <h2 id="progress-months" className="font-heading text-lg font-semibold text-ink-950">Month by month</h2>
          {months.length ? (
            <ul className="mt-2 divide-y divide-ink-100">
              {months.map(m => (
                <li key={m.month} className="flex items-baseline justify-between gap-4 py-3 text-sm">
                  <span className="text-ink-800">{new Date(`${m.month}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</span>
                  <span className="tabular text-ink-600">
                    {m.change === null ? 'First month' : m.change === 0 ? 'No change' : `${m.change > 0 ? 'Up' : 'Down'} ${points(Math.abs(m.change))}`}
                    <strong className="ml-4 inline-block w-8 text-right font-semibold text-ink-950">{m.score}</strong>
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-ink-600">Starts with the first overall score.</p>}
        </section>
        <section aria-labelledby="progress-tests" className={card}>
          <h2 id="progress-tests" className="mb-2 font-heading text-lg font-semibold text-ink-950">Test marks</h2>
          <TrendChart label="Test marks (%)" data={history.tests.map(t => ({ day: t.ended_at, value: Math.round(t.percentage), note: t.title }))} />
          {history.unreleased_tests > 0 && (
            <p className="mt-3 text-sm text-ink-600">
              {history.unreleased_tests} finished {history.unreleased_tests === 1 ? 'test is' : 'tests are'} not counted until the placement team releases the marks.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
