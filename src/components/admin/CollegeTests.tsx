import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, School, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CollegeBatchPattern, CollegeTestSummary, CreatedCollegeTest, addCollegeTestStudents, createCollegeTest, getCollegeTests,
} from '@/services/adminQuestionBankService';
import { parseRoster, readText } from '@/utils/rollNumbers';
import { trainerTestLink } from '@/utils/trainerTestLink';
import { JoinLinkCard } from './JoinLinkCard';

const fieldClass = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const sectionsText = (batch: { sections: { name: string; minutes: number }[] }) =>
  batch.sections.map(section => `${section.name} ${section.minutes} min`).join(' · ');

function todayInIndia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function whatsappText(title: string, testId: string): string {
  const link = new URL(trainerTestLink(testId, true), window.location.origin).href;
  return `${title}\nOpen this link on a laptop or desktop in Chrome, register with your roll number, and start the test:\n${link}`;
}

/** Add roll numbers (latecomers) to a running college test. */
function AddLatecomers({ testId, onAdded }: { testId: string; onAdded?: (count: number) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const students = useMemo(() => parseRoster(text), [text]);
  const add = async () => {
    if (!students.length) return setNote('Paste at least one roll number.');
    setBusy(true);
    setNote('');
    try {
      const result = await addCollegeTestStudents(testId, students);
      setNote(result.added.length
        ? `Added ${result.added.join(', ')}. ${result.student_count} students can register now.`
        : 'Those roll numbers were already on the list.');
      setText('');
      onAdded?.(result.student_count);
    } catch (failure) {
      setNote(message(failure, 'Could not add the students.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium">Add latecomers
        <textarea className={`${fieldClass} mt-1 min-h-16 font-mono`} value={text} onChange={event => setText(event.target.value)}
          placeholder="Roll numbers (and names), one per line" />
      </label>
      <Button type="button" size="sm" variant="outline" onClick={() => void add()} disabled={busy}>
        <UserPlus className="mr-1 h-4 w-4" />{busy ? 'Adding…' : `Allow ${students.length || ''} more`.trim()}
      </Button>
      {note && <p role="status" className="text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}

function ShareBlock({ testId, title }: { testId: string; title: string }) {
  const [copied, setCopied] = useState('');
  const text = whatsappText(title, testId);
  return (
    <div className="space-y-3">
      <JoinLinkCard testId={testId} title={title} openRegistration />
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" asChild>
          <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={async () => {
          try { await navigator.clipboard.writeText(text); setCopied('Message copied.'); } catch { setCopied('Could not copy.'); }
        }}>Copy WhatsApp message</Button>
      </div>
      {copied && <p role="status" className="text-center text-sm text-muted-foreground">{copied}</p>}
    </div>
  );
}

/** Visiting-college test: choose a batch, paste the students present, get one link for WhatsApp. */
export function CollegeTests({ onBack }: { onBack: () => void }) {
  const [college, setCollege] = useState('');
  const [batches, setBatches] = useState<CollegeBatchPattern[] | null>(null);
  const [tests, setTests] = useState<CollegeTestSummary[]>([]);
  const [loadError, setLoadError] = useState('');
  const [picked, setPicked] = useState<CollegeBatchPattern | null>(null);
  const [batch, setBatch] = useState<CollegeBatchPattern | null>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayInIndia());
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [rosterText, setRosterText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedCollegeTest | null>(null);
  const [openTest, setOpenTest] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const students = useMemo(() => parseRoster(rosterText), [rosterText]);

  const load = useCallback(() => getCollegeTests()
    .then(response => { setCollege(response.college); setBatches(response.batches); setTests(response.tests); })
    .catch(failure => setLoadError(message(failure, 'Could not load the college test papers.'))), []);
  useEffect(() => { void load(); }, [load]);

  const proceed = () => {
    if (!picked) return;
    setBatch(picked);
    setTitle(`${college} ${picked.name} test`.trim());
    setError('');
    requestId.current = null;
  };

  const create = async () => {
    if (!batch) return;
    setError('');
    if (!title.trim() || !date || !startTime || !endTime) return setError('Enter a test name, date, start time and end time.');
    if (!students.length) return setError('Paste the roll numbers of the students who are present.');
    setBusy(true);
    try {
      requestId.current ??= crypto.randomUUID();
      setCreated(await createCollegeTest({
        request_id: requestId.current, batch: batch.name, title: title.trim(),
        scheduled_date: date, start_time: startTime, end_time: endTime, students,
      }));
      void load();
    } catch (failure) {
      setError(message(failure, 'Could not create the test.'));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <section role="status" className="mx-auto max-w-2xl space-y-4 rounded-2xl border bg-card p-8 text-card-foreground">
        <CheckCircle2 className="h-8 w-8 text-emerald-600" aria-hidden="true" />
        <h2 className="text-2xl font-bold">Link ready</h2>
        <p><strong>{created.title}</strong>: {created.student_count} students can register. Each gets one whole paper
          ({created.papers.join(' or ')}) at random: {created.question_count} questions, {created.total_marks} marks,
          {' '}{created.duration_minutes} minutes ({sectionsText(created)}). Only roll numbers on your list can register.</p>
        <ShareBlock testId={created.id} title={created.title} />
        <AddLatecomers testId={created.id} />
        <div className="flex gap-2">
          <Button onClick={() => { setCreated(null); setBatch(null); setPicked(null); setRosterText(''); }}>Make another</Button>
          <Button variant="outline" onClick={onBack}>Back to assessments</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" aria-label="Back" onClick={batch ? () => setBatch(null) : onBack}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="font-heading text-2xl font-bold">College test{college ? `: ${college}` : ''}{batch ? `, ${batch.name}` : ''}</h1>
          <p className="text-sm text-muted-foreground">
            {batch ? 'Paste the students who are present. Only they can register through the link.'
              : 'Choose the batch, then add the students who are present. You get one link to share on WhatsApp.'}
          </p>
        </div>
      </div>
      {loadError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{loadError}</p>}
      {!batches && !loadError && <p className="text-sm text-muted-foreground">Loading batches…</p>}

      {!batch && batches && (
        <div className="space-y-4">
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Batches">
            {batches.map(item => (
              <li key={item.name}>
                <button type="button" aria-pressed={picked?.name === item.name} onClick={() => setPicked(item)}
                  className={`h-full w-full rounded-xl border p-4 text-left transition-colors ${picked?.name === item.name
                    ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-600' : 'border-ink-200 bg-white hover:border-blue-300 hover:bg-blue-50/50'}`}>
                  <span className="flex items-center gap-2 font-semibold"><School className="h-4 w-4 text-blue-700" aria-hidden="true" />{item.name}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">Papers {item.papers.join(' and ')}: each student gets one at random</span>
                  <span className="mt-3 block text-sm">{item.questions} questions · {item.total_marks} marks · {item.minutes} min</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{sectionsText(item)}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button onClick={proceed} disabled={!picked}>Continue</Button>
        </div>
      )}

      {batch && (
        <div className="space-y-5 rounded-2xl border bg-card p-6 text-sm">
          <div className="rounded-lg bg-blue-50/60 p-3">
            <p className="font-semibold">{batch.name}: papers {batch.papers.join(' / ')} · {batch.questions} questions · {batch.total_marks} marks · {batch.minutes} minutes</p>
            <p className="mt-1 text-muted-foreground">Timed sections, one after another: {sectionsText(batch)}. Students may finish a section early
              and move on. Proctoring is on (fullscreen, tab switches, camera). Options are shuffled; coding marks are split across test cases.</p>
          </div>
          <label className="block space-y-1">Test name<Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>Test date<Input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
            <label>Link opens at<Input required type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
            <label>Link closes at<Input required type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
          </div>
          <p className="text-xs text-muted-foreground">Leave at least {batch.minutes} minutes between a student's start and the close time: a student cannot work past it.</p>
          <label className="block space-y-1">Students present
            <textarea className={`${fieldClass} min-h-40 font-mono`} value={rosterText}
              placeholder={'One student per line: roll number, then name (optional).\nYou can paste the Roll No and Name columns straight from Excel.'}
              onChange={event => setRosterText(event.target.value)} />
          </label>
          <label className="block text-muted-foreground">Or load a .csv or .txt file
            <input type="file" accept=".csv,.txt,text/csv,text/plain" className="mt-1 block text-sm" aria-label="Roster file"
              onChange={async event => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                try {
                  const text = await readText(file);
                  setRosterText(current => [current.trim(), text.trim()].filter(Boolean).join('\n'));
                } catch {
                  setError('Could not read that file.');
                } finally {
                  input.value = '';
                }
              }} />
          </label>
          <p aria-live="polite" className="font-semibold">{students.length} students found.</p>
          {students.length > 0 && (
            <div className="max-h-72 overflow-y-auto rounded-md border border-input">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-muted"><tr><th className="px-3 py-1.5">#</th><th className="px-3 py-1.5">Roll number</th><th className="px-3 py-1.5">Name</th></tr></thead>
                <tbody>
                  {students.map((student, index) => (
                    <tr key={student.roll_number} className="border-t">
                      <td className="px-3 py-1 text-muted-foreground">{index + 1}</td>
                      <td className="px-3 py-1 font-mono">{student.roll_number}</td>
                      <td className="px-3 py-1">{student.name || <span className="text-muted-foreground">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={() => void create()} disabled={busy}>{busy ? 'Creating…' : `Create link for ${students.length} students`}</Button>
            <Button variant="outline" onClick={() => setBatch(null)} disabled={busy}>Choose another batch</Button>
          </div>
        </div>
      )}

      {!batch && tests.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-heading text-lg font-semibold">College tests made</h2>
          <ul className="space-y-2">
            {tests.map(test => (
              <li key={test.id} className="rounded-xl border bg-white p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{test.title}</p>
                    <p className="text-muted-foreground">{test.batch} · {test.window} · {test.registered} of {test.student_count} registered</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setOpenTest(openTest === test.id ? null : test.id)}>
                    {openTest === test.id ? 'Hide' : test.past ? 'Details' : 'Link and latecomers'}
                  </Button>
                </div>
                {openTest === test.id && (
                  <div className="mt-4 grid gap-6 md:grid-cols-2">
                    <ShareBlock testId={test.id} title={test.title} />
                    {!test.past && <AddLatecomers testId={test.id} onAdded={() => void load()} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
