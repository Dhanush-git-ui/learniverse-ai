/** Choose the kind of interview (or join a scheduled round), add a resume, and start. */
import { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, Mic, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { interviewApi, type StartOptions } from '@/utils/interviewApi';
import {
  COMPANIES, INTERVIEW_TYPES, TYPE_LABEL,
  type Difficulty, type InterviewRound, type InterviewType, type SessionSummary,
} from '@/types/interview';

interface Props {
  round: InterviewRound | null;
  history: SessionSummary[];
  dailyLimit: number;
  starting: boolean;
  error: string;
  canListen: boolean;
  onStart: (options: StartOptions) => void;
  onOpen: (sessionId: string) => void;
  /** Interview type to show first, e.g. from a navbar link. */
  initialType?: InterviewType | null;
}

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

function when(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function InterviewSetup({ round, history, dailyLimit, starting, error, canListen, onStart, onOpen, initialType }: Props) {
  const [type, setType] = useState<InterviewType>(round?.type || initialType || 'technical');
  const pastRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!round && history.length > 0 && window.location.hash === '#past') pastRef.current?.scrollIntoView({ block: 'start' });
  }, [round, history.length]);
  const [company, setCompany] = useState(round?.company || '');
  const [role, setRole] = useState(round?.role || 'Software Engineer');
  const [difficulty, setDifficulty] = useState<Difficulty>(round?.difficulty || 'medium');
  const [questionCount, setQuestionCount] = useState(6);
  const [resumeText, setResumeText] = useState('');
  const [resumeName, setResumeName] = useState('');
  const [reading, setReading] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const effectiveType = round?.type || type;
  const needsResume = effectiveType === 'resume';
  const today = Date.now() - 24 * 3600 * 1000;
  const usedToday = history.filter(h => !h.round_title && new Date(h.started_at).getTime() > today).length;
  const roundBlocked = round && (round.state !== 'open' || Boolean(round.my_session_id));

  async function readFile(file: File) {
    setReading(true);
    setResumeError('');
    try {
      setResumeText(await interviewApi.readResume(file));
      setResumeName(file.name);
    } catch (err) {
      setResumeError(err instanceof Error ? err.message : 'Could not read this file.');
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function start() {
    onStart({
      type: effectiveType, company: effectiveType === 'company' || effectiveType === 'technical' ? company : '',
      role, difficulty, question_count: questionCount, resume_text: resumeText.trim(), round_id: round?.round_id,
    });
  }

  const canStart = !starting && !reading && !roundBlocked && (!needsResume || resumeText.trim().length >= 80)
    && (round !== null || type !== 'company' || Boolean(company));

  return (
    <div className="mx-auto max-w-5xl px-5 py-10 space-y-10">
      <header className="border-b-2 border-ink-900 pb-6">
        <p className="label-mono">{round ? 'Scheduled round' : 'AI mock interview'}</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-semibold tracking-[-0.025em] text-ink-950">
          {round ? round.title : 'Rehearse the interview.'}
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-ink-600 max-w-2xl">
          {round
            ? `A ${round.minutes}-minute ${TYPE_LABEL[round.type].toLowerCase()} interview${round.company ? ` in the ${round.company} pattern` : ''}. You get one attempt, and your report goes to the placement cell.`
            : 'Practise with an interviewer that listens to your answers, asks follow-ups, and gives you a scored report with model answers at the end.'}
        </p>
      </header>

      {round && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700 space-y-1">
          <p><span className="font-semibold">Window:</span> {when(round.starts_at)} to {when(round.ends_at)}</p>
          <p><span className="font-semibold">Questions:</span> about {round.question_count}, plus follow-ups</p>
          {round.state === 'upcoming' && <p className="text-amber-700 font-medium">This round has not opened yet.</p>}
          {round.state === 'closed' && <p className="text-rose-700 font-medium">This round is closed.</p>}
          {round.my_session_id && (
            <p className="text-emerald-700 font-medium">
              You have taken this interview.{' '}
              <button type="button" className="underline" onClick={() => onOpen(round.my_session_id!)}>Open it</button>
            </p>
          )}
        </section>
      )}

      {!round && (
        <section aria-labelledby="kind" className="space-y-3">
          <h2 id="kind" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Interview type</h2>
          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Interview type">
            {INTERVIEW_TYPES.map(item => (
              <button
                key={item.id} type="button" role="radio" aria-checked={type === item.id}
                onClick={() => setType(item.id)}
                className={`text-left rounded-2xl border p-4 transition-colors ${type === item.id
                  ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'}`}
              >
                <span className="block font-semibold">{item.title}</span>
                <span className={`block text-sm mt-1 ${type === item.id ? 'text-slate-200' : 'text-slate-600'}`}>{item.blurb}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!round && (
        <section className="grid gap-5 sm:grid-cols-3">
          <label className="space-y-1.5 text-sm">
            <span className="font-medium text-slate-800">Role</span>
            <input value={role} onChange={e => setRole(e.target.value)} maxLength={80}
                   className="w-full rounded-xl border border-slate-300 px-3 py-2" />
          </label>
          {(type === 'company' || type === 'technical') && (
            <label className="space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{type === 'company' ? 'Company' : 'Company style (optional)'}</span>
              <select value={company} onChange={e => setCompany(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white">
                <option value="" disabled={type === 'company'}>{type === 'company' ? 'Choose a company' : 'Any'}</option>
                {COMPANIES.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          )}
          <fieldset className="space-y-1.5 text-sm">
            <legend className="font-medium text-slate-800 mb-1.5">Difficulty</legend>
            <div className="flex rounded-xl border border-slate-300 overflow-hidden">
              {DIFFICULTIES.map(level => (
                <button key={level} type="button" aria-pressed={difficulty === level} onClick={() => setDifficulty(level)}
                        className={`flex-1 py-2 capitalize ${difficulty === level ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}>
                  {level}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="space-y-1.5 text-sm">
            <span className="font-medium text-slate-800">Main questions: {questionCount}</span>
            <input type="range" min={3} max={10} value={questionCount} onChange={e => setQuestionCount(Number(e.target.value))}
                   className="w-full" />
          </label>
        </section>
      )}

      {needsResume && (
        <section aria-labelledby="resume" className="space-y-3">
          <h2 id="resume" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Your resume</h2>
          <div className="flex flex-wrap items-center gap-3">
            <input ref={fileRef} type="file" accept=".pdf,.docx,.txt" className="hidden"
                   onChange={e => e.target.files?.[0] && void readFile(e.target.files[0])} />
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={reading}>
              {reading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
              Upload PDF or Word file
            </Button>
            {resumeName && <span className="text-sm text-slate-600 flex items-center gap-1"><FileText className="w-4 h-4" />{resumeName}</span>}
          </div>
          {resumeError && <p role="alert" className="text-sm text-rose-700">{resumeError}</p>}
          <label className="block text-sm space-y-1.5">
            <span className="text-slate-700">Or paste it here. Only the text is used, and the file is not stored.</span>
            <textarea value={resumeText} onChange={e => setResumeText(e.target.value.slice(0, 8000))} rows={6}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs" />
          </label>
        </section>
      )}

      <section className="flex flex-wrap items-center gap-4">
        <Button type="button" onClick={start} disabled={!canStart} className="bg-slate-900 hover:bg-slate-800 text-white px-6 py-5 text-base rounded-xl">
          {starting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Mic className="w-4 h-4 mr-2" />}
          {starting ? 'Starting...' : round ? 'Start my interview' : 'Start interview'}
        </Button>
        <p className="text-sm text-slate-600">
          {canListen
            ? 'You can answer by speaking or typing. Use headphones so the interviewer does not hear itself.'
            : 'Voice answers need Chrome or Edge. In this browser you can type your answers.'}
          {!round && ` ${Math.max(0, dailyLimit - usedToday)} of ${dailyLimit} practice interviews left today.`}
        </p>
      </section>
      {error && <p role="alert" className="text-sm text-rose-700 -mt-6">{error}</p>}

      {!round && history.length > 0 && (
        <section ref={pastRef} id="past" aria-labelledby="past-title" className="space-y-3 scroll-mt-24">
          <h2 id="past-title" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Your interviews</h2>
          <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
            {history.map(item => (
              <li key={item.session_id}>
                <button type="button" onClick={() => onOpen(item.session_id)}
                        className="w-full flex items-center justify-between gap-4 px-4 py-3 text-left hover:bg-slate-50">
                  <span>
                    <span className="font-medium text-slate-900">
                      {item.round_title || `${TYPE_LABEL[item.type]}${item.company ? ` · ${item.company}` : ''}`}
                    </span>
                    <span className="block text-xs text-slate-500">{when(item.started_at)} · {item.difficulty}</span>
                  </span>
                  <span className="text-sm font-semibold text-slate-800">
                    {item.overall_score !== null ? `${item.overall_score}/100` : item.status === 'active' ? 'In progress' : 'No report yet'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
