import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, RotateCcw, Search, Trash2, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  editTestStudent, grantRetake, listTestStudents, removeTestStudents, revokeRetake, setTestStudents,
  type TestStudent,
} from '../../services/adminQuestionBankService';
import type { AdminAssessment } from '../../types/adminAssessment';
import { pickChanges } from '../../utils/adminAssessment';
import { StudentPicker, type KnownStudent } from './StudentPicker';

const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export const STUDENT_STATUS_LABELS: Record<TestStudent['status'], string> = {
  not_started: 'Not started', in_progress: 'Writing', completed: 'Submitted',
  auto_submitted: 'Auto-submitted', disqualified: 'Disqualified',
};
const FINISHED = new Set<TestStudent['status']>(['completed', 'auto_submitted', 'disqualified']);

type Edit = { key: string; academic_year: string; department: string; section: string; full_name: string; email: string; registered: boolean };

/** Spreadsheet programs must not read typed text as a formula. */
const cell = (value: unknown) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** A test's students: who is on it, how far they got, and the changes an admin can make. */
export function TestStudentsDialog({ test, onClose, onChanged }: {
  test: AdminAssessment; onClose: () => void; onChanged: (message: string) => void;
}) {
  const [students, setStudents] = useState<TestStudent[] | null>(null);
  const [maxMarks, setMaxMarks] = useState(0);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // While choosing students: the ticked list, starting from who is on the test now.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [editing, setEditing] = useState<Edit | null>(null);
  const [retakeFor, setRetakeFor] = useState<TestStudent | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const readOnly = test.status === 'Archived';
  const openLink = !!test.openRegistration;

  const load = useCallback(async () => {
    try {
      const result = await listTestStudents(test.id);
      setStudents(result.students);
      setMaxMarks(result.max_marks);
      setSelected(new Set());
    } catch (cause) {
      setError(errorText(cause, 'Could not load the students.'));
    }
  }, [test.id]);
  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (students ?? []).filter(student => !needle || [student.roll_number, student.name, student.email,
      student.department, student.section].some(value => value.toLowerCase().includes(needle)));
  }, [students, search]);
  const counts = useMemo(() => (students ?? []).reduce<Record<string, number>>((all, student) => {
    all[student.status] = (all[student.status] ?? 0) + 1;
    return all;
  }, {}), [students]);
  const removable = visible.filter(student => student.attempts === 0);

  /** Runs one change, shows its outcome, and reloads the list. */
  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const message = await action();
      setNotice(message);
      onChanged(message);
      await load();
    } catch (cause) {
      setError(errorText(cause, 'The change could not be saved.'));
    } finally {
      setBusy(false);
    }
  };

  const onTest = useMemo(() => new Set((students ?? []).map(student => student.key)), [students]);
  const started = useMemo(() => new Set((students ?? []).filter(student => student.attempts > 0).map(student => student.key)), [students]);
  const known = useMemo(() => new Map<string, KnownStudent>((students ?? []).map(student => [student.key, {
    name: student.name, academic_year: student.academic_year, department: student.department, section: student.section,
  }])), [students]);
  const pickedChanges = picked ? pickChanges(onTest, picked) : { added: [], removed: [] };

  const savePicked = () => picked && run(async () => {
    const result = await setTestStudents(test.id, [...picked]);
    setPicked(null);
    return `${result.added.length} added, ${result.removed.length} removed; ${result.assigned_count} on the test.`;
  });

  const remove = () => {
    const keys = [...selected];
    if (!keys.length || !window.confirm(`Remove ${keys.length} student${keys.length === 1 ? '' : 's'} from ${test.title}? They will no longer see the test.`)) return;
    void run(async () => {
      const result = await removeTestStudents(test.id, keys);
      return `Removed ${result.removed.length}.${result.kept_started.length ? ` ${result.kept_started.length} had already started and were kept.` : ''}`;
    });
  };

  const saveEdit = () => editing && run(async () => {
    await editTestStudent(test.id, editing.key, {
      academic_year: editing.academic_year, department: editing.department, section: editing.section,
      ...(editing.registered ? { full_name: editing.full_name.trim() || undefined, email: editing.email.trim() || undefined } : {}),
    });
    setEditing(null);
    return 'Student details saved.';
  });

  const allowRetake = () => retakeFor && run(async () => {
    await grantRetake(test.id, retakeFor.key, reason.trim());
    setRetakeFor(null);
    setReason('');
    return `${retakeFor.roll_number} can take the test once more while it is open.`;
  });

  const exportCsv = () => {
    const header = ['Roll Number', 'Name', 'Email', 'Year', 'Department', 'Section', 'Status', 'Attempts', 'Marks', 'Max Marks', 'Percentage'];
    const rows = (students ?? []).map(student => [student.roll_number, student.name, student.email, student.academic_year,
      student.department, student.section, STUDENT_STATUS_LABELS[student.status], student.attempts,
      student.total_marks ?? '', student.total_marks !== null ? maxMarks : '', student.percentage ?? '']);
    const csv = '\ufeff' + [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${test.title.replace(/[^\w-]+/g, '_')}_students.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Students · {test.title}</DialogTitle>
          <DialogDescription>
            {openLink ? 'Students join by registering through the link. ' : ''}
            Students who have started cannot be removed, so their attempts stay on record.
            {readOnly ? ' This test is archived: restore it to make changes.' : ''}
          </DialogDescription>
        </DialogHeader>

        {students && <p className="text-sm text-muted-foreground">
          {students.length} student{students.length === 1 ? '' : 's'}
          {Object.entries(counts).map(([status, count]) => ` · ${count} ${STUDENT_STATUS_LABELS[status as TestStudent['status']].toLowerCase()}`).join('')}
        </p>}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Search students" placeholder="Search roll, name, email, class" className="h-9 pl-9"
              value={search} onChange={event => setSearch(event.target.value)} />
          </div>
          {!readOnly && !openLink && <Button type="button" size="sm" variant="outline" className="gap-1" disabled={busy || !students}
            aria-expanded={!!picked} onClick={() => setPicked(current => current ? null : new Set(onTest))}>
            <UserPlus className="h-4 w-4" />Choose students</Button>}
          {!readOnly && <Button type="button" size="sm" variant="outline" className="gap-1 text-destructive" disabled={busy || !selected.size}
            onClick={remove}><Trash2 className="h-4 w-4" />Remove selected ({selected.size})</Button>}
          <Button type="button" size="sm" variant="outline" className="gap-1" disabled={!students?.length} onClick={exportCsv}>
            <Download className="h-4 w-4" />Export CSV</Button>
        </div>

        {picked && <section aria-label="Choose students" className="space-y-3 rounded-lg border p-3">
          <p className="text-sm text-muted-foreground">
            Tick students to put them on the test and untick to take them off. Students who have started stay on it.
          </p>
          <StudentPicker selected={picked} locked={started} known={known} onChange={setPicked} disabled={busy} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span role="status" className="mr-auto text-sm text-muted-foreground">
              {picked.size} selected · {pickedChanges.added.length} to add · {pickedChanges.removed.length} to remove
            </span>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setPicked(null)}>Cancel</Button>
            <Button type="button" size="sm" onClick={() => void savePicked()}
              disabled={busy || !picked.size || !(pickedChanges.added.length || pickedChanges.removed.length)}>
              {busy ? 'Saving…' : 'Save students'}</Button>
          </div>
        </section>}

        {editing && <form aria-label="Edit student" className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3"
          onSubmit={event => { event.preventDefault(); void saveEdit(); }}>
          <p className="text-sm font-medium sm:col-span-3">Edit {editing.key}</p>
          {editing.registered && <>
            <label className="space-y-1 text-sm">Name<Input value={editing.full_name} maxLength={120}
              onChange={event => setEditing({ ...editing, full_name: event.target.value })} /></label>
            <label className="space-y-1 text-sm sm:col-span-2">Email<Input type="email" value={editing.email} maxLength={254}
              onChange={event => setEditing({ ...editing, email: event.target.value })} /></label>
          </>}
          <label className="space-y-1 text-sm">Year<Input value={editing.academic_year} maxLength={40}
            onChange={event => setEditing({ ...editing, academic_year: event.target.value })} /></label>
          <label className="space-y-1 text-sm">Department<Input value={editing.department} maxLength={100}
            onChange={event => setEditing({ ...editing, department: event.target.value })} /></label>
          <label className="space-y-1 text-sm">Section<Input value={editing.section} maxLength={40}
            onChange={event => setEditing({ ...editing, section: event.target.value })} /></label>
          <div className="flex justify-end gap-2 sm:col-span-3">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>}

        {retakeFor && <form aria-label="Allow a retake" className="space-y-2 rounded-lg border p-3"
          onSubmit={event => { event.preventDefault(); if (reason.trim().length >= 5) void allowRetake(); }}>
          <p className="text-sm font-medium">Allow {retakeFor.roll_number} one more attempt</p>
          <p className="text-xs text-muted-foreground">They can start again while the test is open; the new attempt replaces the old one in the results. The reason is kept in the activity log.</p>
          <Input aria-label="Reason for the retake" placeholder="Reason (at least 5 characters)" value={reason} maxLength={500}
            onChange={event => setReason(event.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setRetakeFor(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy || reason.trim().length < 5}>Allow retake</Button>
          </div>
        </form>}

        {notice && <p role="status" className="text-sm text-tick-700">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!students && !error && <p role="status" className="text-sm text-muted-foreground">Loading students…</p>}

        {students && <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b bg-muted/60 text-xs text-muted-foreground"><tr>
              <th scope="col" className="w-10 px-3 py-2">
                {!readOnly && <input type="checkbox" aria-label="Select every student who has not started"
                  checked={removable.length > 0 && removable.every(student => selected.has(student.key))}
                  disabled={!removable.length}
                  onChange={event => setSelected(event.target.checked ? new Set(removable.map(student => student.key)) : new Set())} />}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">Student</th>
              <th scope="col" className="px-3 py-2 font-medium">Class</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Marks</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Actions</th>
            </tr></thead>
            <tbody className="divide-y">
              {!visible.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                {students.length ? 'No students match your search.' : openLink ? 'No one has registered yet.' : 'No students on this test.'}
              </td></tr>}
              {visible.map(student => (
                <tr key={student.key}>
                  <td className="px-3 py-2">
                    {!readOnly && <input type="checkbox" aria-label={`Select ${student.roll_number}`}
                      disabled={student.attempts > 0} checked={selected.has(student.key)}
                      title={student.attempts > 0 ? 'Started students stay on the test' : undefined}
                      onChange={event => setSelected(current => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(student.key); else next.delete(student.key);
                        return next;
                      })} />}
                  </td>
                  <td className="px-3 py-2">
                    <p className="font-medium tabular-nums">{student.roll_number}</p>
                    <p className="text-xs text-muted-foreground">{student.name || '—'}{student.email ? ` · ${student.email}` : ''}</p>
                  </td>
                  <td className="px-3 py-2 text-xs">{[student.academic_year, student.department, student.section].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="px-3 py-2 text-xs">
                    {STUDENT_STATUS_LABELS[student.status]}
                    {student.attempts > 1 && <span className="text-muted-foreground"> · {student.attempts} attempts</span>}
                    {student.retake_open && <span className="block text-blue-700">Retake allowed</span>}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{student.total_marks !== null ? `${student.total_marks} / ${maxMarks}` : '—'}</td>
                  <td className="px-3 py-2">
                    {!readOnly && <div className="flex justify-end gap-1">
                      <Button type="button" variant="ghost" size="sm" className="h-8 gap-1" disabled={busy}
                        onClick={() => { setRetakeFor(null); setEditing({ key: student.key, academic_year: student.academic_year, department: student.department,
                          section: student.section, full_name: student.name, email: student.email, registered: student.registered }); }}>
                        <Pencil className="h-3.5 w-3.5" />Edit</Button>
                      {FINISHED.has(student.status) && !student.retake_open && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1"
                        disabled={busy} onClick={() => { setEditing(null); setReason(''); setRetakeFor(student); }}>
                        <RotateCcw className="h-3.5 w-3.5" />Allow retake</Button>}
                      {student.retake_open && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1" disabled={busy}
                        onClick={() => void run(async () => { await revokeRetake(test.id, student.key); return `Retake withdrawn for ${student.roll_number}.`; })}>
                        <X className="h-3.5 w-3.5" />Withdraw retake</Button>}
                    </div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      </DialogContent>
    </Dialog>
  );
}
