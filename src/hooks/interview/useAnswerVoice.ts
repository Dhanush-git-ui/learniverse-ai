/**
 * The student's side of the conversation: collects the spoken answer, times it, and in
 * hands-free mode opens the microphone when the interviewer stops and sends after a silence.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechControls } from '@/hooks/interview/useSpeech';

/** Silence before an answer is sent, in seconds. The last few are shown as a countdown. */
export const SILENCE_SECONDS = 6;
const COUNTDOWN_FROM = 3;
const MIN_WORDS = 3;

interface Options {
  speech: SpeechControls;
  text: string;
  addText: (chunk: string) => void;
  /** Changes with every interviewer line. */
  turn: number;
  busy: boolean;
  /** Coding tasks are always sent by hand. */
  manualOnly: boolean;
  onSilence: () => void;
}

export function useAnswerVoice({ speech, text, addText, turn, busy, manualOnly, onSilence }: Options) {
  const [handsFree, setHandsFreeState] = useState(() => localStorage.getItem('interview_hands_free') !== 'off');
  const [thinking, setThinking] = useState(false);
  const [typed, setTyped] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const spoken = useRef<{ since: number | null; seconds: number }>({ since: null, seconds: 0 });
  const wasSpeaking = useRef(false);
  const onSilenceRef = useRef(onSilence);
  onSilenceRef.current = onSilence;

  const active = handsFree && speech.canListen;
  const { startListening } = speech;

  const listen = useCallback(() => {
    startListening(chunk => {
      const now = performance.now();
      if (spoken.current.since !== null) spoken.current.seconds += (now - spoken.current.since) / 1000;
      spoken.current.since = null;
      addText(chunk);
    });
  }, [startListening, addText]);

  // A phrase is timed from its first partial words to its final text, so silences are not counted.
  useEffect(() => {
    if (speech.interim && spoken.current.since === null) spoken.current.since = performance.now();
  }, [speech.interim]);

  useEffect(() => {
    spoken.current = { since: null, seconds: 0 };
    setThinking(false);
    setTyped(false);
  }, [turn]);

  // The interviewer has finished speaking: the student's turn starts by itself.
  useEffect(() => {
    const finished = wasSpeaking.current && !speech.speaking;
    wasSpeaking.current = speech.speaking;
    if (finished && active && !busy && !manualOnly) listen();
  }, [speech.speaking]); // eslint-disable-line react-hooks/exhaustive-deps

  // Muted, or no voice in this browser: nothing is read aloud, so the turn starts straight away.
  const silent = !speech.canSpeak || !speech.voiceOn;
  const openedTurn = useRef(-1);
  useEffect(() => {
    if (busy || openedTurn.current === turn) return;
    openedTurn.current = turn;
    if (silent && active && !manualOnly) listen();
  }, [turn, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const waiting = active && speech.listening && !thinking && !typed && !busy && !manualOnly && !speech.interim
    && text.trim().split(/\s+/).filter(Boolean).length >= MIN_WORDS;

  // Every new word restarts the wait, because `text` and `interim` change with it.
  useEffect(() => {
    if (!waiting) return;
    let left = SILENCE_SECONDS;
    const timer = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(timer);
        setCountdown(null);
        onSilenceRef.current();
      } else if (left <= COUNTDOWN_FROM) setCountdown(left);
    }, 1000);
    return () => { window.clearInterval(timer); setCountdown(null); };
  }, [waiting, text]);

  const setHandsFree = useCallback((on: boolean) => {
    localStorage.setItem('interview_hands_free', on ? 'on' : 'off');
    setHandsFreeState(on);
  }, []);

  return {
    handsFree, setHandsFree, autoSend: active && !typed && !manualOnly, thinking, setThinking, countdown, listen,
    /** Typing takes over: the answer is then sent by hand. */
    noteTyping: () => setTyped(true),
    /** Seconds actually spoken, or 0 when the student typed or edited the answer. */
    speakingSeconds: () => (typed ? 0 : Math.round(spoken.current.seconds * 10) / 10),
  };
}
