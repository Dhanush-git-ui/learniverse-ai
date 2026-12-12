/**
 * Voice for the AI interview: the browser reads the interviewer's lines aloud
 * (speechSynthesis) and turns the student's speech into text (SpeechRecognition).
 * Both are free and run in the browser. Speech recognition works in Chrome and
 * Edge; elsewhere `canListen` is false and the student types instead.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() || [];
  const english = voices.filter(v => v.lang.toLowerCase().startsWith('en'));
  return english.find(v => v.lang === 'en-IN' && /female|heera|neerja|google/i.test(v.name))
    || english.find(v => v.lang === 'en-IN')
    || english.find(v => /google uk english female|samantha|aria|jenny/i.test(v.name))
    || english[0] || null;
}

export interface SpeechControls {
  canSpeak: boolean;
  canListen: boolean;
  voiceOn: boolean;
  setVoiceOn: (on: boolean) => void;
  speaking: boolean;
  speak: (text: string) => void;
  stopSpeaking: () => void;
  listening: boolean;
  interim: string;
  micError: string;
  startListening: (onText: (text: string) => void) => void;
  stopListening: () => void;
}

export function useSpeech(): SpeechControls {
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const canListen = recognitionCtor() !== null;
  const [voiceOn, setVoiceOnState] = useState(() => localStorage.getItem('interview_voice') !== 'off');
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [micError, setMicError] = useState('');
  const recognitionRef = useRef<Recognition | null>(null);
  const wantListeningRef = useRef(false);
  const onTextRef = useRef<(text: string) => void>(() => {});

  const stopSpeaking = useCallback(() => {
    if (canSpeak) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [canSpeak]);

  const stopListening = useCallback(() => {
    wantListeningRef.current = false;
    recognitionRef.current?.stop();
    setListening(false);
    setInterim('');
  }, []);

  const speak = useCallback((text: string) => {
    if (!canSpeak || !voiceOn || !text.trim()) return;
    stopListening(); // never record the interviewer's own voice
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'en-IN';
    utterance.rate = 0.98;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }, [canSpeak, voiceOn, stopListening]);

  const setVoiceOn = useCallback((on: boolean) => {
    localStorage.setItem('interview_voice', on ? 'on' : 'off');
    setVoiceOnState(on);
    if (!on) stopSpeaking();
  }, [stopSpeaking]);

  const startListening = useCallback((onText: (text: string) => void) => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    stopSpeaking();
    onTextRef.current = onText;
    setMicError('');
    if (!recognitionRef.current) {
      const recognition = new Ctor();
      recognition.lang = 'en-IN';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = event => {
        let partial = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) onTextRef.current(result[0].transcript.trim());
          else partial += result[0].transcript;
        }
        setInterim(partial);
      };
      recognition.onerror = event => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          wantListeningRef.current = false;
          setMicError('Microphone access was blocked. Allow it in the address bar, or type your answer.');
        } else if (event.error === 'network') {
          wantListeningRef.current = false;
          setMicError('Speech recognition needs an internet connection. Type your answer instead.');
        }
      };
      // Chrome stops after a pause; keep listening until the student presses stop.
      recognition.onend = () => {
        if (wantListeningRef.current) {
          try { recognition.start(); return; } catch { /* already starting */ }
        }
        setListening(false);
        setInterim('');
      };
      recognitionRef.current = recognition;
    }
    wantListeningRef.current = true;
    try {
      recognitionRef.current.start();
    } catch {
      // start() throws if it is already running; that is fine.
    }
    setListening(true);
  }, [stopSpeaking]);

  useEffect(() => () => {
    wantListeningRef.current = false;
    recognitionRef.current?.abort();
    if (canSpeak) window.speechSynthesis.cancel();
  }, [canSpeak]);

  return { canSpeak, canListen, voiceOn, setVoiceOn, speaking, speak, stopSpeaking, listening, interim, micError,
    startListening, stopListening };
}
