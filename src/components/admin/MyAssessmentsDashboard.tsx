import { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, CalendarClock, Copy, CopyPlus, Download, ExternalLink, Flag, History, ListChecks, MoreVertical, Pause, Pencil, Play, Plus, Repeat, RotateCcw, RotateCw, Search, Square, Trash2, UserX, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { AdminAssessment } from '../../types/adminAssessment';
import { trainerTestLink } from '../../utils/trainerTestLink';
import { canDuplicateAssessment } from '../../utils/adminAssessment';
import { domainLabel } from '../../utils/trainingDomains';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { JoinLinkCard } from './JoinLinkCard';
import { DuplicateTestDialog, EditQuestionsDialog, EditTestDialog, ReconductDialog, RestartDialog, StartTestDialog, StopTestDialog, TestActivityDialog } from './ManageScheduledTest';
import { TestStudentsDialog } from './TestStudentsDialog';
import { AbsentStudentsDialog, FlaggedReviewDialog, LiveCountsLine, downloadResults, useLiveCounts } from './ExamDayTools';
import { restoreTest } from '../../services/adminQuestionBankService';

const tabs = [
  { label: 'Active', statuses: ['Published', 'In Progress', 'Live'] },
  { label: 'Scheduled', statuses: ['Upcoming', 'On Hold'] },
  { label: 'Drafts', statuses: ['Draft'] },
  { label: 'Completed', statuses: ['Completed'] },
  { label: 'Archived', statuses: ['Archived'] },
] as const;

function assessmentStatus(assessment: AdminAssessment, now: number) {
  if (!assessment.scheduledStartsAt || !assessment.scheduledEndsAt || assessment.status === 'Archived' || assessment.status === 'On Hold') {
    return assessment.status;
  }
  if (now >= Date.parse(assessment.scheduledEndsAt)) return 'Completed';
  return now < Date.parse(assessment.scheduledStartsAt) ? 'Upcoming' : 'Live';
}

interface Props {
  assessments: AdminAssessment[];
  loading?: boolean;
  onCreateClick: () => void;
  onEditAssessment: (assessment: AdminAssessment) => void;
  /** Starts a new draft from a published or archived test's questions. */
  onDuplicateAssessment?: (assessment: AdminAssessment) => void;
  onDeleteAssessment: (id: string) => void | Promise<void>;
  onArchiveAssessment: (id: string) => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
}

export function MyAssessmentsDashboard({ assessments, loading, onCreateClick, onEditAssessment, onDuplicateAssessment, onDeleteAssessment, onArchiveAssessment, onRefresh }: Props) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<(typeof tabs)[number]['label']>('Active');
  const [now, setNow] = useState(Date.now);
  const [feedback, setFeedback] = useState('');
  const [requesting, setRequesting] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminAssessment | null>(null);
  const [shareTarget, setShareTarget] = useState<AdminAssessment | null>(null);
  const [manage, setManage] = useState<{ kind: 'details' | 'questions' | 'reconduct' | 'start' | 'reopen' | 'stop' | 'hold' | 'duplicate' | 'students' | 'activity' | 'restart' | 'flagged' | 'absent'; test: AdminAssessment } | null>(null);

  const finishManaging = (message: string) => {
    setManage(null);
    setFeedback(message);
    void onRefresh?.();
  };

  const hasSchedule = assessments.some(test => test.scheduledStartsAt && test.scheduledEndsAt);
  useEffect(() => {
    if (!hasSchedule) return;
    const interval = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(interval);
  }, [hasSchedule]);

  // Publishing archives the draft behind the scheduled copy; listing both would show every test twice.
  const publishedDrafts = new Set(assessments.map(test => test.sourceDraftId).filter(Boolean));
  const tests = assessments
    .filter(test => !(test.status === 'Archived' && publishedDrafts.has(test.id)))
    .map(test => ({ test, status: assessmentStatus(test, now) }));
  // Counts for the running tests only: a light request every 30 s, not the live monitor.
  const liveIds = tests.filter(({ test, status }) => status === 'Live' && test.id.startsWith('scheduled-')).map(({ test }) => test.id);
  const { counts, refresh: refreshCounts } = useLiveCounts(liveIds);
  const visible = tests.filter(({ test, status }) => tabs.find(tab => tab.label === selected)?.statuses.some(value => value === status)
    && `${test.title} ${test.roleName ?? ''} ${test.createdBy ?? ''} ${test.cdcAptitudeBatches?.join(' ') ?? ''} ${domainLabel(test.cdcAptitudeBatches)}`.toLowerCase().includes(search.trim().toLowerCase()));

  const copyStudentLink = async (test: AdminAssessment) => {
    try {
      await navigator.clipboard.writeText(new URL(trainerTestLink(test.id, test.openRegistration), window.location.origin).href);
      setFeedback('Student link copied.');
    } catch {
      setFeedback('Could not copy the link. Open the student link and copy it from the address bar.');
    }
  };

  const restore = async (test: AdminAssessment) => {
    if (requesting) return;
    setRequesting(test.id);
    try {
      const result = await restoreTest(test.id);
      setFeedback(result.status === 'On Hold'
        ? `${test.title} is restored and on hold. Start it when you are ready.`
        : `${test.title} is restored as a draft.`);
      await onRefresh?.();
    } catch (cause) {
      setFeedback(cause instanceof Error ? cause.message : 'Could not restore the test.');
    } finally {
      setRequesting('');
    }
  };

  const mutate = async (id: string, action: (id: string) => void | Promise<void>) => {
    if (requesting) return;
    setRequesting(id);
    try {
      await action(id);
    } finally {
      setRequesting('');
    }
  };

  return (
    <section className="mx-auto max-w-7xl space-y-6 px-5 py-7 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Assessments</h1>
          <p className="mt-1 text-sm text-muted-foreground">Every admin's tests. Build, edit, re-conduct and review outcomes.</p>
        </div>
        <Button className="gap-2" onClick={onCreateClick}><Plus className="h-4 w-4" /> Create Assessment</Button>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" aria-label="Assessment status">
          {tabs.map(tab => {
            const count = tests.filter(row => tab.statuses.some(value => value === row.status)).length;
            return <Button key={tab.label} variant={selected === tab.label ? 'secondary' : 'ghost'} size="sm"
              className={selected === tab.label ? 'text-blue-800' : undefined}
              aria-pressed={selected === tab.label} onClick={() => { setNow(Date.now()); setSelected(tab.label); }}>
              {tab.label} ({count})
            </Button>;
          })}
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Search assessments" placeholder="Search assessments" className="pl-9 sm:w-56"
              value={search} onChange={event => setSearch(event.target.value)} />
          </div>
          {onRefresh && <Button variant="outline" size="icon" aria-label="Refresh assessments" disabled={loading}
            onClick={() => { setNow(Date.now()); void onRefresh(); }}><RotateCw className="h-4 w-4" /></Button>}
        </div>
      </div>
      {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading assessments…</p>}
      <div tabIndex={0} role="region" aria-label="Assessments table" className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b bg-muted/60 text-xs text-muted-foreground"><tr>
            <th scope="col" className="px-4 py-3 font-medium">Assessment</th>
            <th scope="col" className="px-4 py-3 font-medium">Status</th>
            <th scope="col" className="px-4 py-3 font-medium">Exam window</th>
            <th scope="col" className="px-4 py-3 font-medium">Assigned</th>
            <th scope="col" className="px-4 py-3 text-right font-medium">Actions</th>
          </tr></thead>
          <tbody className="divide-y">
            {!visible.length && !loading && <tr><td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
              {search.trim() ? 'No assessments match your search.' : `No ${selected.toLowerCase()} assessments.`}
            </td></tr>}
            {visible.map(({ test, status }) => {
              const scheduled = test.scheduled || test.scheduledUpload || test.id.startsWith('scheduled-');
              const monitor = `/assessment?admin=true&monitorTestId=${encodeURIComponent(test.id)}`;
              const canEdit = status === 'Draft';
              const canDuplicate = !!onDuplicateAssessment && canDuplicateAssessment(test);
              const manageable = scheduled && !!test.scheduledStartsAt;
              const attempts = test.attemptCount ?? 0;
              const changeable = manageable && status !== 'Archived';
              const canDelete = status === 'Draft' || (manageable && attempts === 0);
              return <tr key={test.id}>
                <td className="px-4 py-3">
                  <p className="font-medium">{test.title}
                    {!!test.cdcAptitudeBatches?.length && <span className="ml-2 rounded-md bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900"
                      title={domainLabel(test.cdcAptitudeBatches)}>{test.cdcAptitudeBatches.join(', ')}</span>}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{test.sections?.length || 0} sections · {test.totalTime} min · {test.totalScore} marks
                    {manageable && attempts > 0 ? ` · ${attempts} started` : ''}</p>
                  {test.createdByMe === false && <p className="mt-0.5 text-xs text-muted-foreground">By {test.createdBy || 'another admin'}</p>}
                  {status === 'Live' && counts[test.id] && <LiveCountsLine counts={counts[test.id]}
                    onFlagged={() => setManage({ kind: 'flagged', test })} onAbsent={() => setManage({ kind: 'absent', test })} />}
                </td>
                <td className="px-4 py-3"><span className={`whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ${status === 'Live' ? 'bg-emerald-100 text-emerald-800' : status === 'On Hold' ? 'bg-amber-100 text-amber-900' : 'bg-muted text-muted-foreground'}`}>{status === 'On Hold' ? 'On hold' : status}</span></td>
                <td className="px-4 py-3 text-xs">
                  {status === 'On Hold' ? <span className="text-muted-foreground">Starts when you start it</span>
                    : test.scheduledStartsAt ? <><div>{test.startTime}</div><div className="mt-0.5 text-muted-foreground">{test.endTime}</div></> : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">{test.openRegistration ? 'By link' : test.assignedCount ?? '—'}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    {canEdit && <Button variant="outline" size="sm" onClick={() => onEditAssessment(test)}>Continue editing</Button>}
                    {changeable && (status === 'Upcoming' || status === 'On Hold') && <Button size="sm" className="gap-1"
                      onClick={() => setManage({ kind: 'start', test })}><Play className="h-3.5 w-3.5" />Start now</Button>}
                    {changeable && status === 'Live' && <Button variant="destructive" size="sm" className="gap-1"
                      onClick={() => setManage({ kind: 'stop', test })}><Square className="h-3.5 w-3.5" />Stop</Button>}
                    {status === 'Archived' && <Button variant="outline" size="sm" className="gap-1" disabled={requesting === test.id}
                      onClick={() => void restore(test)}><ArchiveRestore className="h-3.5 w-3.5" />Restore</Button>}
                    {changeable && <Button variant="outline" size="sm" className="gap-1" onClick={() => setManage({ kind: 'details', test })}><Pencil className="h-3.5 w-3.5" />Edit</Button>}
                    {(test.openRegistration || scheduled) && status !== 'Archived' && status !== 'Completed' && status !== 'On Hold'
                      && <Button variant="outline" size="sm" onClick={() => setShareTarget(test)}>Link & QR</Button>}
                    {scheduled && <Button variant="outline" size="sm" asChild><a href={monitor}>{status === 'Completed' || status === 'Archived' ? 'View results' : 'Monitor'}</a></Button>}
                    {manageable && status === 'Completed' && <Button variant="outline" size="sm" className="gap-1"
                      onClick={() => void downloadResults(test, setFeedback)}><Download className="h-3.5 w-3.5" />Results Excel</Button>}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${test.title}`} disabled={requesting === test.id}>
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {/* A held test is hidden from students, so its link would only show an error. */}
                        {status !== 'Draft' && status !== 'On Hold' && <>
                          <DropdownMenuItem asChild><a href={trainerTestLink(test.id, test.openRegistration)} target="_blank" rel="noreferrer">
                            <ExternalLink className="mr-2 h-4 w-4" />{scheduled ? 'Open student link' : 'Preview as Candidate'}
                          </a></DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void copyStudentLink(test)}><Copy className="mr-2 h-4 w-4" />Copy student link</DropdownMenuItem>
                        </>}
                        {changeable && <DropdownMenuItem onSelect={() => setManage({ kind: 'details', test })}>
                          <CalendarClock className="mr-2 h-4 w-4" />Edit details and schedule
                        </DropdownMenuItem>}
                        {manageable && <DropdownMenuItem onSelect={() => setManage({ kind: 'students', test })}>
                          <Users className="mr-2 h-4 w-4" />Students ({test.openRegistration ? 'registered' : test.assignedCount ?? 0})
                        </DropdownMenuItem>}
                        {manageable && <DropdownMenuItem onSelect={() => setManage({ kind: 'flagged', test })}>
                          <Flag className="mr-2 h-4 w-4" />Flagged attempts{counts[test.id]?.flagged ? ` (${counts[test.id].flagged})` : ''}
                        </DropdownMenuItem>}
                        {manageable && !test.openRegistration && <DropdownMenuItem onSelect={() => setManage({ kind: 'absent', test })}>
                          <UserX className="mr-2 h-4 w-4" />Not started list
                        </DropdownMenuItem>}
                        {manageable && <DropdownMenuItem onSelect={() => void downloadResults(test, setFeedback)}>
                          <Download className="mr-2 h-4 w-4" />Download results (Excel)
                        </DropdownMenuItem>}
                        {changeable && status === 'Completed' && <DropdownMenuItem onSelect={() => setManage({ kind: 'reopen', test })}>
                          <Play className="mr-2 h-4 w-4" />Reopen now
                        </DropdownMenuItem>}
                        {changeable && status === 'Upcoming' && <DropdownMenuItem onSelect={() => setManage({ kind: 'hold', test })}>
                          <Pause className="mr-2 h-4 w-4" />Put on hold
                        </DropdownMenuItem>}
                        {manageable && <DropdownMenuItem onSelect={() => setManage({ kind: 'questions', test })}>
                          <ListChecks className="mr-2 h-4 w-4" />{changeable && attempts === 0 ? 'Edit questions' : 'View questions'}
                        </DropdownMenuItem>}
                        {changeable && (test.attemptCount ?? 0) > 0 && <DropdownMenuItem onSelect={() => setManage({ kind: 'restart', test })}>
                          <RotateCcw className="mr-2 h-4 w-4" />Restart for students
                        </DropdownMenuItem>}
                        {manageable && <DropdownMenuItem onSelect={() => setManage({ kind: 'reconduct', test })}>
                          <Repeat className="mr-2 h-4 w-4" />Re-conduct (new date, same questions)
                        </DropdownMenuItem>}
                        {manageable && <DropdownMenuItem onSelect={() => setManage({ kind: 'duplicate', test })}>
                          <Copy className="mr-2 h-4 w-4" />Duplicate (start separately)
                        </DropdownMenuItem>}
                        {canDuplicate && <DropdownMenuItem onSelect={() => onDuplicateAssessment?.(test)}>
                          <CopyPlus className="mr-2 h-4 w-4" />Copy into a new draft
                        </DropdownMenuItem>}
                        {status !== 'Draft' && <DropdownMenuItem onSelect={() => setManage({ kind: 'activity', test })}>
                          <History className="mr-2 h-4 w-4" />Activity log
                        </DropdownMenuItem>}
                        {status !== 'Archived' && status !== 'Live' && <DropdownMenuItem onSelect={() => void mutate(test.id,onArchiveAssessment)}>
                          <Archive className="mr-2 h-4 w-4" />Archive Assessment
                        </DropdownMenuItem>}
                        {canDelete && <DropdownMenuItem className="text-destructive" onSelect={() => setDeleteTarget(test)}>
                          <Trash2 className="mr-2 h-4 w-4" />{status === 'Draft' ? 'Delete draft' : 'Delete test'}
                        </DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <Dialog open={!!shareTarget} onOpenChange={open => { if (!open) setShareTarget(null); }}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{shareTarget?.title}</DialogTitle></DialogHeader>
          {shareTarget && <JoinLinkCard testId={shareTarget.id} title={shareTarget.title} openRegistration={!!shareTarget.openRegistration} />}
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{deleteTarget?.status === 'Draft' ? 'Delete this draft?' : 'Delete this test?'}</AlertDialogTitle>
            <AlertDialogDescription>{deleteTarget?.title} will be removed for every admin{deleteTarget?.status === 'Draft' ? '' : ' and its students (no one has started it)'}. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (deleteTarget) void mutate(deleteTarget.id,onDeleteAssessment); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {manage?.kind === 'details' && <EditTestDialog test={manage.test} onClose={() => setManage(null)} onSaved={finishManaging}
        onRestart={() => setManage({ kind: 'restart', test: manage.test })} />}
      {manage?.kind === 'restart' && <RestartDialog test={manage.test} onClose={() => setManage(null)} onRestarted={finishManaging} />}
      {manage?.kind === 'questions' && <EditQuestionsDialog test={manage.test} onClose={() => setManage(null)} onSaved={finishManaging} />}
      {manage?.kind === 'reconduct' && <ReconductDialog test={manage.test} onClose={() => setManage(null)} onCreated={finishManaging} />}
      {(manage?.kind === 'start' || manage?.kind === 'reopen') && <StartTestDialog test={manage.test} reopen={manage.kind === 'reopen'}
        onClose={() => setManage(null)} onDone={finishManaging} />}
      {(manage?.kind === 'stop' || manage?.kind === 'hold') && <StopTestDialog test={manage.test} live={manage.kind === 'stop'}
        onClose={() => setManage(null)} onDone={finishManaging} />}
      {manage?.kind === 'duplicate' && <DuplicateTestDialog test={manage.test} onClose={() => setManage(null)} onCreated={finishManaging} />}
      {manage?.kind === 'students' && <TestStudentsDialog test={manage.test}
        onClose={() => { setManage(null); void onRefresh?.(); }} onChanged={setFeedback} />}
      {manage?.kind === 'activity' && <TestActivityDialog test={manage.test} onClose={() => setManage(null)} />}
      {manage?.kind === 'flagged' && <FlaggedReviewDialog test={manage.test} onClose={() => { setManage(null); void refreshCounts(); }} />}
      {manage?.kind === 'absent' && <AbsentStudentsDialog test={manage.test} onClose={() => setManage(null)} />}
    </section>
  );
}
