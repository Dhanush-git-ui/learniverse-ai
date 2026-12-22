import { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { clearAuthSession, hasAuthSession, setAuthSession } from '@/utils/apiAuth';
import { linkCandidate, rememberGuestTest } from '@/utils/linkCandidate';
import { trainerTestLink } from '@/utils/trainerTestLink';

import { examRuleLines, type ExamRules } from '@/utils/examRules';

interface JoinDetails extends ExamRules {
  title: string;
  duration_minutes: number;
  question_count: number;
  starts_at: string;
  ends_at: string;
  server_time: string;
}

const emptyForm = { email: '', name: '', roll_number: '', branch: '', section: '', year: '' };
const years = ['1st Year', '2nd Year', '3rd Year', '4th Year'];
const fieldClass = 'w-full min-h-[44px] rounded-md border border-ink-300 bg-white px-3 py-2 text-sm text-ink-950 focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20';
const time = (value: string) => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});

function errorText(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown })?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg).replace(/^Value error, /, '');
  return fallback;
}

export default function JoinTest() {
  const { testId = '' } = useParams();
  const [details, setDetails] = useState<JoinDetails | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const returning = hasAuthSession() ? linkCandidate(testId) : null;
  const canFullscreen = Boolean(document.documentElement.requestFullscreen);

  useEffect(() => {
    let active = true;
    fetch(`/api/join/${encodeURIComponent(testId)}`)
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(errorText(body, 'Could not load the test. Try again.'));
        if (!active) return;
        setDetails(body);
        setClockOffset(Date.parse(body.server_time) - Date.now());
        setError('');
      })
      .catch(failure => active && setError(failure instanceof Error ? failure.message : 'Could not load the test.'));
    return () => { active = false; };
  }, [testId, attempt]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const serverNow = now + clockOffset;
  const upcoming = details ? serverNow < Date.parse(details.starts_at) : false;
  const closed = details ? serverNow >= Date.parse(details.ends_at) : false;
  const wait = details && upcoming ? Math.ceil((Date.parse(details.starts_at) - serverNow) / 1000) : 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/join/${encodeURIComponent(testId)}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(errorText(body, response.status === 429
          ? 'Many students are registering. Wait a moment and try again.'
          : 'Could not register. Try again.'));
      }
      // A shared computer may still hold the previous student's session.
      clearAuthSession();
      setAuthSession(body);
      if (details) rememberGuestTest(testId, details.ends_at);
      window.location.assign(trainerTestLink(testId));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not register. Try again.');
      setBusy(false);
    }
  };

  const text = (key: keyof typeof emptyForm, label: string, maxLength: number, type = 'text') => (
    <label className="block space-y-1 text-sm font-medium">{label}
      <Input required type={type} maxLength={maxLength} value={form[key]}
        onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} />
    </label>
  );

  return (
    <main className="min-h-screen bg-white px-4 py-12 text-ink-950">
      <div className="mx-auto max-w-lg space-y-6 rounded-lg border border-ink-200 bg-white p-6 sm:p-8">
        <header className="space-y-1.5 border-b-2 border-blue-700 pb-4">
          <p className="font-mono text-xs font-medium text-blue-700">Test registration</p>
          <h1 className="font-display text-3xl font-semibold text-ink-950">{details?.title ?? (error ? 'Test unavailable' : 'Loading…')}</h1>
          {details && <p className="text-sm text-ink-600">
            {details.question_count} questions · {details.duration_minutes} minutes · open {time(details.starts_at)} to {time(details.ends_at)}
          </p>}
        </header>
        {examRuleLines(details).length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-ink-700">
          {examRuleLines(details).map(line => <li key={line}>{line}</li>)}
        </ul>}
        <p className="rounded-md border border-mark-300 bg-mark-50 p-3.5 text-sm text-ink-900">
          Use a laptop or desktop with a webcam, in Chrome or Edge. Keep this tab open until you submit: if you close it you cannot get back in.
        </p>
        {!canFullscreen && <p role="alert" className="rounded-md border border-redpen-200 bg-redpen-50 p-3.5 text-sm text-redpen-800">
          This device cannot run the test. Open this link on a laptop or desktop.
        </p>}
        {error && <p role="alert" className="rounded-md border border-redpen-200 bg-redpen-50 p-3.5 text-sm text-redpen-800">{error}</p>}
        {!details && error && <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button>}
        {returning && !closed && <div className="space-y-2.5 rounded-md border border-blue-200 bg-blue-50 p-4 text-sm text-ink-900">
          <p>Already registered as <strong>{returning.name}</strong> ({returning.display_roll}).</p>
          <Button onClick={() => window.location.assign(trainerTestLink(testId))}>Continue my test</Button>
        </div>}
        {details && closed && <p role="status" className="font-semibold text-ink-950">This test has closed.</p>}
        {details && !closed && (
          <form className="space-y-3.5" onSubmit={submit}>
            {text('email', 'Email', 120, 'email')}
            {text('name', 'Full name', 80)}
            {text('roll_number', 'Roll number', 40)}
            {text('branch', 'Branch', 50)}
            {text('section', 'Section', 20)}
            <label className="block space-y-1 text-sm font-medium text-ink-900">Year
              <select required className={fieldClass} value={form.year}
                onChange={event => setForm(current => ({ ...current, year: event.target.value }))}>
                <option value="">Choose your year</option>
                {years.map(year => <option key={year}>{year}</option>)}
              </select>
            </label>
            <Button type="submit" className="w-full" disabled={busy || upcoming || !canFullscreen}>
              {upcoming ? `Test starts in ${Math.floor(wait / 60)}m ${String(wait % 60).padStart(2, '0')}s`
                : busy ? 'Registering…' : 'Register and continue'}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
