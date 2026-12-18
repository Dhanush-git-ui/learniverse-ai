import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Download, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { AdminAssessment } from '../../types/adminAssessment';
import {
  downloadResultsWorkbook, fetchAbsentStudents, fetchFlaggedAttempts, fetchLiveCounts, resumeAttempt,
  type AbsentStudent, type FlaggedAttempt, type LiveCounts,
} from '../../services/examDayService';
import { AttemptReview } from './AttemptReview';
import { ViolationReasons } from './ViolationReasons';

const COUNTS_EVERY_MS = 30_000;

/** Live counts for the tests that are running now: one small request for all of them, every 30 s while the page is visible. */
export function useLiveCounts(testIds: string[]) {
  const key = testIds.join(',');
  const [counts, setCounts] = useState<Record<string, LiveCounts>>({});
  const refresh = useCallback(async () => {
    if (!key || document.visibilityState === 'hidden') return;
    try {
      setCounts((await fetchLiveCounts(key.split(','))).counts ?? {});
    } catch {
      // Counts are a convenience: keep the last ones and try again on the next tick.
    }
  }, [key]);
  useEffect(() => {
    if (!key) {
      setCounts({});
      return;
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), COUNTS_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key, refresh]);
  return { counts, refresh };
}

/** "Joined 120/300 · Writing 100 · Submitted 20 · Flagged 3 · Not started 180", with the flagged and absent numbers clickable. */
export function LiveCountsLine({ counts, onFlagged, onAbsent }: {
  counts: LiveCounts; onFlagged: () => void; onAbsent: () => void;
}) {
  return (
    <p aria-label="Live counts" className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
      <span>Joined <b>{counts.joined}</b>/{counts.assigned}</span>
      <span aria-hidden>·</span>
      <span className="text-emerald-800">Writing <b>{counts.writing}</b></span>
      <span aria-hidden>·</span>
      <span>Submitted <b>{counts.submitted}</b></span>
      <span aria-hidden>·</span>
      <button type="button" onClick={onFlagged}
        className={`underline-offset-2 hover:underline ${counts.flagged ? 'font-semibold text-red-700' : 'text-muted-foreground'}`}>
        Flagged {counts.flagged}
      </button>
      <span aria-hidden>·</span>
      <button type="button" onClick={onAbsent}
        className={`underline-offset-2 hover:underline ${counts.not_started ? 'text-amber-800' : 'text-muted-foreground'}`}>
        Not started {counts.not_started}
      </button>
    </p>
  );
}

const STATUS_LABELS: Record<string, string> = {
  started: 'Writing', completed: 'Submitted', auto_submitted: 'Auto-submitted', disqualified: 'Disqualified',
};

const istTime = (at: string) => {
  const moment = new Date(at);
  return !at || Number.isNaN(moment.getTime()) ? '' : moment.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false,
  });
};

/** Every attempt flagged at strike 3 or closed for violations, with Clear, Cancel, Mark zero and Resume. */
export function FlaggedReviewDialog({ test, onClose }: { test: AdminAssessment; onClose: () => void }) {
  const [items, setItems] = useState<FlaggedAttempt[] | null>(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setItems((await fetchFlaggedAttempts(test.id)).items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the flagged attempts.');
    }
  }, [test.id]);
  useEffect(() => { void load(); }, [load]);

  const resume = async (item: FlaggedAttempt) => {
    const answer = window.prompt(
      `${item.roll_number}: let this student carry on from their saved answers?\n\n`
      + 'Minutes to give (leave blank for the time they had left, at least 5). Their strikes start again from zero.', '');
    if (answer === null) return;
    const minutes = answer.trim() ? Number(answer.trim()) : null;
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 480)) {
      setError('Enter whole minutes from 1 to 480, or leave it blank.');
      return;
    }
    const reason = window.prompt('Reason (kept in the activity log):', '');
    if (reason === null) return;
    setBusy(item.session_id);
    setError('');
    try {
      const result = await resumeAttempt(test.id, item.session_id, minutes, reason.trim().slice(0, 500));
      setFeedback(`${item.roll_number} can carry on for ${result.minutes} min. Ask them to reopen the test link.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reopen the attempt.');
    } finally {
      setBusy('');
    }
  };

  const waiting = items?.filter(item => item.review === 'flagged').length ?? 0;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Flagged attempts · {test.title}</DialogTitle>
          <DialogDescription>
            {items === null ? 'Loading…' : `${waiting} waiting for a decision, ${items.length} in all. `}
            Resume lets a student carry on from their saved answers with the time they had left.
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end">
          <Button variant="outline" size="sm" className="gap-1" onClick={() => void load()}><RotateCw className="h-3.5 w-3.5" />Refresh</Button>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {feedback && <p role="status" className="text-sm text-emerald-800">{feedback}</p>}
        {items?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No attempt has been flagged.</p>}
        <ul className="divide-y rounded-md border">
          {items?.map(item => {
            const reviewable = ['flagged', 'cleared', 'cancelled', 'zeroed'].includes(item.review);
            return (
              <li key={item.session_id} className="grid gap-2 p-3 sm:grid-cols-[1fr_auto]">
                <div>
                  <p className="font-medium">{item.roll_number} <span className="font-normal text-muted-foreground">{item.name}</span></p>
                  <p className="text-xs text-muted-foreground">
                    {STATUS_LABELS[item.status] ?? item.status} · {item.violations} strike{item.violations === 1 ? '' : 's'}
                    {item.total_marks !== null ? ` · ${item.total_marks} marks` : ''}
                    {item.started_at ? ` · started ${istTime(item.started_at)} IST` : ''}
                  </p>
                  <ViolationReasons log={item.violation_log} />
                </div>
                <div className="flex flex-col items-start gap-1 sm:items-end">
                  {reviewable ? (
                    <AttemptReview testId={test.id} sessionId={item.session_id} student={item.roll_number} state={item.review}
                      finished={item.finished} onChanged={() => void load()} />
                  ) : (
                    <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${item.review === 'resumed'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>
                      {item.review === 'resumed' ? 'Resumed' : 'Disqualified at the strike limit'}
                    </span>
                  )}
                  {item.finished && (
                    <Button variant="outline" size="sm" disabled={busy === item.session_id} onClick={() => void resume(item)}>
                      Resume attempt
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

const csvCell = (value: string) => {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Picked students with no attempt yet, by batch and department, for invigilators to chase. */
export function AbsentStudentsDialog({ test, onClose }: { test: AdminAssessment; onClose: () => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchAbsentStudents>> | null>(null);
  const [error, setError] = useState('');
  const [batch, setBatch] = useState('');
  const [feedback, setFeedback] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await fetchAbsentStudents(test.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the absent list.');
    }
  }, [test.id]);
  useEffect(() => { void load(); }, [load]);

  const batches = useMemo(() => [...new Set(data?.students.map(s => s.batch) ?? [])].sort(), [data]);
  const shown: AbsentStudent[] = (data?.students ?? []).filter(s => !batch || s.batch === batch);

  const copyRolls = async () => {
    try {
      await navigator.clipboard.writeText(shown.map(s => s.roll_number).join('\n'));
      setFeedback(`${shown.length} roll numbers copied.`);
    } catch {
      setFeedback('Could not copy. Download the CSV instead.');
    }
  };
  const downloadCsv = () => {
    const rows = [['Roll Number', 'Name', 'Batch', 'Department', 'Section'],
      ...shown.map(s => [s.roll_number, s.name, s.batch, s.department, s.section])];
    const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(row => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${test.title.replace(/[^\w -]+/g, '_')} - not started${batch ? ` - ${batch}` : ''}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Not started · {test.title}</DialogTitle>
          <DialogDescription>
            {data ? `${data.absent} of ${data.assigned} picked students have not started`
              + (data.minutes_since_start !== null ? `, ${data.minutes_since_start} min after the test opened.` : '. The test has not opened yet.')
              : 'Loading…'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm">Batch{' '}
            <select aria-label="Batch" className="ml-1 rounded-md border bg-background px-2 py-1 text-sm" value={batch}
              onChange={event => setBatch(event.target.value)}>
              <option value="">All ({data?.students.length ?? 0})</option>
              {batches.map(name => <option key={name} value={name}>{name} ({data?.students.filter(s => s.batch === name).length})</option>)}
            </select>
          </label>
          <div className="ml-auto flex gap-1">
            <Button variant="outline" size="sm" className="gap-1" onClick={() => void load()}><RotateCw className="h-3.5 w-3.5" />Refresh</Button>
            <Button variant="outline" size="sm" className="gap-1" disabled={!shown.length} onClick={() => void copyRolls()}><Copy className="h-3.5 w-3.5" />Copy roll numbers</Button>
            <Button variant="outline" size="sm" className="gap-1" disabled={!shown.length} onClick={downloadCsv}><Download className="h-3.5 w-3.5" />CSV</Button>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
        <table className="w-full text-left text-sm">
          <thead className="border-b text-xs text-muted-foreground"><tr>
            <th scope="col" className="py-2 pr-3 font-medium">Roll number</th>
            <th scope="col" className="py-2 pr-3 font-medium">Name</th>
            <th scope="col" className="py-2 pr-3 font-medium">Batch</th>
            <th scope="col" className="py-2 pr-3 font-medium">Department</th>
          </tr></thead>
          <tbody className="divide-y">
            {data && !shown.length && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">Everyone has started.</td></tr>}
            {shown.map(s => (
              <tr key={s.roll_number}>
                <td className="py-1.5 pr-3 font-mono text-xs">{s.roll_number}</td>
                <td className="py-1.5 pr-3">{s.name}</td>
                <td className="py-1.5 pr-3">{s.batch}</td>
                <td className="py-1.5 pr-3">{s.department}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}

/** Downloads the results workbook and reports how it went. */
export async function downloadResults(test: AdminAssessment, report: (message: string) => void) {
  report('Preparing the results workbook…');
  try {
    await downloadResultsWorkbook(test.id, test.title);
    report(`Results of ${test.title} downloaded.`);
  } catch (cause) {
    report(cause instanceof Error ? cause.message : 'Could not download the results.');
  }
}
