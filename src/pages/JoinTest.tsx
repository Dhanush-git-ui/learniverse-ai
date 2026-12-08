import { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { clearAuthSession, hasAuthSession, setAuthSession } from '@/utils/apiAuth';
import { linkCandidate } from '@/utils/linkCandidate';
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
const fieldClass = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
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
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-lg space-y-5 rounded-2xl border bg-white p-6 shadow-sm">
        <header className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-blue-700">Test registration</p>
          <h1 className="text-2xl font-bold">{details?.title ?? (error ? 'Test unavailable' : 'Loading…')}</h1>
          {details && <p className="text-sm text-slate-600">
            {details.question_count} questions · {details.duration_minutes} minutes · open {time(details.starts_at)} to {time(details.ends_at)}
          </p>}
        </header>
        {examRuleLines(details).length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          {examRuleLines(details).map(line => <li key={line}>{line}</li>)}
        </ul>}
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          Use a laptop or desktop with a webcam, in Chrome or Edge. Keep this tab open until you submit: if you close it you cannot get back in.
        </p>
        {!canFullscreen && <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700">
          This device cannot run the test. Open this link on a laptop or desktop.
        </p>}
        {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!details && error && <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button>}
        {returning && !closed && <div className="space-y-2 rounded-md border bg-blue-50 p-3 text-sm">
          <p>Already registered as <strong>{returning.name}</strong> ({returning.display_roll}).</p>
          <Button onClick={() => window.location.assign(trainerTestLink(testId))}>Continue my test</Button>
        </div>}
        {details && closed && <p role="status" className="font-semibold">This test has closed.</p>}
        {details && !closed && (
          <form className="space-y-3" onSubmit={submit}>
            {text('email', 'Email', 120, 'email')}
            {text('name', 'Full name', 80)}
            {text('roll_number', 'Roll number', 40)}
            {text('branch', 'Branch', 50)}
            {text('section', 'Section', 20)}
            <label className="block space-y-1 text-sm font-medium">Year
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
