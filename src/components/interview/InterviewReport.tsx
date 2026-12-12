/** The scored feedback report after an interview, with the full transcript. */
import { useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TYPE_LABEL, type InterviewSession } from '@/types/interview';

const VERDICT_STYLE: Record<string, string> = {
  'Strong hire': 'bg-emerald-100 text-emerald-800',
  Hire: 'bg-emerald-50 text-emerald-700',
  Borderline: 'bg-amber-50 text-amber-800',
  'Not yet': 'bg-rose-50 text-rose-700',
};

interface Props {
  session: InterviewSession;
  onAgain?: () => void;
  staffView?: boolean;
}

export function InterviewReport({ session, onAgain, staffView = false }: Props) {
  const report = session.report;
  const [showTranscript, setShowTranscript] = useState(false);
  if (!report) return null;

  return (
    <div className="mx-auto max-w-4xl px-5 py-10 space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm text-slate-500">
            {staffView && session.candidate_name ? `${session.candidate_name} · ${session.roll_number || ''} · ` : ''}
            {TYPE_LABEL[session.type]} interview{session.company ? ` · ${session.company}` : ''} · {session.difficulty}
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">Interview report</h1>
          <p className="mt-3 max-w-2xl text-slate-700">{report.summary}</p>
        </div>
        <div className="text-right">
          <p className="text-5xl font-bold text-slate-900">{report.overall_score}<span className="text-xl text-slate-400">/100</span></p>
          <span className={`mt-2 inline-block rounded-full px-3 py-1 text-sm font-semibold ${VERDICT_STYLE[report.verdict] || ''}`}>{report.verdict}</span>
        </div>
      </header>

      {report.dimensions.length > 0 && (
        <section aria-labelledby="skills" className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 id="skills" className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-4">Skills</h2>
          <ul className="space-y-4">
            {report.dimensions.map(d => (
              <li key={d.name}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium text-slate-900">{d.name}</span>
                  <span className="text-slate-700">{d.score}/10</span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-slate-100" aria-hidden="true">
                  <div className="h-2 rounded-full bg-slate-900" style={{ width: `${d.score * 10}%` }} />
                </div>
                {d.comment && <p className="mt-1 text-sm text-slate-600">{d.comment}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <section aria-labelledby="went-well" className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 id="went-well" className="text-sm font-semibold text-slate-900">What went well</h2>
          <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-slate-700">{report.strengths.map(s => <li key={s}>{s}</li>)}</ul>
        </section>
        <section aria-labelledby="improve" className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 id="improve" className="text-sm font-semibold text-slate-900">What to improve</h2>
          <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-slate-700">{report.improvements.map(s => <li key={s}>{s}</li>)}</ul>
        </section>
      </div>

      {report.questions.length > 0 && (
        <section aria-labelledby="per-question" className="space-y-3">
          <h2 id="per-question" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Question by question</h2>
          {report.questions.map((q, i) => (
            <details key={i} className="group rounded-2xl border border-slate-200 bg-white p-4">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4">
                <span className="font-medium text-slate-900">{i + 1}. {q.question}</span>
                <span className="flex items-center gap-2 shrink-0 text-sm font-semibold text-slate-800">
                  {q.score}/10 <ChevronDown className="w-4 h-4 transition-transform group-open:rotate-180" />
                </span>
              </summary>
              <div className="mt-3 space-y-3 text-sm">
                {q.answer_summary && <p className="text-slate-600"><span className="font-semibold text-slate-800">Your answer: </span>{q.answer_summary}</p>}
                {q.feedback && <p className="text-slate-700"><span className="font-semibold text-slate-800">Feedback: </span>{q.feedback}</p>}
                {q.model_answer && (
                  <div className="rounded-xl bg-slate-50 p-3 text-slate-700 whitespace-pre-wrap">
                    <span className="block font-semibold text-slate-800 mb-1">A strong answer</span>{q.model_answer}
                  </div>
                )}
              </div>
            </details>
          ))}
        </section>
      )}

      {report.next_steps.length > 0 && (
        <section aria-labelledby="next" className="rounded-2xl border border-slate-900 bg-slate-900 p-5 text-white">
          <h2 id="next" className="text-sm font-semibold">Practise next</h2>
          <ol className="mt-2 list-decimal pl-5 space-y-1 text-sm text-slate-200">{report.next_steps.map(s => <li key={s}>{s}</li>)}</ol>
        </section>
      )}

      <section className="space-y-3">
        <button type="button" onClick={() => setShowTranscript(v => !v)} className="text-sm font-medium text-slate-700 underline">
          {showTranscript ? 'Hide transcript' : 'Show the full transcript'}
        </button>
        {showTranscript && (
          <ol className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-sm">
            {session.transcript.map((turn, i) => (
              <li key={i}>
                <span className="font-semibold text-slate-900">{turn.role === 'interviewer' ? 'Maya: ' : 'Candidate: '}</span>
                <span className="text-slate-700 whitespace-pre-wrap">{turn.role === 'interviewer' ? turn.say : turn.text}</span>
                {turn.role === 'candidate' && turn.code && (
                  <pre className="mt-2 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{turn.code}</pre>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      {onAgain && (
        <Button type="button" onClick={onAgain} className="bg-slate-900 hover:bg-slate-800 text-white">
          <RotateCcw className="w-4 h-4 mr-2" />Practise again
        </Button>
      )}
    </div>
  );
}
