import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CdcAptitude, CdcBatch, CdcBatchStudent, CdcClash, CdcReadiness, CreatedCdcAptitudeTest, ScheduledAptitudeTest,
  checkCdcAptitudeClashes, checkCdcAptitudeReadiness, createCdcAptitudeTest, editScheduledAptitudeTest, getCdcBatchStudents,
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

const csvCell = (value: string) => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

function downloadRoster(rows: Array<CdcBatchStudent & { batch: string }>, fileName: string) {
  const lines = [['Roll Number', 'Student Name', 'Branch', 'Batch'], ...rows.map(row => [row.roll_number, row.name, row.branch, row.batch])];
  const blob = new Blob(['\ufeff' + lines.map(line => line.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(link.href);
}

/** The domain a training batch belongs to, for grouping the picker: AIML n, CDS n, software (SW n, FSD) or core. */
function domainOf(name: string): string {
  const prefix = name.trim().replace(/\s*\d+$/, '').toUpperCase();
  if (prefix === 'AIML') return 'AIML';
  if (prefix === 'CDS') return 'CDS';
  if (prefix === 'SW' || prefix === 'FSD') return 'Software';
  if (['DES', 'ES', 'EV', 'VLSI'].includes(prefix)) return 'Core';
  return 'Other';
}

const DOMAIN_ORDER = ['AIML', 'CDS', 'Software', 'Core', 'Other'];

/** "19 Dec 2026, 1:00 PM to 2:00 PM" from the form's date and 24-hour times. */
function windowText(date: string, start: string, end: string): string {
  const clock = (value: string) => {
    const [hours, minutes] = value.split(':').map(Number);
    return `${((hours + 11) % 12) + 1}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
  };
  const day = new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${day}, ${clock(start)} to ${clock(end)}`;
}

/** Schedule the CDC aptitude test for whole training batches (several or all), plus any pasted roll numbers. */
export function CdcAptitudeTest({ aptitude, batches, onCancel, onCreated, initial, onSaved }: {
  aptitude: CdcAptitude; batches: CdcBatch[]; onCancel: () => void; onCreated: () => void;
  /** Edit a scheduled test before it starts, or start a new one from a past test's batches. */
  initial?: { mode: 'edit' | 'duplicate'; test: ScheduledAptitudeTest };
  onSaved?: () => void;
}) {
  const editing = initial?.mode === 'edit' ? initial.test : null;
  const [title, setTitle] = useState(initial ? (editing ? initial.test.title : `${initial.test.title} (copy)`) : `${aptitude.name} test`);
  const [date, setDate] = useState(editing?.scheduled_date ?? '');
  const [startTime, setStartTime] = useState(initial?.test.start_time ?? '');
  const [endTime, setEndTime] = useState(initial?.test.end_time ?? '');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(initial?.test.batches ?? []));
  const [rollText, setRollText] = useState(initial?.test.roll_numbers.join('\n') ?? '');
  const [saved, setSaved] = useState<{ assigned_count: number } | null>(null);
  const [readiness, setReadiness] = useState<CdcReadiness | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedCdcAptitudeTest | null>(null);
  const requestId = useRef<string | null>(null);
  const [rosters, setRosters] = useState<Record<string, CdcBatchStudent[] | 'loading' | 'error'>>({});
  const [leftOut, setLeftOut] = useState<Set<string>>(() => new Set(initial?.test.exclude_roll_numbers ?? []));
  const [search, setSearch] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [clashState, setClashState] = useState<CdcClash[] | 'checking' | 'failed'>('checking');
  const extraRolls = useMemo(() => parseRollNumbers(rollText), [rollText]);
  const selectable = batches.filter(batch => batch.student_count > 0);
  const chosenBatches = useMemo(() => batches.filter(batch => chosen.has(batch.name)), [batches, chosen]);
  const rosterRows = useMemo(() => {
    const seen = new Set<string>();
    return chosenBatches.flatMap(batch => {
      const roster = rosters[batch.name];
      return Array.isArray(roster) ? roster.filter(student => !seen.has(student.roll_number) && seen.add(student.roll_number))
        .map(student => ({ ...student, batch: batch.name })) : [];
    });
  }, [chosenBatches, rosters]);
  const query = search.trim().toLowerCase();
  const shownRows = query
    ? rosterRows.filter(row => [row.roll_number, row.name, row.branch, row.batch].some(value => value.toLowerCase().includes(query)))
    : rosterRows;
  const domains = useMemo(() => {
    const grouped = new Map<string, CdcBatch[]>();
    for (const batch of batches) grouped.set(domainOf(batch.name), [...(grouped.get(domainOf(batch.name)) ?? []), batch]);
    return DOMAIN_ORDER.filter(name => grouped.has(name)).map(name => ({ name, batches: grouped.get(name)! }));
  }, [batches]);
  const flagged = useMemo(() => new Set(readiness?.no_attempt_yet.map(row => row.roll_number) ?? []), [readiness]);
  const takingRows = rosterRows.filter(row => !leftOut.has(row.roll_number));
  const excluded = rosterRows.filter(row => leftOut.has(row.roll_number)).map(row => row.roll_number);
  // Saved exclusions (from Edit or Duplicate) are sent even while a roster is still loading or failed to
  // load: the server only drops roll numbers that are in a chosen batch. Rolls known to sit only in
  // unticked batches are left out of the request.
  const loadedRolls = new Set(Object.values(rosters).flatMap(rows => (Array.isArray(rows) ? rows.map(row => row.roll_number) : [])));
  const excludedToSend = [...new Set([...excluded, ...[...leftOut].filter(roll => !loadedRolls.has(roll))])];
  const batchStudents = chosenBatches.reduce((sum, batch) => sum + batch.student_count, 0) - excluded.length;
  const rosterLoading = chosenBatches.some(batch => rosters[batch.name] === 'loading' || rosters[batch.name] === undefined);
  const rosterFailed = chosenBatches.filter(batch => rosters[batch.name] === 'error').map(batch => batch.name);

  useEffect(() => {
    for (const batch of chosenBatches) {
      if (rosters[batch.name] !== undefined) continue;
      setRosters(current => ({ ...current, [batch.name]: 'loading' }));
      getCdcBatchStudents(batch.name)
        .then(response => setRosters(current => ({ ...current, [batch.name]: response.students })))
        .catch(() => setRosters(current => ({ ...current, [batch.name]: 'error' })));
    }
  }, [chosenBatches, rosters]);

  // Who to chase before the test: pasted roll numbers in no roster, students with no test attempt yet.
  const pickKey = JSON.stringify([chosenBatches.map(batch => batch.name), extraRolls, [...leftOut].sort()]);
  // The summary and clash check describe what was reviewed: any change closes them, and a late answer
  // for an earlier review is ignored, so Confirm always matches a fresh check.
  const clashCheck = useRef(0);
  const reviewedKey = JSON.stringify([pickKey, title.trim(), date, startTime, endTime]);
  useEffect(() => {
    clashCheck.current += 1;
    setReviewing(false);
  }, [reviewedKey]);
  useEffect(() => {
    const [names, rolls, out] = JSON.parse(pickKey) as [string[], string[], string[]];
    if (!names.length && !rolls.length) {
      setReadiness(null);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      checkCdcAptitudeReadiness({ batches: names, roll_numbers: rolls, ...(out.length ? { exclude_roll_numbers: out } : {}) })
        .then(response => { if (live) setReadiness(response); })
        .catch(() => { if (live) setReadiness(null); });
    }, 400);
    return () => { live = false; window.clearTimeout(timer); };
  }, [pickKey]);

  const toggleStudent = (roll: string, taking: boolean) => setLeftOut(current => {
    const next = new Set(current);
    if (taking) next.delete(roll); else next.add(roll);
    return next;
  });
  // Select all / Clear act on the students the search shows.
  const setShown = (taking: boolean) => setLeftOut(current => {
    const next = new Set(current);
    for (const row of shownRows) {
      if (taking) next.delete(row.roll_number); else next.add(row.roll_number);
    }
    return next;
  });
  const audience = () => ({
    scheduled_date: date, start_time: startTime, end_time: endTime, batches: chosenBatches.map(batch => batch.name),
    roll_numbers: extraRolls, ...(excludedToSend.length ? { exclude_roll_numbers: excludedToSend } : {}),
  });
  const allChosen = selectable.length > 0 && selectable.every(batch => chosen.has(batch.name));
  const { pattern } = aptitude;

  const toggle = (names: string[], checked: boolean) => setChosen(current => {
    const next = new Set(current);
    for (const name of names) {
      if (checked) next.add(name); else next.delete(name);
    }
    return next;
  });

  const review = () => {
    setError('');
    if (!title.trim() || !date || !startTime || !endTime) return setError('Enter a test name, date, start time and end time.');
    if (endTime <= startTime) return setError('The end time must be after the start time.');
    if (!chosenBatches.length && !extraRolls.length) return setError('Choose at least one batch, or paste roll numbers.');
    if (!batchStudents && !extraRolls.length) return setError('Every student is left out. Tick at least one student.');
    const check = ++clashCheck.current;
    setReviewing(true);
    setClashState('checking');
    checkCdcAptitudeClashes(audience(), editing?.id)
      .then(response => { if (check === clashCheck.current) setClashState(response.clashes); })
      .catch(() => { if (check === clashCheck.current) setClashState('failed'); });
  };

  const schedule = async () => {
    setError('');
    setBusy(true);
    try {
      if (editing) {
        setSaved(await editScheduledAptitudeTest(editing.id, { title: title.trim(), ...audience() }));
        onSaved?.();
        return;
      }
      requestId.current ??= crypto.randomUUID();
      setCreated(await createCdcAptitudeTest({ request_id: requestId.current, title: title.trim(), ...audience() }));
      onSaved?.();
    } catch (failure) {
      setError(message(failure, 'Could not schedule the test.'));
    } finally {
      setBusy(false);
    }
  };

  if (saved) {
    return (
      <section role="status" className="mx-auto max-w-2xl space-y-4 rounded-2xl border bg-card p-8 text-card-foreground">
        <CheckCircle2 className="h-8 w-8 text-emerald-600" aria-hidden="true" />
        <h2 className="text-2xl font-bold">Aptitude test updated</h2>
        <p><strong>{title.trim()}</strong> is now {windowText(date, startTime, endTime)}, for {saved.assigned_count} students.</p>
        <Button onClick={onCancel}>Done</Button>
      </section>
    );
  }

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
          ? <div className="space-y-3">
            {domains.map(domain => {
              const open = domain.batches.filter(batch => batch.student_count > 0);
              const ticked = open.filter(batch => chosen.has(batch.name)).length;
              return (
                <div key={domain.name} className="rounded-lg border border-input p-3">
                  <label className="mb-2 flex cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" className="h-4 w-4 accent-blue-700" aria-label={`All ${domain.name} batches`}
                      disabled={!open.length} checked={open.length > 0 && ticked === open.length}
                      ref={element => { if (element) element.indeterminate = ticked > 0 && ticked < open.length; }}
                      onChange={event => toggle(open.map(batch => batch.name), event.target.checked)} />
                    {domain.name}
                    <span className="text-xs font-normal text-muted-foreground">{domain.batches.reduce((sum, batch) => sum + batch.student_count, 0)} students</span>
                  </label>
                  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {domain.batches.map(batch => (
                      <li key={batch.name}>
                        <label className={`flex cursor-pointer items-center gap-2 rounded-md border p-2 ${chosen.has(batch.name) ? 'border-blue-400 bg-blue-50' : 'border-input'}`}>
                          <input type="checkbox" className="h-4 w-4 accent-blue-700" checked={chosen.has(batch.name)}
                            disabled={!batch.student_count} onChange={event => toggle([batch.name], event.target.checked)} />
                          <span className="font-medium">{batch.name}</span>
                          <span className="ml-auto text-xs text-muted-foreground">{batch.student_count}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          : <p className="text-muted-foreground">No training batches are installed. Paste roll numbers below instead.</p>}
      </fieldset>
      {chosenBatches.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="font-medium">Students in the ticked batches</legend>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button type="button" variant="outline" size="sm" disabled={!rosterRows.length}
              onClick={() => downloadRoster(takingRows, `${chosenBatches.map(batch => batch.name).join(', ')} - roster.csv`)}>
              <Download className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Download roster (.csv)
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!shownRows.length} onClick={() => setShown(true)}>Select all</Button>
            <Button type="button" variant="outline" size="sm" disabled={!shownRows.length} onClick={() => setShown(false)}>Clear</Button>
            <span className="text-muted-foreground">Untick a student to leave them out of this test.{query ? ' Select all and Clear apply to the students shown.' : ''}</span>
          </div>
          {rosterRows.length > 0 && (
            <Input type="search" aria-label="Search the roster" placeholder="Search by roll number, name, branch or batch"
              value={search} onChange={event => setSearch(event.target.value)} />
          )}
          {query && <p className="text-xs text-muted-foreground">{shownRows.length} of {rosterRows.length} students match.</p>}
          {rosterLoading && <p className="text-muted-foreground">Loading the roster…</p>}
          {rosterFailed.length > 0 && <p role="alert" className="text-destructive">Could not load the roster of {rosterFailed.join(', ')}. Its students are still assigned.</p>}
          {rosterRows.length > 0 && (
            <div className="max-h-80 overflow-y-auto rounded-md border border-input">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted">
                  <tr><th className="w-8 p-2"><span className="sr-only">Takes the test</span></th><th className="p-2">Roll number</th>
                    <th className="p-2">Name</th><th className="p-2">Branch</th><th className="p-2">Batch</th></tr>
                </thead>
                <tbody>
                  {shownRows.map(row => (
                    <tr key={row.roll_number} className={`border-t ${leftOut.has(row.roll_number) ? 'text-muted-foreground line-through' : ''}`}>
                      <td className="p-2"><input type="checkbox" className="h-4 w-4 accent-blue-700" aria-label={row.roll_number}
                        checked={!leftOut.has(row.roll_number)} onChange={event => toggleStudent(row.roll_number, event.target.checked)} /></td>
                      <td className="p-2 font-mono">{row.roll_number}</td>
                      <td className="p-2">{row.name || '—'}
                        {flagged.has(row.roll_number) && !leftOut.has(row.roll_number) && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">No test attempt yet</span>)}</td>
                      <td className="p-2">{row.branch || '—'}</td>
                      <td className="p-2">{row.batch}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </fieldset>
      )}
      <label className="block space-y-1">More roll numbers (optional)
        <textarea className={`${fieldClass} min-h-20 font-mono`} value={rollText}
          placeholder="Students outside the ticked batches: one per line, or separated by commas"
          onChange={event => setRollText(event.target.value)} />
      </label>
      <p aria-live="polite" className="font-semibold">
        {chosenBatches.length} batches ({batchStudents} students{excluded.length ? `, ${excluded.length} left out` : ''}){extraRolls.length ? ` + ${extraRolls.length} pasted roll numbers` : ''}.
      </p>
      {readiness && (readiness.not_in_roster.length > 0 || readiness.no_attempt_yet.length > 0) && (
        <div aria-label="Students to chase" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" aria-hidden="true" />Students to chase before the test</p>
          {readiness.not_in_roster.length > 0 && (
            <p>Not in any batch roster ({readiness.not_in_roster.length}): <span className="font-mono">{readiness.not_in_roster.join(', ')}</span></p>
          )}
          {readiness.no_attempt_yet.length > 0 && (
            <p>{readiness.no_attempt_yet.length} of {readiness.checked} have no Learniverse test attempt yet, so they may never have signed in.
              {' '}They are marked in the list above.
              <Button type="button" variant="link" size="sm" className="h-auto p-0 pl-1 text-amber-900 underline"
                onClick={() => downloadRoster(readiness.no_attempt_yet.map(row => ({ ...row, branch: '' })), 'students to chase.csv')}>
                Download them (.csv)
              </Button>
            </p>
          )}
        </div>
      )}
      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-destructive">{error}</p>}
      {reviewing ? (
        <section aria-label="Check before scheduling" className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/60 p-4">
          <p className="font-semibold">Check before scheduling</p>
          <p data-testid="schedule-summary">
            <strong>{title.trim()}</strong>: {[chosenBatches.map(batch => batch.name).join(', '),
              `${batchStudents + extraRolls.length} students`, windowText(date, startTime, endTime)].filter(Boolean).join(' · ')}
          </p>
          <p className="text-muted-foreground">
            {pattern.questions} questions, {pattern.minutes} minutes{excluded.length ? ` · ${excluded.length} left out` : ''}
            {extraRolls.length ? ` · ${extraRolls.length} pasted roll numbers` : ''}
          </p>
          {clashState === 'checking' && <p className="text-muted-foreground">Checking for other tests at the same time…</p>}
          {clashState === 'failed' && <p className="text-muted-foreground">Could not check for other tests at the same time.</p>}
          {Array.isArray(clashState) && (clashState.length
            ? <div role="alert" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
              <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" aria-hidden="true" />
                Some of these students already have a test at this time. You can still schedule.</p>
              <ul className="list-disc pl-5">
                {clashState.map(clash => (
                  <li key={clash.test_id}>{clash.title} ({clash.starts_at} to {clash.ends_at}): {clash.student_count} students
                    {clash.student_count <= clash.roll_numbers.length ? `: ${clash.roll_numbers.join(', ')}` : `, such as ${clash.roll_numbers.slice(0, 5).join(', ')}`}</li>
                ))}
              </ul>
            </div>
            : <p className="text-emerald-700">No picked student has another test at this time.</p>)}
          <div className="flex gap-2">
            <Button onClick={() => void schedule()} disabled={busy}>{busy ? 'Saving…' : editing ? 'Confirm changes' : 'Confirm and schedule'}</Button>
            <Button variant="outline" onClick={() => setReviewing(false)} disabled={busy}>Edit</Button>
          </div>
        </section>
      ) : (
        <div className="flex gap-2">
          <Button onClick={review}>{editing ? 'Review changes' : 'Review and schedule'}</Button>
          <Button variant="outline" onClick={onCancel}>Back</Button>
        </div>
      )}
    </div>
  );
}
