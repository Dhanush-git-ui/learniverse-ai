/** Building blocks shared by the student and staff readiness pages. */
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, CircleDot } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CheckedBy, CompanyReadiness, Criterion, Level, NextStep } from '@/types/readiness';

export const card = 'rounded-xl border border-ink-200 bg-white p-5 sm:p-6';
export const field = 'min-h-[44px] w-full rounded-md border border-ink-300 bg-white px-3 text-base text-ink-950 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 md:text-sm';

export const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;
export const formatDay = (day: string) =>
  new Date(day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const LEVELS = {
  above: { label: 'Meets benchmark', Icon: CheckCircle2, badge: 'border-tick-200 bg-tick-50 text-tick-800', bar: 'bg-tick-600' },
  close: { label: 'Close', Icon: CircleDot, badge: 'border-mark-200 bg-mark-50 text-mark-800', bar: 'bg-mark-400' },
  below: { label: 'Below benchmark', Icon: AlertTriangle, badge: 'border-redpen-200 bg-redpen-50 text-redpen-800', bar: 'bg-redpen-600' },
  not_evaluated: { label: 'Not evaluated', Icon: CircleDashed, badge: 'border-dashed border-ink-300 bg-white text-ink-600', bar: 'bg-ink-300' },
} as const;

const badgeClass = 'inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold';

export function LevelBadge({ level }: { level: Level }) {
  const { label, Icon, badge } = LEVELS[level];
  return <span className={`${badgeClass} ${badge}`}><Icon className="h-3 w-3" aria-hidden="true" />{label}</span>;
}

const STATUS_LEVEL: Record<string, Level> = {
  Strong: 'above', Good: 'above', Excellent: 'above', Developing: 'close', 'Needs preparation': 'below', 'Below average': 'below',
  Critical: 'below', 'Insufficient data': 'not_evaluated',
};

/** A company status or an overall class, in its colour and always with an icon. */
export function StatusBadge({ status }: { status: string }) {
  const { Icon, badge } = LEVELS[STATUS_LEVEL[status] ?? 'not_evaluated'];
  return <span className={`${badgeClass} ${badge}`}><Icon className="h-3 w-3" aria-hidden="true" />{status}</span>;
}

/** False on the first paint, then true, so a bar or ring can grow to its value once. */
function useGrown() {
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return grown;
}

export function ScoreRing({ score, size = 168, label }: { score: number | null; size?: number; label: string }) {
  const grown = useGrown();
  const radius = size / 2 - 8;
  const around = 2 * Math.PI * radius;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img"
         aria-label={`${label}: ${score === null ? 'not enough data yet' : `${score} out of 100`}`}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={10} className="stroke-blue-100" />
        {score !== null && score > 0 && (
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={10} strokeLinecap="round"
                  strokeDasharray={around} strokeDashoffset={around * (1 - (grown ? score : 0) / 100)}
                  className="stroke-blue-700 transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none" />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
        <span className={`font-display font-semibold leading-none tracking-[-0.02em] text-ink-950 tabular ${size > 120 ? 'text-5xl' : 'text-2xl'}`}>
          {score ?? '–'}
        </span>
        {size > 120 && <span className="mt-1 text-sm text-ink-600">out of 100</span>}
      </div>
    </div>
  );
}

/** A score bar from 0 to 100, with a tick where the benchmark is. */
export function ScoreBar({ score, required, level, label }: { score: number | null; required?: number; level?: Level; label: string }) {
  const grown = useGrown();
  return (
    <div className="relative h-2.5 w-full rounded-full bg-ink-100" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
         aria-valuenow={score ?? 0} aria-valuetext={score === null ? 'Not evaluated' : `${score} out of 100${required ? `, benchmark ${required}` : ''}`}>
      <div className={`h-2.5 rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none ${level ? LEVELS[level].bar : 'bg-blue-700'}`}
           style={{ width: `${grown ? score ?? 0 : 0}%` }} />
      {required !== undefined && (
        <span className="absolute -top-1 h-[18px] w-0.5 bg-ink-950 ring-2 ring-white" style={{ left: `calc(${required}% - 1px)` }} aria-hidden="true" />
      )}
    </div>
  );
}

const gapText = ({ gap }: Criterion) =>
  gap === null ? 'Not evaluated' : gap === 0 ? 'Exactly at the benchmark' : gap > 0 ? `${points(gap)} above` : `${points(-gap)} below`;

/** Every skill a company needs: the student's score, the benchmark and the gap. */
export function GapList({ criteria }: { criteria: Criterion[] }) {
  return (
    <ul className="divide-y divide-ink-100">
      {criteria.map(c => (
        <li key={c.skill} className="grid gap-x-6 gap-y-2 py-3.5 sm:grid-cols-[minmax(0,11rem)_1fr_minmax(0,12rem)] sm:items-center">
          <div>
            <p className="text-sm font-semibold text-ink-950">{c.label}</p>
            <p className="text-xs text-ink-600 tabular">{c.weight}% of this company&rsquo;s score</p>
          </div>
          <div>
            <ScoreBar score={c.score} required={c.required} level={c.level} label={c.label} />
            <p className="mt-2 text-xs text-ink-700 tabular">
              You {c.score ?? '–'} <span className="text-ink-400">·</span> Benchmark {c.required}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
            <LevelBadge level={c.level} />
            {c.gap !== null && <span className="text-xs text-ink-700 tabular">{gapText(c)}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Says plainly that a benchmark is not a company's own cutoff, unless staff confirmed it. */
export function BenchmarkNote({ company }: { company: Pick<CompanyReadiness, 'verified' | 'source'> }) {
  return (
    <p className="text-xs leading-relaxed text-ink-600">
      <strong className="font-semibold text-ink-800">{company.verified ? 'Checked by placement staff.' : 'Estimated benchmarks.'}</strong> {company.source}
    </p>
  );
}

const CHECKED: Record<CheckedBy, string> = {
  server: 'Marked by Learniverse', practice: 'Self-practice', ai: 'AI-generated', staff: 'Marked by staff',
};

export function CheckedByTag({ by }: { by: CheckedBy }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-semibold ${
      by === 'staff' ? 'border-tick-200 bg-tick-50 text-tick-800' : by === 'ai' ? 'border-mark-200 bg-mark-50 text-mark-800' : 'border-ink-200 bg-paper-deep text-ink-700'}`}>
      {CHECKED[by]}
    </span>
  );
}

export function StepList({ steps, links = true }: { steps: NextStep[]; links?: boolean }) {
  return (
    <ol className="divide-y divide-ink-100">
      {steps.map((step, i) => (
        <li key={step.skill} className="flex gap-3.5 py-3.5">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-800 tabular">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink-950">{step.label}: {step.title.charAt(0).toLowerCase() + step.title.slice(1)}</p>
            <p className="mt-0.5 text-sm text-ink-600">{step.why}.</p>
            {step.weak_topics.length > 0 && <p className="mt-0.5 text-sm text-ink-600">Weakest topics: {step.weak_topics.join(', ')}</p>}
            {links && (
              <Link to={step.path} className="mt-1 inline-flex min-h-[32px] items-center gap-1 text-sm font-semibold text-blue-700 hover:text-blue-800 hover:underline">
                Start <span className="sr-only">{step.label}</span><ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
