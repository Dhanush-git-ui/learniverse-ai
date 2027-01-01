/** Radar and line charts for readiness. Every chart has a table with the same numbers beside or below it. */
import {
  CartesianGrid, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceLine, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts';
import type { Criterion, Parameter } from '@/types/readiness';
import { formatDay } from './parts';

// Checked with a colour-blindness validator as a pair on white.
const YOU = '#1D4ED8';
const BENCHMARK = '#B45309';
const GRID = '#E2E8F0';
const INK = '#445870';
const tooltipStyle = { border: `1px solid ${GRID}`, borderRadius: 6, fontSize: 13, color: '#0A1628' };
const animate = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const SHORT: Record<string, string> = {
  Programming: 'Coding', Communication: 'Comms',
  'Logical reasoning': 'Reasoning', 'Verbal ability': 'Verbal', 'Technical fundamentals': 'Technical', 'Interview performance': 'Interview',
  'Projects and development': 'Projects', 'DSA and problem solving': 'DSA', 'Technical knowledge': 'Technical',
  'Aptitude and logical reasoning': 'Aptitude', 'Development skills and projects': 'Projects', 'AI and emerging technologies': 'AI',
  'Communication skills': 'Comms', 'Interview readiness': 'Interview', 'Practical experience': 'Experience',
  'Learning consistency': 'Consistency', 'Resume and professional profile': 'Resume',
};

/** The student's evaluated skills, against a company's benchmarks when there is one. */
export function SkillRadar({ items, company, who = 'You' }: { items: (Criterion | Parameter)[]; company?: string; who?: string }) {
  const evaluated = items.filter(i => i.score !== null);
  const left = items.length - evaluated.length;
  if (evaluated.length < 3) {
    return (
      <p className="rounded-lg border border-dashed border-ink-200 px-4 py-10 text-center text-sm text-ink-600">
        The skill chart appears once three skills are evaluated. {evaluated.length} {evaluated.length === 1 ? 'is' : 'are'} so far.
      </p>
    );
  }
  const data = evaluated.map(i => ({ name: SHORT[i.label] ?? i.label, Score: i.score, Benchmark: 'required' in i ? i.required : undefined }));
  return (
    <figure>
      <div className="h-[290px]" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart data={data} outerRadius="70%">
            <PolarGrid stroke={GRID} />
            <PolarAngleAxis dataKey="name" tick={{ fill: INK, fontSize: 12 }} />
            <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
            {company && <Radar dataKey="Benchmark" stroke={BENCHMARK} strokeWidth={2} strokeDasharray="5 4" fill="none" isAnimationActive={animate()} />}
            <Radar dataKey="Score" name={who} stroke={YOU} strokeWidth={2} fill={YOU} fillOpacity={0.12} dot={{ r: 4, fill: YOU, fillOpacity: 1 }}
                   isAnimationActive={animate()} />
            <Tooltip contentStyle={tooltipStyle} />
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs text-ink-700">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5" style={{ background: YOU }} aria-hidden="true" />{who}</span>
        {company && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-5 border-t-2 border-dashed" style={{ borderColor: BENCHMARK }} aria-hidden="true" />{company} benchmark
          </span>
        )}
        {left > 0 && <span>{left} not evaluated {left === 1 ? 'skill is' : 'skills are'} left out</span>}
      </figcaption>
    </figure>
  );
}

export interface TrendPoint { day: string; value: number | null; note?: string }

export function TrendChart({ data, label, benchmark }: { data: TrendPoint[]; label: string; benchmark?: number }) {
  const shown = data.filter(d => d.value !== null);
  if (!shown.length) return <p className="rounded-lg border border-dashed border-ink-200 px-4 py-10 text-center text-sm text-ink-600">No scores for {label} yet.</p>;
  return (
    <figure>
      {shown.length === 1 ? (
        <p className="rounded-lg border border-dashed border-ink-200 px-4 py-10 text-center text-sm text-ink-600">
          {label} was {shown[0].value} on {formatDay(shown[0].day)}. The chart starts with the second score.
        </p>
      ) : (
        <div className="h-[260px]" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={shown.map(d => ({ ...d, at: new Date(d.day).getTime() }))} margin={{ top: 12, right: 16, bottom: 0, left: -18 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={36}
                     tickFormatter={day => new Date(day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} />
              <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fill: INK, fontSize: 12 }} tickLine={false} axisLine={false} />
              {benchmark !== undefined && (
                <ReferenceLine y={benchmark} stroke={BENCHMARK} strokeDasharray="5 4" strokeWidth={2}
                               label={{ value: `Benchmark ${benchmark}`, position: 'insideBottomRight', fill: INK, fontSize: 12 }} />
              )}
              <Tooltip contentStyle={tooltipStyle} labelFormatter={at => formatDay(new Date(Number(at)).toISOString())} />
              <Line dataKey="value" name={label} stroke={YOU} strokeWidth={2} isAnimationActive={animate()}
                    dot={shown.length > 30 ? false : { r: 4, fill: YOU, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <details className="mt-3 text-sm">
        <summary className="w-fit cursor-pointer font-medium text-blue-700 hover:text-blue-800">See as a table</summary>
        <table className="mt-2 w-full max-w-xl text-left text-sm">
          <thead><tr className="border-b border-ink-200 text-ink-600"><th className="py-1.5 pr-4 font-semibold">Date</th><th className="py-1.5 pr-4 font-semibold">{label}</th></tr></thead>
          <tbody>
            {[...shown].reverse().map((d, i) => (
              <tr key={i} className="border-b border-ink-100">
                <td className="py-1.5 pr-4">{formatDay(d.day)}{d.note && <span className="block text-xs text-ink-600">{d.note}</span>}</td>
                <td className="py-1.5 pr-4">{d.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
