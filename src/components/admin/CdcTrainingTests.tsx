import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Calculator, CheckCircle2, GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CdcAptitude, CdcBatch, CdcTrainingGroup, CreatedCdcTrainingTest, createCdcTrainingTest, getCdcAptitude, listCdcTrainingGroups,
} from '@/services/adminQuestionBankService';
import { CdcAptitudeTest, aptitudePatternText } from './CdcAptitudeTest';
import { ScheduledAptitudeTests } from './ScheduledAptitudeTests';
import type { ScheduledAptitudeTest } from '@/services/adminQuestionBankService';
import { parseRollNumbers, readText, rollColumn } from '@/utils/rollNumbers';
import { DEFAULT_TRAINING_YEAR, TRAINING_YEARS, trainingYearOf } from '@/utils/trainingYears';
import { JoinLinkCard } from './JoinLinkCard';

const fieldClass = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** "20 MCQ (20 marks) + 2 Coding (30 marks)", or "30 domain MCQ (30 marks) + 20 aptitude MCQ (20 marks)" */
function patternText(group: CdcTrainingGroup): string {
  const { pattern } = group;
  if (pattern.aptitude_questions) {
    return `${pattern.mcq_questions} domain MCQ (${pattern.mcq_marks} marks) + ${pattern.aptitude_questions} aptitude MCQ (${pattern.aptitude_marks} marks)`;
  }
  const mcq = `${pattern.mcq_questions} MCQ (${pattern.mcq_marks} marks)`;
  return pattern.practical_questions
    ? `${mcq} + ${pattern.practical_questions} ${pattern.practical_type} (${pattern.practical_marks} marks)`
    : mcq;
}

function bankText(group: CdcTrainingGroup): string {
  const { mcq, coding, sql } = group.question_counts;
  return [`${mcq} MCQs`, coding ? `${coding} coding` : '', sql ? `${sql} SQL` : ''].filter(Boolean).join(' · ');
}

/** CDC domain training: pick a training group, paste its roll numbers, schedule the group's test. */
export function CdcTrainingTests({ onBack, onCreated }: { onBack: () => void; onCreated: () => void }) {
  const [groups, setGroups] = useState<CdcTrainingGroup[] | null>(null);
  const [year, setYear] = useState(DEFAULT_TRAINING_YEAR);
  const [loadError, setLoadError] = useState('');
  const [group, setGroup] = useState<CdcTrainingGroup | null>(null);
  const [aptitude, setAptitude] = useState<{ aptitude: CdcAptitude; batches: CdcBatch[] } | null>(null);
  const [aptitudeError, setAptitudeError] = useState('');
  const [aptitudeOpen, setAptitudeOpen] = useState(false);
  const [aptitudeStart, setAptitudeStart] = useState<{ mode: 'edit' | 'duplicate'; test: ScheduledAptitudeTest } | undefined>();
  const [formKey, setFormKey] = useState(0);
  const [listKey, setListKey] = useState(0);
  const startAptitude = (start?: { mode: 'edit' | 'duplicate'; test: ScheduledAptitudeTest }) => {
    setAptitudeStart(start);
    setFormKey(key => key + 1);
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [rollText, setRollText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedCdcTrainingTest | null>(null);
  const requestId = useRef<string | null>(null);
  const [unchecked, setUnchecked] = useState<Set<string>>(() => new Set());
  const foundRolls = useMemo(() => parseRollNumbers(rollText), [rollText]);
  const rollNumbers = useMemo(() => foundRolls.filter(roll => !unchecked.has(roll)), [foundRolls, unchecked]);
  const toggleRoll = (roll: string, checked: boolean) => setUnchecked(current => {
    const next = new Set(current);
    if (checked) next.delete(roll); else next.add(roll);
    return next;
  });

  useEffect(() => {
    let live = true;
    listCdcTrainingGroups()
      .then(response => { if (live) setGroups(response.groups); })
      .catch(failure => { if (live) setLoadError(message(failure, 'Could not load the training groups.')); });
    getCdcAptitude()
      .then(response => { if (live) setAptitude(response); })
      .catch(failure => { if (live) setAptitudeError(message(failure, 'Could not load the aptitude test.')); });
    return () => { live = false; };
  }, []);

  const yearGroups = groups?.filter(item => trainingYearOf(item) === year);
  const yearBatches = aptitude?.batches.filter(batch => trainingYearOf(batch) === year) ?? [];
  // Editing or duplicating a test keeps its own batches, whatever year they are in.
  const formBatches = aptitude?.batches.filter(batch => trainingYearOf(batch) === year
    || aptitudeStart?.test.batches.includes(batch.name)) ?? [];

  const choose = (next: CdcTrainingGroup) => {
    setGroup(next);
    setTitle(`${next.name} domain test`);
    setError('');
    requestId.current = null;
  };

  const schedule = async () => {
    if (!group) return;
    setError('');
    if (!title.trim() || !date || !startTime || !endTime) return setError('Enter a test name, date, start time and end time.');
    if (!rollNumbers.length) return setError(foundRolls.length
      ? 'Tick at least one roll number.'
      : 'Paste the roll numbers of the students who take this test.');
    setBusy(true);
    try {
      requestId.current ??= crypto.randomUUID();
      setCreated(await createCdcTrainingTest({
        request_id: requestId.current, group: group.name, title: title.trim(),
        scheduled_date: date, start_time: startTime, end_time: endTime, roll_numbers: rollNumbers,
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
        <h2 className="text-2xl font-bold">Training test scheduled</h2>
        <p><strong>{created.title}</strong> is assigned to {created.assigned_count} students of {created.group}: {created.question_count} questions,
          {' '}{created.total_marks} marks, {created.duration_minutes} minutes. Students see it on their dashboard, or open it with this link.
          Their marks are not shown to them.</p>
        <JoinLinkCard testId={created.id} title={created.title} openRegistration={false} />
        <Button onClick={onCreated}>Back to assessments</Button>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" aria-label="Back"
          onClick={group ? () => setGroup(null) : aptitudeOpen ? () => setAptitudeOpen(false) : onBack}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-2xl font-bold">CDC Training{group ? `: ${group.name}` : aptitudeOpen && aptitude ? `: ${aptitude.aptitude.name}` : ''}</h1>
          <p className="text-sm text-muted-foreground">
            {group ? [`Year ${year}`, group.track].filter(Boolean).join(' · ')
              : aptitudeOpen && aptitude ? `Year ${year} · One aptitude test for any training batches you pick.`
              : 'Domain tests for each training group, and one aptitude test for any batches. Every student gets a random set of questions and options.'}
          </p>
        </div>
        {!group && !aptitudeOpen && (
          <label className="flex items-center gap-2 text-sm font-medium">Year
            <select value={year} onChange={event => setYear(Number(event.target.value))}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm">
              {TRAINING_YEARS.map(value => <option key={value} value={value}>Year {value}</option>)}
            </select>
          </label>
        )}
      </div>
      {loadError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{loadError}</p>}
      {aptitudeOpen && aptitude && (
        <div className="space-y-4">
          {aptitudeStart && (
            <p className="rounded-md bg-blue-50 p-2 text-sm">
              {aptitudeStart.mode === 'edit' ? `Editing “${aptitudeStart.test.title}”.` : `New test with the batches of “${aptitudeStart.test.title}”. Pick a date.`}
              {' '}<Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => startAptitude(undefined)}>Start a blank test instead</Button>
            </p>
          )}
          <CdcAptitudeTest key={formKey} aptitude={aptitude.aptitude} batches={formBatches} initial={aptitudeStart}
            onCancel={aptitudeStart ? () => startAptitude(undefined) : () => setAptitudeOpen(false)} onCreated={onCreated}
            onSaved={() => setListKey(key => key + 1)} />
          <ScheduledAptitudeTests refreshKey={listKey} onEdit={test => startAptitude({ mode: 'edit', test })}
            onDuplicate={test => startAptitude({ mode: 'duplicate', test })} />
        </div>
      )}
      {!group && !aptitudeOpen && (aptitude || aptitudeError) && (
        <button type="button" disabled={!aptitude} onClick={() => setAptitudeOpen(true)}
          className="w-full rounded-xl border border-amber-200 bg-amber-50/60 p-4 text-left transition-colors enabled:hover:border-amber-400 enabled:hover:bg-amber-50 disabled:cursor-not-allowed">
          <span className="flex items-center gap-2 font-semibold"><Calculator className="h-4 w-4 text-amber-700" aria-hidden="true" />{aptitude?.aptitude.name ?? 'Aptitude'}</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{aptitude ? `${aptitude.aptitude.track || 'Aptitude'} · ${yearBatches.length
            ? `for any batches: ${yearBatches.slice(0, 2).map(batch => batch.name).join(', ')}${yearBatches.length > 2 ? ', …' : ''} or all`
            : `no Year ${year} batches yet, paste roll numbers instead`}` : aptitudeError}</span>
          {aptitude && <>
            <span className="mt-3 block text-sm">{aptitude.aptitude.pattern.questions} MCQ ({aptitude.aptitude.pattern.total_marks} marks) · {aptitudePatternText(aptitude.aptitude)}</span>
            <span className="mt-1 block text-xs text-muted-foreground">Bank: {aptitude.aptitude.bank_questions} MCQs · {yearBatches.length} batches</span>
          </>}
        </button>
      )}
      {!group && !aptitudeOpen && !groups && !loadError && <p className="text-sm text-muted-foreground">Loading training groups…</p>}
      {!group && !aptitudeOpen && yearGroups && (yearGroups.length
        ? <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Training groups">
          {yearGroups.map(item => (
            <li key={item.name}>
              <button type="button" onClick={() => choose(item)}
                className="h-full w-full rounded-xl border border-ink-200 bg-white p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/50">
                <span className="flex items-center gap-2 font-semibold"><GraduationCap className="h-4 w-4 text-blue-700" aria-hidden="true" />{item.name}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{item.track}</span>
                <span className="mt-3 block text-sm">{patternText(item)}</span>
                <span className="mt-1 block text-xs text-muted-foreground">Bank: {bankText(item)}</span>
              </button>
            </li>
          ))}
        </ul>
        : <p className="text-sm text-muted-foreground">No domain tests for Year {year} yet: its question banks have not been added.</p>)}
      {group && (
        <div className="space-y-5 rounded-2xl border bg-card p-6 text-sm">
          <div className="rounded-lg bg-blue-50/60 p-3">
            <p className="font-semibold">{patternText(group)} · {group.pattern.total_marks} marks · {group.pattern.minutes} minutes</p>
            <p className="mt-1 text-muted-foreground">One timer for the whole test, no section timers. Questions are drawn at random from
              {' '}{bankText(group)}{group.pattern.aptitude_questions ? ' and the aptitude bank' : ''}{group.pattern.practical_type === 'Coding' ? '. Coding marks are split evenly across the test cases' : ''}.
              {' '}Students do not see their marks after they submit.</p>
          </div>
          <label className="block space-y-1">Test name<Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>Test date<Input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
            <label>Start time<Input required type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
            <label>End time<Input required type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
          </div>
          <label className="block space-y-1">Roll numbers of {group.name}
            <textarea className={`${fieldClass} min-h-32 font-mono`} value={rollText}
              placeholder="Paste the roll numbers: one per line, or separated by commas"
              onChange={event => setRollText(event.target.value)} />
          </label>
          <label className="block text-muted-foreground">Or load them from a .csv or .txt file (only the Roll Number column, or else the first column, is read)
            <input type="file" accept=".csv,.txt,text/csv,text/plain" className="mt-1 block text-sm" aria-label="Roll number file"
              onChange={async event => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                try {
                  const text = await readText(file);
                  setRollText(current => [current.trim(), rollColumn(text).trim()].filter(Boolean).join('\n'));
                } catch {
                  setError('Could not read that file.');
                } finally {
                  input.value = '';
                }
              }} />
          </label>
          <p aria-live="polite" className="font-semibold">
            {foundRolls.length} roll numbers found{foundRolls.length ? `, ${rollNumbers.length} selected` : ''}.
          </p>
          {foundRolls.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="sr-only">Students who take this test</legend>
              <div className="flex items-center gap-2 text-xs">
                <Button type="button" variant="outline" size="sm" onClick={() => setUnchecked(new Set())}>Select all</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setUnchecked(new Set(foundRolls))}>Clear all</Button>
                <span className="text-muted-foreground">Untick a student to leave them out of this test.</span>
              </div>
              <ul className="grid max-h-72 grid-cols-2 gap-x-4 gap-y-1 overflow-y-auto rounded-md border border-input p-3 font-mono sm:grid-cols-3 lg:grid-cols-4">
                {foundRolls.map(roll => (
                  <li key={roll}>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" className="h-4 w-4 accent-blue-700" checked={!unchecked.has(roll)}
                        onChange={event => toggleRoll(roll, event.target.checked)} />
                      {roll}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={() => void schedule()} disabled={busy}>{busy ? 'Scheduling…' : `Schedule for ${rollNumbers.length} students`}</Button>
            <Button variant="outline" onClick={() => setGroup(null)} disabled={busy}>Choose another group</Button>
          </div>
        </div>
      )}
    </section>
  );
}
