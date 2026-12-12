/** The live interview: the interviewer speaks, the student answers by voice or text (and code when asked). */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Loader2, Mic, MicOff, Play, Send, Square, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SpeechControls } from '@/hooks/interview/useSpeech';
import { runInterviewCode } from '@/utils/interviewApi';
import { TYPE_LABEL, type InterviewSession, type InterviewerTurn } from '@/types/interview';

const Editor = lazy(() => import('@monaco-editor/react'));

const LANGUAGES = [
  { id: 'python', label: 'Python', starter: '# Read input, then print the answer\n' },
  { id: 'java', label: 'Java', starter: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        \n    }\n}\n' },
  { id: 'cpp', label: 'C++', starter: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}\n' },
  { id: 'javascript', label: 'JavaScript', starter: '// Read input from stdin, then print the answer\n' },
];

interface Props {
  session: InterviewSession;
  speech: SpeechControls;
  busy: boolean;
  error: string;
  onAnswer: (body: { text: string; code?: string; language?: string; code_output?: string }) => Promise<boolean>;
  onEnd: () => void;
}

function clock(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function InterviewRoom({ session, speech, busy, error, onAnswer, onEnd }: Props) {
  const [text, setText] = useState('');
  const [language, setLanguage] = useState('python');
  const [code, setCode] = useState(LANGUAGES[0].starter);
  const [stdin, setStdin] = useState('');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(session.seconds_left);
  const listRef = useRef<HTMLOListElement>(null);
  const spokenRef = useRef(0);

  const interviewerTurns = session.transcript.filter((t): t is InterviewerTurn => t.role === 'interviewer');
  const current = interviewerTurns[interviewerTurns.length - 1];
  const mainAsked = interviewerTurns.filter(t => t.kind === 'question' || t.kind === 'coding_task').length;

  // The clock follows the server's deadline, measured from when this snapshot arrived.
  useEffect(() => {
    const endsAt = performance.now() + session.seconds_left * 1000;
    setSecondsLeft(session.seconds_left);
    const timer = window.setInterval(() => setSecondsLeft(Math.max(0, Math.round((endsAt - performance.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [session.seconds_left, session.turn]);

  // Read each new interviewer line aloud once.
  useEffect(() => {
    if (current && session.transcript.length > spokenRef.current) {
      spokenRef.current = session.transcript.length;
      speech.speak(current.say);
    }
    // Scroll only the transcript box, never the page.
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [session.transcript.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const lowTime = secondsLeft <= 120;
  const showCode = session.awaiting_code;
  const canSend = !busy && (text.trim().length > 0 || (showCode && code.trim().length > 0 && code !== LANGUAGES.find(l => l.id === language)?.starter));

  async function send() {
    if (!canSend) return;
    speech.stopListening();
    const ok = await onAnswer(showCode
      ? { text: text.trim() || 'Here is my code.', code, language, code_output: output }
      : { text: text.trim() });
    if (ok) {
      setText('');
      if (showCode) setOutput('');
    }
  }

  async function run() {
    setRunning(true);
    try {
      setOutput(await runInterviewCode(language, code, stdin));
    } finally {
      setRunning(false);
    }
  }

  function toggleMic() {
    if (speech.listening) speech.stopListening();
    else speech.startListening(chunk => setText(prev => (prev ? `${prev} ${chunk}` : chunk)));
  }

  const statusLine = useMemo(() => {
    if (busy) return 'Thinking\u2026';
    if (speech.speaking) return 'Speaking...';
    if (speech.listening) return 'Listening. Press stop when you finish.';
    return 'Your turn';
  }, [busy, speech.speaking, speech.listening]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <main className="space-y-4 min-w-0">
        {/* Interviewer */}
        <section aria-live="polite" className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-start gap-4">
            <div className="relative shrink-0">
              <div className={`w-14 h-14 rounded-full bg-slate-900 text-white grid place-items-center text-lg font-semibold ${speech.speaking ? 'ring-4 ring-emerald-300 motion-safe:animate-pulse' : ''}`}>
                M
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className={`text-xs font-medium ${busy ? 'text-pen-700' : 'text-ink-600'}`}>
                Maya, interviewer · {statusLine}
              </p>
              <p className="mt-1 text-lg leading-relaxed text-slate-900 whitespace-pre-wrap">{current?.say}</p>
              {current?.topic && <span className="mt-2 inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600">{current.topic}</span>}
            </div>
            {speech.canSpeak && (
              <button type="button" onClick={() => speech.setVoiceOn(!speech.voiceOn)}
                      aria-label={speech.voiceOn ? 'Mute the interviewer' : 'Unmute the interviewer'}
                      className="p-2 rounded-lg text-slate-500 hover:bg-slate-100">
                {speech.voiceOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
              </button>
            )}
          </div>
        </section>

        {/* Coding task */}
        {showCode && (
          <section aria-labelledby="coding-title" className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h2 id="coding-title" className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Code2 className="w-4 h-4" />Coding task</h2>
              <p className="mt-1 text-sm text-slate-700 whitespace-pre-wrap">{session.coding_problem || current?.say}</p>
            </div>
            <div className="flex items-center gap-2 px-4 py-2 bg-slate-50 border-b border-slate-200">
              <label className="text-xs text-slate-600" htmlFor="interview-language">Language</label>
              <select id="interview-language" value={language} className="text-sm rounded-md border border-slate-300 bg-white px-2 py-1"
                      onChange={e => {
                        const next = LANGUAGES.find(l => l.id === e.target.value)!;
                        if (code === LANGUAGES.find(l => l.id === language)?.starter) setCode(next.starter);
                        setLanguage(next.id);
                      }}>
                {LANGUAGES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
              <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => void run()} disabled={running}>
                {running ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Play className="w-4 h-4 mr-1" />}Run
              </Button>
            </div>
            <div className="h-72">
              <Suspense fallback={<div className="h-full grid place-items-center text-sm text-slate-500">Loading editor...</div>}>
                <Editor height="100%" language={language === 'cpp' ? 'cpp' : language} value={code}
                        onChange={value => setCode(value ?? '')}
                        options={{ minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true }} />
              </Suspense>
            </div>
            <div className="grid sm:grid-cols-2 border-t border-slate-200">
              <label className="p-3 text-xs text-slate-600 space-y-1 sm:border-r border-slate-200">
                <span>Input (stdin)</span>
                <textarea value={stdin} onChange={e => setStdin(e.target.value)} rows={3}
                          className="w-full rounded-md border border-slate-300 px-2 py-1 font-mono text-xs" />
              </label>
              <div className="p-3 text-xs text-slate-600 space-y-1">
                <span>Output</span>
                <pre className="min-h-[4.5rem] max-h-40 overflow-auto rounded-md bg-slate-900 text-slate-100 p-2 font-mono text-xs whitespace-pre-wrap">{output || 'Run your code to see the output.'}</pre>
              </div>
            </div>
          </section>
        )}

        {/* Answer */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <label htmlFor="interview-answer" className="text-sm font-medium text-slate-800">
            {showCode ? 'Explain your approach (optional), then send your code' : 'Your answer'}
          </label>
          <textarea
            id="interview-answer" value={text} onChange={e => setText(e.target.value.slice(0, 4000))} rows={4}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
            placeholder={speech.canListen ? 'Press the microphone and speak, or type here.' : 'Type your answer here.'}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base"
          />
          {speech.listening && speech.interim && <p className="text-sm text-slate-500 italic">{speech.interim}</p>}
          {speech.micError && <p role="alert" className="text-sm text-rose-700">{speech.micError}</p>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {speech.canListen && (
              <Button type="button" variant={speech.listening ? 'destructive' : 'outline'} onClick={toggleMic} disabled={busy}
                      aria-pressed={speech.listening}>
                {speech.listening ? <MicOff className="w-4 h-4 mr-2" /> : <Mic className="w-4 h-4 mr-2" />}
                {speech.listening ? 'Stop' : 'Speak'}
              </Button>
            )}
            <Button type="button" onClick={() => void send()} disabled={!canSend} className="bg-slate-900 hover:bg-slate-800 text-white">
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
              {showCode ? 'Send code' : 'Send answer'}
            </Button>
            <span className="text-xs text-slate-500 hidden sm:inline">Ctrl + Enter sends</span>
          </div>
        </section>
      </main>

      <aside className="space-y-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Time left</p>
          <p className={`text-3xl font-mono font-semibold ${lowTime ? 'text-rose-600' : 'text-slate-900'}`} role="timer">{clock(secondsLeft)}</p>
          <p className="mt-2 text-sm text-slate-600">
            {TYPE_LABEL[session.type]}{session.company ? ` · ${session.company}` : ''} · {session.difficulty}
          </p>
          <p className="text-sm text-slate-600">Question {Math.min(mainAsked, session.question_count)} of about {session.question_count}</p>
          {confirmEnd ? (
            <div className="mt-3 space-y-2">
              <p className="text-sm text-slate-700">End now? Your report covers only the questions you answered.</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" onClick={onEnd} disabled={busy}>End interview</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmEnd(false)}>Keep going</Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setConfirmEnd(true)} disabled={busy}>
              <Square className="w-3.5 h-3.5 mr-2" />End interview
            </Button>
          )}
        </section>

        <section aria-labelledby="transcript-title" className="rounded-2xl border border-slate-200 bg-white p-4">
          <h2 id="transcript-title" className="text-sm font-semibold text-slate-900 mb-2">Transcript</h2>
          <ol ref={listRef} className="space-y-3 max-h-[28rem] overflow-y-auto pr-1 text-sm">
            {session.transcript.map((turn, index) => (
              <li key={index} className={turn.role === 'interviewer' ? 'text-slate-900' : 'text-slate-600 pl-3 border-l-2 border-slate-200'}>
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  {turn.role === 'interviewer' ? 'Maya' : 'You'}
                </span>
                <span className="whitespace-pre-wrap">{turn.role === 'interviewer' ? turn.say : turn.text}</span>
                {turn.role === 'candidate' && turn.code && <span className="block text-xs text-slate-500">+ {turn.language} code</span>}
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  );
}
