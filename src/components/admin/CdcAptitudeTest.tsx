import { useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CdcAptitude, CdcBatch, CreatedCdcAptitudeTest, createCdcAptitudeTest,
} from '@/services/adminQuestionBankService';
import { parseRollNumbers } from '@/utils/rollNumbers';
import { JoinLinkCard } from './JoinLinkCard';

const fieldClass = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** "4 from each of 12 topics + 2 random" */
export function aptitudePatternText(aptitude: CdcAptitude): string {
  const { pattern } = aptitude;
  const base = `${pattern.per_topic} from each of ${pattern.topics.length} topics`;
  return pattern.extra ? `${base} + ${pattern.extra} random` : base;
}

/** Schedule the CDC aptitude test for whole training batches (several or all), plus any pasted roll numbers. */
export function CdcAptitudeTest({ aptitude, batches, onCancel, onCreated }: {
  aptitude: CdcAptitude; batches: CdcBatch[]; onCancel: () => void; onCreated: () => void;
}) {
  const [title, setTitle] = useState(`${aptitude.name} test`);
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [rollText, setRollText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedCdcAptitudeTest | null>(null);
  const requestId = useRef<string | null>(null);
  const extraRolls = useMemo(() => parseRollNumbers(rollText), [rollText]);
  const selectable = batches.filter(batch => batch.student_count > 0);
  const chosenBatches = batches.filter(batch => chosen.has(batch.name));
  const batchStudents = chosenBatches.reduce((sum, batch) => sum + batch.student_count, 0);
  const allChosen = selectable.length > 0 && selectable.every(batch => chosen.has(batch.name));
  const { pattern } = aptitude;

  const toggle = (name: string, checked: boolean) => setChosen(current => {
    const next = new Set(current);
    if (checked) next.add(name); else next.delete(name);
    return next;
  });

  const schedule = async () => {
    setError('');
    if (!title.trim() || !date || !startTime || !endTime) return setError('Enter a test name, date, start time and end time.');
    if (!chosenBatches.length && !extraRolls.length) return setError('Choose at least one batch, or paste roll numbers.');
    setBusy(true);
    try {
      requestId.current ??= crypto.randomUUID();
      setCreated(await createCdcAptitudeTest({
        request_id: requestId.current, title: title.trim(), scheduled_date: date, start_time: startTime,
        end_time: endTime, batches: chosenBatches.map(batch => batch.name), roll_numbers: extraRolls,
      }));
    } catch (failure) {
      setError(message(failure, 'Could not schedule the test.'));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <section role="status" className="mx-auto max-w-2xl space-y-4 rounded-2xl border bg-card p-8 text-card-foreground">
        <CheckCircle2 className="h-8 w-8 text-emerald-600" aria-hidden="true" />
        <h2 className="text-2xl font-bold">Aptitude test scheduled</h2>
        <p><strong>{created.title}</strong> is assigned to {created.assigned_count} students
          {created.batches.length ? ` of ${created.batches.join(', ')}` : ''}: {created.question_count} questions,
          {' '}{created.total_marks} marks, {created.duration_minutes} minutes. Students see it on their dashboard, or open it with this link.
          Their marks are not shown to them.</p>
        <JoinLinkCard testId={created.id} title={created.title} openRegistration={false} />
        <Button onClick={onCreated}>Back to assessments</Button>
      </section>
    );
  }

  return (
    <div className="space-y-5 rounded-2xl border bg-card p-6 text-sm">
      <div className="rounded-lg bg-amber-50/70 p-3">
        <p className="font-semibold">{pattern.questions} MCQ · {pattern.total_marks} marks · {pattern.minutes} minutes</p>
        <p className="mt-1 text-muted-foreground">Every student gets {aptitudePatternText(aptitude)} from a bank of {aptitude.bank_questions} questions,
          {' '}with questions and options shuffled. One timer for the whole test. Students do not see their marks after they submit.</p>
        <p className="mt-1 text-xs text-muted-foreground">Topics: {pattern.topics.join(', ')}</p>
      </div>
      <label className="block space-y-1">Test name<Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Test date<Input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        <label>Start time<Input required type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
        <label>End time<Input required type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
      </div>
      <fieldset className="space-y-2">
        <legend className="font-medium">Batches</legend>
        <div className="flex items-center gap-2 text-xs">
          <Button type="button" variant="outline" size="sm" disabled={!selectable.length}
            onClick={() => setChosen(allChosen ? new Set() : new Set(selectable.map(batch => batch.name)))}>
            {allChosen ? 'Clear all' : 'Select all batches'}
          </Button>
          <span className="text-muted-foreground">Tick one batch, several, or all of them.</span>
        </div>
        {batches.length
          ? <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {batches.map(batch => (
              <li key={batch.name}>
                <label className={`flex cursor-pointer items-center gap-2 rounded-md border p-2 ${chosen.has(batch.name) ? 'border-blue-400 bg-blue-50' : 'border-input'}`}>
                  <input type="checkbox" className="h-4 w-4 accent-blue-700" checked={chosen.has(batch.name)}
                    disabled={!batch.student_count} onChange={event => toggle(batch.name, event.target.checked)} />
                  <span className="font-medium">{batch.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{batch.student_count}</span>
                </label>
              </li>
            ))}
          </ul>
          : <p className="text-muted-foreground">No training batches are installed. Paste roll numbers below instead.</p>}
      </fieldset>
      <label className="block space-y-1">More roll numbers (optional)
        <textarea className={`${fieldClass} min-h-20 font-mono`} value={rollText}
          placeholder="Students outside the ticked batches: one per line, or separated by commas"
          onChange={event => setRollText(event.target.value)} />
      </label>
      <p aria-live="polite" className="font-semibold">
        {chosenBatches.length} batches ({batchStudents} students){extraRolls.length ? ` + ${extraRolls.length} pasted roll numbers` : ''}.
      </p>
      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={() => void schedule()} disabled={busy}>{busy ? 'Scheduling…' : 'Schedule aptitude test'}</Button>
        <Button variant="outline" onClick={onCancel} disabled={busy}>Back</Button>
      </div>
    </div>
  );
}
