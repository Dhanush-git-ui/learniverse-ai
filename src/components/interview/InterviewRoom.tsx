/** The live interview: the interviewer speaks, the student answers by voice or text (and code when asked). */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Loader2, Mic, MicOff, Play, Send, Square, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAnswerVoice } from '@/hooks/interview/useAnswerVoice';
import type { SpeechControls } from '@/hooks/interview/useSpeech';
import { runInterviewCode, type AnswerBody } from '@/utils/interviewApi';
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
  onAnswer: (body: AnswerBody) => Promise<boolean>;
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

  const addText = useCallback((chunk: string) => setText(prev => (prev ? `${prev} ${chunk}` : chunk)), []);
  const voice = useAnswerVoice({
    speech, text, addText, turn: session.turn, busy, manualOnly: showCode, onSilence: () => void send(),
  });

  async function send() {
    if (!canSend) return;
    const seconds = voice.speakingSeconds();
    speech.stopListening();
    const ok = await onAnswer(showCode
      ? { text: text.trim() || 'Here is my code.', code, language, code_output: output }
      : { text: text.trim(), ...(seconds > 0 ? { speaking_seconds: seconds } : {}) });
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
    else voice.listen();
  }

  const statusLine = useMemo(() => {
    if (busy) return 'Thinking\u2026';
    if (speech.speaking) return 'Speaking...';
    if (voice.countdown !== null) return `Sending in ${voice.countdown}. Keep talking to continue.`;
    if (speech.listening && voice.thinking) return 'Take your time. Nothing is sent until you are ready.';
    if (speech.listening && voice.autoSend) return 'Listening. Your answer is sent when you stop talking.';
    if (speech.listening) return 'Listening. Press stop when you finish.';
    return 'Your turn';
  }, [busy, speech.speaking, speech.listening, voice.countdown, voice.thinking, voice.autoSend]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <main className="space-y-4 min-w-0">
        {/* Interviewer */}
        <section aria-live="polite" className="rounded-lg border border-ink-200 bg-white p-5">
          <div className="flex items-start gap-4">
            <div className="relative shrink-0">
              <div className={`w-12 h-12 rounded-full bg-blue-700 text-white grid place-items-center text-base font-heading font-semibold ${speech.speaking ? 'ring-4 ring-blue-300 motion-safe:animate-pulse' : ''}`}>
                M
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className={`text-xs font-medium ${busy ? 'text-blue-700' : 'text-ink-600'}`}>
                Maya, interviewer · {statusLine}
              </p>
              <p className="mt-1.5 text-lg leading-relaxed text-ink-950 whitespace-pre-wrap">{current?.say}</p>
              {current?.topic && <span className="mt-2 inline-block rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">{current.topic}</span>}
            </div>
            {speech.canSpeak && (
              <button type="button" onClick={() => speech.setVoiceOn(!speech.voiceOn)}
                      aria-label={speech.voiceOn ? 'Mute the interviewer' : 'Unmute the interviewer'}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md text-ink-600 hover:bg-paper-card hover:text-blue-700 transition-colors">
                {speech.voiceOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
              </button>
            )}
          </div>
        </section>

        {/* Coding task */}
        {showCode && (
          <section aria-labelledby="coding-title" className="rounded-lg border border-ink-200 bg-white overflow-hidden">
            <div className="p-4 border-b border-ink-200">
              <h2 id="coding-title" className="font-heading text-sm font-semibold text-ink-950 flex items-center gap-2"><Code2 className="w-4 h-4 text-blue-700" />Coding task</h2>
              <p className="mt-1 text-sm text-ink-700 whitespace-pre-wrap">{session.coding_problem || current?.say}</p>
            </div>
            <div className="flex items-center gap-2 px-4 py-2.5 bg-paper-card border-b border-ink-200">
              <label className="text-xs font-medium text-ink-700" htmlFor="interview-language">Language</label>
              <select id="interview-language" value={language} className="text-sm rounded-md border border-ink-300 bg-white px-2.5 py-1 text-ink-950 focus:outline-none focus:border-blue-700"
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
              <Suspense fallback={<div className="h-full grid place-items-center text-sm text-ink-600">Loading editor...</div>}>
                <Editor height="100%" language={language === 'cpp' ? 'cpp' : language} value={code}
                        onChange={value => setCode(value ?? '')}
                        options={{ minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true }} />
              </Suspense>
            </div>
            <div className="grid sm:grid-cols-2 border-t border-ink-200">
              <label className="p-3 text-xs text-ink-700 space-y-1 sm:border-r border-ink-200">
                <span className="font-medium">Input (stdin)</span>
                <textarea value={stdin} onChange={e => setStdin(e.target.value)} rows={3}
                          className="w-full rounded-md border border-ink-300 bg-white px-2.5 py-1.5 font-mono text-xs text-ink-950 focus:outline-none focus:border-blue-700" />
              </label>
              <div className="p-3 text-xs text-ink-700 space-y-1">
                <span className="font-medium">Output</span>
                <pre className="min-h-[4.5rem] max-h-40 overflow-auto rounded-md bg-[#0B1736] border border-blue-900 text-blue-50 p-2.5 font-mono text-xs whitespace-pre-wrap">{output || 'Run your code to see the output.'}</pre>
              </div>
            </div>
          </section>
        )}

        {/* Answer */}
        <section className="rounded-lg border border-ink-200 bg-white p-5 space-y-3">
          <label htmlFor="interview-answer" className="text-sm font-medium text-ink-900">
            {showCode ? 'Explain your approach (optional), then send your code' : 'Your answer'}
          </label>
          <textarea
            id="interview-answer" value={text} onChange={e => { voice.noteTyping(); setText(e.target.value.slice(0, 4000)); }} rows={4}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
            placeholder={speech.canListen ? 'Press the microphone and speak, or type here.' : 'Type your answer here.'}
            className="w-full rounded-md border border-ink-300 bg-white px-3 py-2 text-base text-ink-950 placeholder:text-ink-500 focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20"
          />
          {speech.listening && speech.interim && <p className="text-sm text-ink-600 italic">{speech.interim}</p>}
          {speech.micError && <p role="alert" className="text-sm text-redpen-700">{speech.micError}</p>}
          {error && <p role="alert" className="text-sm text-redpen-700">{error}</p>}
          <div className="flex flex-wrap items-center gap-2.5">
            {speech.canListen && (
              <Button type="button" variant={speech.listening ? 'destructive' : 'outline'} onClick={toggleMic} disabled={busy}
                      aria-pressed={speech.listening}>
                {speech.listening ? <MicOff className="w-4 h-4 mr-2" /> : <Mic className="w-4 h-4 mr-2" />}
                {speech.listening ? 'Stop' : 'Speak'}
              </Button>
            )}
            <Button type="button" onClick={() => void send()} disabled={!canSend}>
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
              {showCode ? 'Send code' : 'Send answer'}
            </Button>
            {speech.listening && voice.autoSend && (
              <Button type="button" variant="outline" onClick={() => voice.setThinking(!voice.thinking)} aria-pressed={voice.thinking}>
                {voice.thinking ? 'I am ready' : 'Let me think'}
              </Button>
            )}
            {speech.canListen && !showCode && (
              <label className="flex min-h-[44px] items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" checked={voice.handsFree} onChange={e => voice.setHandsFree(e.target.checked)}
                       className="w-4 h-4 accent-blue-700" />
                Hands-free
              </label>
            )}
            <span className="text-xs text-ink-600 hidden sm:inline">Ctrl + Enter sends</span>
          </div>
        </section>
      </main>

      <aside className="space-y-4">
        <section className="rounded-lg border border-ink-200 bg-paper-card p-4">
          <p className="text-xs font-medium text-ink-600">Time left</p>
          <p className={`text-3xl font-mono font-semibold tabular mt-0.5 ${lowTime ? 'text-redpen-700' : 'text-ink-950'}`} role="timer">{clock(secondsLeft)}</p>
          <p className="mt-2 text-sm text-ink-700">
            {TYPE_LABEL[session.type]}{session.company ? ` · ${session.company}` : ''} · {session.difficulty}
          </p>
          <p className="text-sm text-ink-700 tabular">Question {Math.min(mainAsked, session.question_count)} of about {session.question_count}</p>
          {confirmEnd ? (
            <div className="mt-3 space-y-2 rounded-md border border-redpen-200 bg-redpen-50 p-3">
              <p className="text-sm text-redpen-900">End now? Your report covers only the questions you answered.</p>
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

        <section aria-labelledby="transcript-title" className="rounded-lg border border-ink-200 bg-white p-4">
          <h2 id="transcript-title" className="font-heading text-sm font-semibold text-ink-950 mb-3">Transcript</h2>
          <ol ref={listRef} className="space-y-3 max-h-[28rem] overflow-y-auto pr-1 text-sm">
            {session.transcript.map((turn, index) => (
              <li key={index} className={turn.role === 'interviewer' ? 'text-ink-950' : 'text-ink-700 pl-3 border-l-2 border-blue-200'}>
                <span className={`block text-xs font-semibold ${turn.role === 'interviewer' ? 'text-blue-700' : 'text-ink-600'}`}>
                  {turn.role === 'interviewer' ? 'Maya' : 'You'}
                </span>
                <span className="whitespace-pre-wrap">{turn.role === 'interviewer' ? turn.say : turn.text}</span>
                {turn.role === 'candidate' && turn.code && <span className="block text-xs font-mono text-ink-600 mt-0.5">+ {turn.language} code</span>}
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  );
}
