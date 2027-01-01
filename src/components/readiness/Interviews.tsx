/** Interview criteria with the AI's marks and a person's marks in separate columns. */
import { Link } from 'react-router-dom';
import type { InterviewSummary } from '@/types/readiness';
import { CheckedByTag, card, formatDay } from './parts';

const mark = (score: number | null, none: string) =>
  score === null ? <span className="text-ink-600">{none}</span> : <span className="font-semibold text-ink-950 tabular">{score}</span>;

export function Interviews({ data, links = true }: { data: InterviewSummary; links?: boolean }) {
  return (
    <section aria-labelledby="readiness-interviews" className={card}>
      <h2 id="readiness-interviews" className="font-heading text-lg font-semibold text-ink-950">Interview readiness</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-600">
        AI marks come from a transcript and are practice feedback. Staff marks come from a person who held the interview, and count for more. Both are out of 100.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[320px] text-left text-sm">
          <thead>
            <tr className="border-b border-ink-200 align-bottom text-ink-700">
              <th className="py-2 pr-4 font-semibold">Criterion</th>
              <th className="py-2 pr-4 font-semibold"><CheckedByTag by="ai" /><span className="mt-1 block text-xs font-normal text-ink-600">{data.ai_count} counted</span></th>
              <th className="py-2 font-semibold"><CheckedByTag by="staff" /><span className="mt-1 block text-xs font-normal text-ink-600">{data.staff_count} held</span></th>
            </tr>
          </thead>
          <tbody>
            {data.criteria.map(c => (
              <tr key={c.key} className="border-b border-ink-100">
                <td className="py-2.5 pr-4 text-ink-900">{c.label}</td>
                <td className="py-2.5 pr-4">{mark(c.ai, c.key === 'confidence' ? 'Staff only' : 'Not evaluated')}</td>
                <td className="py-2.5">{mark(c.staff, 'Not evaluated')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.staff_notes.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold text-ink-950">Notes from staff</h3>
          <ul className="mt-1 space-y-2">
            {data.staff_notes.map(n => <li key={n.created_at} className="whitespace-pre-line text-sm text-ink-700">{n.notes} <span className="text-xs text-ink-600">({formatDay(n.created_at)})</span></li>)}
          </ul>
        </div>
      )}
      {links && <Link to="/interview" className="btn-primary mt-5">Practise an interview</Link>}
    </section>
  );
}
