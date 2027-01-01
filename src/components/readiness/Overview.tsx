/** What the whole index says about one student. Used by the student and, read only, by placement staff. */
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ReadinessView, SkillScore } from '@/types/readiness';
import { SkillRadar } from './charts';
import { CheckedByTag, ScoreBar, ScoreRing, StatusBadge, StepList, card, formatDay, points } from './parts';

/** The plain sentences of the summary, from real numbers only. */
export function summaryLines(view: ReadinessView, who = 'You'): string[] {
  const are = who === 'You' ? 'You are' : `${who} is`;
  const lines: string[] = [];
  const complete = view.companies.filter(c => c.complete);
  const met = view.companies.filter(c => c.meets_all).length;
  lines.push(complete.length === 0
    ? 'No company can be judged fully yet, because some skills they need are not evaluated.'
    : `${are} meeting the benchmarks of ${met} of ${view.companies.length} companies.${
      complete.length < view.companies.length ? ` ${view.companies.length - complete.length} cannot be judged fully yet.` : ''}`);
  const target = view.companies.find(c => c.slug === view.target);
  if (target) {
    const scored = target.criteria.filter(c => c.gap !== null).sort((a, b) => a.gap! - b.gap!);
    const worst = scored[0];
    const best = scored[scored.length - 1];
    if (worst && worst.gap! < 0) lines.push(`${worst.label} is ${points(-worst.gap!)} below the ${target.name} benchmark.`);
    if (best && best.gap! > 0) lines.push(`${best.label} is ${points(best.gap!)} above the ${target.name} benchmark.`);
  }
  if (view.change && view.change.points !== 0) {
    lines.push(`The index ${view.change.points > 0 ? 'improved' : 'dropped'} by ${points(Math.abs(view.change.points))} since ${formatDay(view.change.since)}.${
      view.change.settings_changed ? ' The weights or benchmarks also changed in that time.' : ''}`);
  }
  return lines;
}

function SkillRow({ skill }: { skill: SkillScore }) {
  return (
    <li className="py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold text-ink-950">{skill.label}</span>
        <span className={`text-sm tabular ${skill.score === null ? 'text-ink-600' : 'font-semibold text-ink-950'}`}>
          {skill.score ?? (skill.pending ? 'Waiting for review' : 'Not evaluated')}
        </span>
      </div>
      <div className="mt-2"><ScoreBar score={skill.score} label={skill.label} /></div>
      {skill.sources.length > 0 && (
        <ul className="mt-2 space-y-1">
          {skill.sources.map(s => (
            <li key={s.kind} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-600">
              <span>{s.label}: {s.detail}</span><CheckedByTag by={s.checked_by} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function Overview({ view, who, onRefresh, refreshing }: {
  view: ReadinessView; who?: string; onRefresh?: () => void; refreshing?: boolean;
}) {
  const { overall } = view;
  const target = view.companies.find(c => c.slug === view.target);
  const mine = !who;
  return (
    <div className="space-y-6">
      <section aria-labelledby="readiness-now" className={`${card} grid gap-6 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-9`}>
        <div className="flex justify-center"><ScoreRing score={overall.score} label="Overall placement readiness" /></div>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="readiness-now" className="font-heading text-xl font-semibold text-ink-950">
              {overall.score === null ? 'Not enough data for a score yet' : `${mine ? 'Your' : 'Current'} placement readiness is ${overall.score}/100`}
            </h2>
            {overall.classification && <StatusBadge status={overall.classification} />}
          </div>
          {overall.score === null && (
            <p className="mt-2 max-w-xl text-sm text-ink-700">A score appears when at least 40% of the index is evaluated. So far {overall.coverage}% is.</p>
          )}
          <ul className="mt-3 max-w-xl space-y-1.5 text-sm leading-relaxed text-ink-700">
            {summaryLines(view, who).map(line => <li key={line}>{line}</li>)}
          </ul>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-600">
            <span className="tabular">{overall.coverage}% of the index evaluated</span>
            {onRefresh && (
              <button type="button" onClick={onRefresh} disabled={refreshing}
                      className="inline-flex min-h-[32px] items-center gap-1.5 font-semibold text-blue-700 hover:text-blue-800 disabled:opacity-60">
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                {refreshing ? 'Updating…' : 'Update now'}
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="readiness-steps" className={card}>
          <h2 id="readiness-steps" className="font-heading text-lg font-semibold text-ink-950">
            {view.next_steps.length === 1 ? 'The skill to work on next' : `${view.next_steps.length || 'No'} skills to prioritise`}
          </h2>
          <p className="mt-1 text-sm text-ink-600">
            {target ? <>For {target.name}, {mine ? 'your target company' : 'the target company'}.</>
              : mine ? <>By weight in the index. <Link to="/readiness/companies" className="ink-link">Pick a target company</Link> to see its gaps here.</>
                : 'By weight in the index. No target company is chosen.'}
          </p>
          {view.next_steps.length ? <StepList steps={view.next_steps} links={mine} />
            : <p className="mt-4 text-sm text-ink-700">Every benchmark of {target?.name ?? 'this company'} is met.</p>}
        </section>
        <section aria-labelledby="readiness-radar" className={card}>
          <h2 id="readiness-radar" className="mb-2 font-heading text-lg font-semibold text-ink-950">
            {target ? `Skills against ${target.name}` : 'Strengths and weaknesses'}
          </h2>
          <SkillRadar items={target ? target.criteria : overall.parameters} company={target?.name} who={who && 'Student'} />
        </section>
      </div>

      <section aria-labelledby="readiness-parameters" className={card}>
        <h2 id="readiness-parameters" className="font-heading text-lg font-semibold text-ink-950">What the index is made of</h2>
        <p className="mt-1 max-w-2xl text-sm text-ink-600">
          Ten weighted areas. An area that is not evaluated is left out of the score instead of counting as zero.
        </p>
        <ul className="mt-3 grid gap-x-10 md:grid-cols-2">
          {overall.parameters.map(p => (
            <li key={p.key} className="border-b border-ink-100 py-3.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-semibold text-ink-950">{p.label} <span className="font-normal text-ink-600 tabular">{p.weight}%</span></span>
                <span className={p.score === null ? 'text-ink-600' : 'font-semibold text-ink-950 tabular'}>{p.score ?? 'Not evaluated'}</span>
              </div>
              <div className="mt-2"><ScoreBar score={p.score} label={p.label} /></div>
            </li>
          ))}
        </ul>
        <details className="mt-4">
          <summary className="w-fit cursor-pointer text-sm font-semibold text-blue-700 hover:text-blue-800">Where each skill score comes from</summary>
          <ul className="mt-2 grid gap-x-10 md:grid-cols-2">{view.skills.map(s => <SkillRow key={s.key} skill={s} />)}</ul>
        </details>
      </section>
    </div>
  );
}
