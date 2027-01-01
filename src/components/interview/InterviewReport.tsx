/** The scored feedback report after an interview, with the full transcript. */
import { useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RetryQuestion } from '@/components/interview/RetryQuestion';
import { TYPE_LABEL, type InterviewSession } from '@/types/interview';

const VERDICT_STYLE: Record<string, string> = {
  'Strong hire': 'bg-tick-50 text-tick-800 border border-tick-200',
  Hire: 'bg-blue-50 text-blue-800 border border-blue-200',
  Borderline: 'bg-mark-50 text-ink-900 border border-mark-300',
  'Not yet': 'bg-redpen-50 text-redpen-800 border border-redpen-200',
};

interface Props {
  session: InterviewSession;
  onAgain?: () => void;
  staffView?: boolean;
  /** Given for practice interviews: marks a second answer to one question. */
  onRetry?: (question: number, text: string) => Promise<void>;
}

export function InterviewReport({ session, onAgain, staffView = false, onRetry }: Props) {
  const report = session.report;
  const [showTranscript, setShowTranscript] = useState(false);
  if (!report) return null;

  return (
    <div className="mx-auto max-w-4xl px-5 py-10 space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-6 border-b-2 border-blue-700 pb-6">
        <div>
          <p className="font-mono text-xs font-medium text-blue-700">
            {staffView && session.candidate_name ? `${session.candidate_name} · ${session.roll_number || ''} · ` : ''}
            {TYPE_LABEL[session.type]} interview{session.company ? ` · ${session.company}` : ''} · {session.difficulty}
          </p>
          <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight text-ink-950">Interview report</h1>
          <p className="mt-3 max-w-2xl text-ink-700 leading-relaxed">{report.summary}</p>
        </div>
        <div className="text-right">
          <p className="font-display text-5xl font-semibold text-ink-950 tabular">{report.overall_score}<span className="text-xl text-ink-500">/100</span></p>
          <span className={`mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold ${VERDICT_STYLE[report.verdict] || 'bg-paper-card text-ink-800 border border-ink-200'}`}>{report.verdict}</span>
        </div>
      </header>

      {report.dimensions.length > 0 && (
        <section aria-labelledby="skills" className="rounded-lg border border-ink-200 bg-white p-6">
          <h2 id="skills" className="font-heading text-base font-semibold text-ink-950 mb-4">Skills</h2>
          <ul className="space-y-4">
            {report.dimensions.map(d => (
              <li key={d.name}>
                <div className="flex justify-between text-sm">
                  <span className="font-medium text-ink-950">{d.name}</span>
                  <span className="font-mono font-semibold text-blue-700 tabular">{d.score}/10</span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-ink-200 overflow-hidden" aria-hidden="true">
                  <div className="h-2 rounded-full bg-blue-700" style={{ width: `${d.score * 10}%` }} />
                </div>
                {d.comment && <p className="mt-1.5 text-sm text-ink-600">{d.comment}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {report.progress && report.progress.length > 0 && (
        <section aria-labelledby="progress" className="rounded-lg border border-ink-200 bg-white p-6">
          <h2 id="progress" className="font-heading text-base font-semibold text-ink-950">Since your earlier practice</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 text-sm">
            {report.progress.map(p => (
              <li key={p.name} className="flex justify-between gap-3 rounded-md bg-paper-card px-3 py-2">
                <span className="text-ink-900">{p.name}</span>
                <span className="font-mono tabular text-ink-700">
                  {p.before} to <span className={`font-semibold ${p.now > p.before ? 'text-tick-700' : 'text-ink-950'}`}>{p.now}/10</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {report.speaking && (
        <section aria-labelledby="speaking" className="rounded-lg border border-ink-200 bg-white p-6">
          <h2 id="speaking" className="font-heading text-base font-semibold text-ink-950">How you spoke</h2>
          <p className="mt-1 text-sm text-ink-600">From your spoken answers. This does not affect your score, and speech recognition can miss sounds like "um".</p>
          <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3 text-sm">
            <div><dt className="text-ink-600">Pace</dt><dd className="font-semibold text-ink-950 tabular">{report.speaking.words_per_minute} words a minute</dd></div>
            <div>
              <dt className="text-ink-600">Filler words</dt>
              <dd className="font-semibold text-ink-950">{report.speaking.fillers.map(f => `${f.word} (${f.count})`).join(', ') || 'None heard'}</dd>
            </div>
            <div><dt className="text-ink-600">Very short or long answers</dt><dd className="font-semibold text-ink-950 tabular">{report.speaking.short_answers + report.speaking.long_answers} of {report.speaking.answers}</dd></div>
          </dl>
          <ul className="mt-3 list-disc pl-5 space-y-1 text-sm text-ink-700">{report.speaking.tips.map(t => <li key={t}>{t}</li>)}</ul>
        </section>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <section aria-labelledby="went-well" className="rounded-lg border border-ink-200 bg-white p-5">
          <h2 id="went-well" className="font-heading text-sm font-semibold text-tick-700">What went well</h2>
          <ul className="mt-2.5 list-disc pl-5 space-y-1 text-sm text-ink-700">{report.strengths.map(s => <li key={s}>{s}</li>)}</ul>
        </section>
        <section aria-labelledby="improve" className="rounded-lg border border-ink-200 bg-white p-5">
          <h2 id="improve" className="font-heading text-sm font-semibold text-blue-700">What to improve</h2>
          <ul className="mt-2.5 list-disc pl-5 space-y-1 text-sm text-ink-700">{report.improvements.map(s => <li key={s}>{s}</li>)}</ul>
        </section>
      </div>

      {report.questions.length > 0 && (
        <section aria-labelledby="per-question" className="space-y-3">
          <h2 id="per-question" className="font-heading text-base font-semibold text-ink-950">Question by question</h2>
          {report.questions.some(q => q.marks?.length) && (
            <p className="text-sm text-ink-600">
              Every answer is marked out of 10 with the same guide, and the overall score is the average.
              {report.scoring_note ? ` ${report.scoring_note}` : ''}
            </p>
          )}
          {report.questions.map((q, i) => (
            <details key={i} className="group rounded-lg border border-ink-200 bg-white p-4">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4">
                <span className="font-medium text-ink-950">{i + 1}. {q.question}</span>
                <span className="flex items-center gap-2 shrink-0 font-mono text-sm font-semibold text-blue-700 tabular">
                  {q.score}/10 <ChevronDown className="w-4 h-4 text-ink-500 transition-transform group-open:rotate-180" />
                </span>
              </summary>
              <div className="mt-3 space-y-3 text-sm border-t border-ink-200 pt-3">
                {q.marks && q.marks.length > 0 && (
                  <ul className="flex flex-wrap gap-2" aria-label="Marks">
                    {q.marks.map(m => (
                      <li key={m.name} className="rounded-full border border-ink-200 bg-paper-card px-2.5 py-0.5 text-xs text-ink-800">
                        {m.name} <span className="font-mono font-semibold text-blue-700 tabular">{m.score}/{m.out_of}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {q.quote && <blockquote className="border-l-2 border-blue-300 pl-3 text-ink-700">{staffView ? 'They' : 'You'} said: “{q.quote}”</blockquote>}
                {q.answer_summary && <p className="text-ink-700"><span className="font-semibold text-ink-950">Your answer: </span>{q.answer_summary}</p>}
                {q.feedback && <p className="text-ink-700"><span className="font-semibold text-ink-950">Feedback: </span>{q.feedback}</p>}
                {q.model_answer && (
                  <div className="rounded-md border border-ink-200 bg-paper-card p-3.5 text-ink-800 whitespace-pre-wrap">
                    <span className="block font-semibold text-ink-950 mb-1">A strong answer</span>{q.model_answer}
                  </div>
                )}
                {onRetry && q.category !== 'coding' && <RetryQuestion question={q} onRetry={text => onRetry(i, text)} />}
              </div>
            </details>
          ))}
        </section>
      )}

      {report.next_steps.length > 0 && (
        <section aria-labelledby="next" className="rounded-lg border border-blue-900 bg-[#0B1736] p-6 text-white">
          <h2 id="next" className="font-heading text-base font-semibold text-white">Practise next</h2>
          <ol className="mt-2.5 list-decimal pl-5 space-y-1.5 text-sm text-blue-100">{report.next_steps.map(s => <li key={s}>{s}</li>)}</ol>
        </section>
      )}

      <section className="space-y-3">
        <button type="button" onClick={() => setShowTranscript(v => !v)} className="text-sm font-medium text-blue-700 underline">
          {showTranscript ? 'Hide transcript' : 'Show the full transcript'}
        </button>
        {showTranscript && (
          <ol className="rounded-lg border border-ink-200 bg-white p-5 space-y-3 text-sm">
            {session.transcript.map((turn, i) => (
              <li key={i}>
                <span className="font-semibold text-ink-950">{turn.role === 'interviewer' ? 'Maya: ' : 'Candidate: '}</span>
                <span className="text-ink-700 whitespace-pre-wrap">{turn.role === 'interviewer' ? turn.say : turn.text}</span>
                {turn.role === 'candidate' && turn.code && (
                  <pre className="mt-2 overflow-auto rounded-md border border-blue-900 bg-[#0B1736] p-3 text-xs text-blue-50">{turn.code}</pre>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      {onAgain && (
        <Button type="button" onClick={onAgain}>
          <RotateCcw className="w-4 h-4 mr-2" />Practise again
        </Button>
      )}
    </div>
  );
}
