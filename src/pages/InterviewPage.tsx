/**
 * AI interviews. /interview is self-practice; /interview/round/:roundId is a scheduled
 * round from the placement cell; ?session=<id> reopens an interview or its report.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import HitamLoginModal from '@/components/auth/HitamLoginModal';
import Navbar from '@/components/Navbar';
import { InterviewReport } from '@/components/interview/InterviewReport';
import { InterviewRoom } from '@/components/interview/InterviewRoom';
import { InterviewSetup } from '@/components/interview/InterviewSetup';
import { useSpeech } from '@/hooks/interview/useSpeech';
import { hasAuthSession } from '@/utils/apiAuth';
import { InterviewApiError, interviewApi, type StartOptions } from '@/utils/interviewApi';
import { INTERVIEW_TYPES } from '@/types/interview';
import type { InterviewRound, InterviewSession, InterviewType, SessionSummary } from '@/types/interview';

function candidateProfile(): { candidate_name: string; roll_number: string } {
  try {
    const profile = JSON.parse(localStorage.getItem('learniverse_student') || localStorage.getItem('learniverse_user') || '{}') || {};
    return {
      candidate_name: String(profile.name || profile.full_name || profile.student_name || '').slice(0, 80),
      roll_number: String(profile.roll_number || profile.rollNumber || localStorage.getItem('learniverse_roll_number') || '').slice(0, 40),
    };
  } catch {
    return { candidate_name: '', roll_number: '' };
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

export default function InterviewPage() {
  const [signedIn, setSignedIn] = useState(hasAuthSession);
  const [showLogin, setShowLogin] = useState(false);

  useEffect(() => {
    const check = () => setSignedIn(hasAuthSession());
    window.addEventListener('learniverse_auth_change', check);
    window.addEventListener('focus', check);
    return () => {
      window.removeEventListener('learniverse_auth_change', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  if (!signedIn) {
    return (
      <>
      <Navbar />
        <div className="h-16" aria-hidden="true" />
      <main className="mx-auto max-w-md px-5 py-20">
        <h1 className="text-2xl font-bold">AI mock interview</h1>
        <p className="mt-2 text-sm text-slate-600">Sign in with your student account to take an interview and keep your reports.</p>
        <Button type="button" className="mt-5 bg-slate-900 text-white" onClick={() => setShowLogin(true)}>Sign in</Button>
        <HitamLoginModal isOpen={showLogin} onClose={() => { setShowLogin(false); setSignedIn(hasAuthSession()); }} />
      </main>
      </>
    );
  }
  return <InterviewApp />;
}

function InterviewApp() {
  const { roundId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const speech = useSpeech();
  const openId = params.get('session');
  const typeParam = params.get('type');
  const linkType = INTERVIEW_TYPES.some(t => t.id === typeParam) ? (typeParam as InterviewType) : null;

  const [loading, setLoading] = useState(true);
  const [round, setRound] = useState<InterviewRound | null>(null);
  const [history, setHistory] = useState<SessionSummary[]>([]);
  const [dailyLimit, setDailyLimit] = useState(5);
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reportError, setReportError] = useState('');
  const [focusWarnings, setFocusWarnings] = useState(0);

  const loadHistory = useCallback(async () => {
    try {
      const data = await interviewApi.history();
      setHistory(data.sessions);
      setDailyLimit(data.daily_limit);
    } catch {
      /* the setup screen still works without history */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    (async () => {
      try {
        if (openId) {
          const s = await interviewApi.session(openId);
          if (!cancelled) setSession(s);
        } else {
          setSession(null);
          if (roundId) {
            const r = await interviewApi.round(roundId);
            if (!cancelled) setRound(r);
          }
          await loadHistory();
        }
      } catch (err) {
        if (!cancelled) setError(message(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [openId, roundId, loadHistory]);

  // An interview that has ended (by the interviewer or the clock) gets its report.
  const makeReport = useCallback(async (id: string) => {
    setBusy(true);
    setReportError('');
    speech.stopListening();
    try {
      setSession(await interviewApi.finish(id));
    } catch (err) {
      setReportError(message(err));
    } finally {
      setBusy(false);
    }
  }, [speech]);

  useEffect(() => {
    if (session?.status === 'ended' && !busy && !reportError) void makeReport(session.session_id);
  }, [session?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // In a scheduled round, leaving the page is recorded for the placement cell.
  useEffect(() => {
    if (!session?.round_id || session.status !== 'active') return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        setFocusWarnings(n => n + 1);
        void interviewApi.focusLost(session.session_id).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [session?.session_id, session?.round_id, session?.status]);

  async function start(options: StartOptions) {
    setBusy(true);
    setError('');
    try {
      const s = await interviewApi.start({ ...options, ...candidateProfile() });
      setSession(s);
      setParams({ session: s.session_id }, { replace: false });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function answer(body: { text: string; code?: string; language?: string; code_output?: string }) {
    if (!session) return false;
    setBusy(true);
    setError('');
    try {
      setSession(await interviewApi.answer(session.session_id, { turn: session.turn, ...body }));
      return true;
    } catch (err) {
      if (err instanceof InterviewApiError && err.status === 409) {
        // Moved on elsewhere, or time is up: show the server's current state.
        try { setSession(await interviewApi.session(session.session_id)); } catch { /* keep the message */ }
      }
      setError(message(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function practiseAgain() {
    speech.stopSpeaking();
    setSession(null);
    navigate('/interview');
  }

  if (loading) {
    return <div className="min-h-[60vh] grid place-items-center text-slate-500"><Loader2 className="w-6 h-6 animate-spin" /></div>;
  }

  if (!session) {
    if (roundId && !round) {
      return <main className="mx-auto max-w-md px-5 py-20"><p role="alert" className="text-rose-700">{error || 'This interview link is not valid.'}</p></main>;
    }
    return (
      <>
        <Navbar />
        <div className="h-16" aria-hidden="true" />
        <InterviewSetup
          key={linkType || 'default'} initialType={linkType}
          round={round} history={history} dailyLimit={dailyLimit} starting={busy} error={error}
          canListen={speech.canListen} onStart={start} onOpen={id => setParams({ session: id })}
        />
      </>
    );
  }

  if (session.status === 'reported') {
    return (
      <>
        <Navbar />
        <div className="h-16" aria-hidden="true" />
        <InterviewReport session={session} onAgain={session.round_id ? undefined : practiseAgain} />
      </>
    );
  }

  if (session.status === 'ended') {
    return (
      <main className="mx-auto max-w-md px-5 py-24 text-center space-y-4">
        {reportError ? (
          <>
            <p role="alert" className="text-rose-700">{reportError}</p>
            <Button type="button" onClick={() => void makeReport(session.session_id)} disabled={busy}>Try again</Button>
          </>
        ) : (
          <>
            <Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-500" />
            <p className="text-lg font-medium text-slate-900">Preparing your report</p>
            <p className="text-sm text-slate-600">The interviewer is reviewing every answer. This takes about half a minute.</p>
          </>
        )}
      </main>
    );
  }

  return (
    <>
      {focusWarnings > 0 && (
        <p role="alert" className="mx-auto max-w-6xl px-4 pt-4 text-sm text-amber-800">
          You left the interview page {focusWarnings} {focusWarnings === 1 ? 'time' : 'times'}. The placement cell can see this.
        </p>
      )}
      <InterviewRoom
        session={session} speech={speech} busy={busy} error={error}
        onAnswer={answer} onEnd={() => void makeReport(session.session_id)}
      />
    </>
  );
}
