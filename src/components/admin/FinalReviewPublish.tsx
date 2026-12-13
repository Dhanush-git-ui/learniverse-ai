import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, CheckCircle2, ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  listScheduledTestCohorts, publishTrainerDraft, saveTrainerTest,
  type CreatedScheduledTest, type DraftSchedule, type StudentCohort,
} from '../../services/adminQuestionBankService';
import type { AdminAssessment, AssessmentSection } from '../../types/adminAssessment';
import { trainerTestLink } from '../../utils/trainerTestLink';
import { buildAssessmentDraft } from '../../utils/adminAssessment';
import { AssessmentCandidatePreview } from './AssessmentCandidatePreview';

interface FinalReviewPublishProps {
  draftId: string;
  roleTitle: string;
  sections: AssessmentSection[];
  onBackToSections: () => void;
  onSaveDraft: (assessment: AdminAssessment) => Promise<boolean>;
  onDraftStored: () => void;
  onReturnToAssessments: () => void;
}

const fieldStyle = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';

export function FinalReviewPublish({ draftId, roleTitle, sections, onBackToSections, onSaveDraft, onDraftStored, onReturnToAssessments }: FinalReviewPublishProps) {
  const [step, setStep] = useState<'review' | 'schedule'>('review');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cohorts, setCohorts] = useState<StudentCohort[]>([]);
  const [loading, setLoading] = useState(false);
  const [cohortError, setCohortError] = useState('');
  const [loadVersion, setLoadVersion] = useState(0);
  const [year, setYear] = useState('');
  const [groups, setGroups] = useState<StudentCohort[]>([]);
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [description, setDescription] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleOptions, setShuffleOptions] = useState(false);
  const [receipt, setReceipt] = useState<CreatedScheduledTest | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const requestInFlight = useRef(false);
  const savedDraft = useRef(false);

  useEffect(() => {
    if (step !== 'schedule') return;
    let cancelled = false;
    setLoading(true);
    setCohortError('');
    listScheduledTestCohorts().then(({ groups }) => {
      if (!cancelled) setCohorts(groups);
    }).catch((cause: unknown) => {
      if (!cancelled) setCohortError(cause instanceof Error ? cause.message : 'Could not load cohorts.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [step, loadVersion]);

  const assessment = useMemo(() => buildAssessmentDraft(draftId, roleTitle, sections), [draftId, roleTitle, sections]);
  const { sections: sectionsForDraft, totalTime: duration, totalScore: marks } = assessment;
  const count = sectionsForDraft.reduce((sum, section) => sum + section.questionsCount, 0);
  const validTitle = roleTitle.trim().length >= 2;
  const canSchedule = validTitle && sectionsForDraft.length > 0 && duration >= 1 && duration <= 480
    && sectionsForDraft.every(section => section.questionsCount > 0 && ['MCQ', 'Coding', 'SQL', 'Written'].includes(section.type));
  const assigned = groups.reduce((sum, group) => sum + group.student_count, 0);

  const submit = async (publish: boolean) => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      if (!publish) {
        if (!await onSaveDraft(assessment)) setError('Could not save the draft. Try again.');
        return;
      }
      if (!savedDraft.current) {
        await saveTrainerTest(assessment);
        savedDraft.current = true;
        onDraftStored();
      }
      const schedule: DraftSchedule = {
        description, academic_year: year, scheduled_date: date, start_time: startTime, end_time: endTime,
        shuffle_questions: shuffleQuestions, shuffle_options: shuffleOptions,
        groups: groups.map(({ department, section }) => ({ department, section })),
      };
      setReceipt(await publishTrainerDraft(draftId, schedule));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this assessment.');
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  };

  if (receipt) {
    return (
      <section className="mx-auto max-w-3xl space-y-5 p-6">
        <div className="rounded-xl border bg-card p-7">
          <CheckCircle2 className="mb-4 h-7 w-7 text-emerald-600" />
          <h1 className="text-2xl font-semibold">Assessment scheduled</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {receipt.title} has {receipt.question_count} questions and {receipt.assigned_count} assigned students.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild><a href={`/assessment?admin=true&monitorTestId=${encodeURIComponent(receipt.id)}`}>Open monitor</a></Button>
            <Button variant="outline" asChild><a href={trainerTestLink(receipt.id)} target="_blank" rel="noreferrer">Open student link</a></Button>
            <Button variant="ghost" onClick={onReturnToAssessments}>Back to assessments</Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-4xl space-y-6 p-6">
      <header>
        <Button variant="ghost" className="-ml-3 gap-2" disabled={busy} onClick={() => step === 'review' ? onBackToSections() : setStep('review')}>
          <ArrowLeft className="h-4 w-4" />{step === 'review' ? 'Back to sections' : 'Back to review'}
        </Button>
        <h1 className="mt-2 text-2xl font-semibold">{step === 'review' ? 'Review assessment' : 'Schedule and assign'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{roleTitle} · {count} questions · {duration} minutes · {marks} marks</p>
      </header>
      {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {step === 'review' ? (
        <div className="space-y-4">
          <div className="divide-y rounded-lg border bg-card px-5">
            {sectionsForDraft.map(section => (
              <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm" key={section.id}>
                <span className="font-medium">{section.name} <span className="text-muted-foreground">· {section.type}</span></span>
                <span>{section.questionsCount} questions · {section.timeLimit} min · {section.score} marks</span>
              </div>
            ))}
            {!sectionsForDraft.length && <p className="py-4 text-sm text-muted-foreground">Add a section to begin.</p>}
          </div>
          <div className="flex items-start gap-2 rounded-lg bg-muted/60 p-4 text-sm">
            <ClipboardList className="mt-0.5 h-4 w-4 shrink-0" />
            <p>Students get one assessment timer for the combined duration. Fullscreen and proctoring are required.</p>
          </div>
          {!canSchedule && <p className="text-sm text-muted-foreground">To schedule, provide a title and add approved questions to each section. The assessment can run for up to 480 minutes.</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy || !validTitle} onClick={() => void submit(false)}>Save as draft</Button>
            <Button variant="outline" disabled={busy || !canSchedule} onClick={() => setPreviewOpen(true)}>Preview as candidate</Button>
            <Button disabled={busy || !canSchedule} onClick={() => { setError(''); setStep('schedule'); }}>Choose schedule and cohorts</Button>
          </div>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={event => { event.preventDefault(); void submit(true); }}>
          <fieldset disabled={busy} className="grid gap-4 rounded-lg border p-5 sm:grid-cols-3">
            <legend className="flex items-center gap-2 px-2 text-sm font-medium"><CalendarDays className="h-4 w-4" />Exam window in Asia/Kolkata</legend>
            <label className="space-y-1 text-sm">Exam date<Input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
            <label className="space-y-1 text-sm">Opens at<Input required type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
            <label className="space-y-1 text-sm">Closes at<Input required type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
            <label className="space-y-1 text-sm sm:col-span-3">Student instructions <span className="text-muted-foreground">(optional)</span>
              <Textarea maxLength={3000} value={description} onChange={event => setDescription(event.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={shuffleQuestions} onChange={event => setShuffleQuestions(event.target.checked)} />Shuffle within sections</label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={shuffleOptions} onChange={event => setShuffleOptions(event.target.checked)} />Shuffle MCQ options</label>
          </fieldset>
          <fieldset disabled={busy || loading} className="space-y-3 rounded-lg border p-5">
            <legend className="px-2 text-sm font-medium">Assign students</legend>
            {loading && <p role="status" className="text-sm text-muted-foreground">Loading cohorts…</p>}
            {cohortError && <div className="flex items-center gap-3 text-sm"><p role="alert">{cohortError}</p><Button variant="outline" type="button" onClick={() => setLoadVersion(value => value + 1)}>Retry</Button></div>}
            {!loading && !cohortError && cohorts.length === 0 && <p className="text-sm text-muted-foreground">Import your student roster to make cohorts available.</p>}
            {cohorts.length > 0 && <>
              <label className="block max-w-sm space-y-1 text-sm">Academic year
                <select required value={year} onChange={event => { setYear(event.target.value); setGroups([]); }} className={fieldStyle}>
                  <option value="">Choose year</option>
                  {[...new Set(cohorts.map(group => group.academic_year))].map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                {cohorts.filter(group => group.academic_year === year).map(group => (
                  <label key={JSON.stringify([group.department, group.section])} className="flex items-center gap-2 rounded-md border p-3 text-sm">
                    <input type="checkbox" checked={groups.includes(group)} onChange={event => (
                      setGroups(current => event.target.checked ? [...current, group] : current.filter(item => item !== group))
                    )} />
                    {group.department} · {group.section} <span className="ml-auto text-muted-foreground">{group.student_count} students</span>
                  </label>
                ))}
              </div>
            </>}
            <p className="text-sm font-medium">{assigned} students selected</p>
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy || !canSchedule} onClick={() => setPreviewOpen(true)}>Preview as candidate</Button>
            <Button type="submit" disabled={busy || !!cohortError || !canSchedule || !groups.length || groups.length > 60 || !date || !startTime || endTime <= startTime}>
              {busy ? 'Publishing…' : 'Publish and assign'}
            </Button>
          </div>
        </form>
      )}
      {previewOpen && <AssessmentCandidatePreview assessment={assessment} instructions={description}
        shuffled={shuffleQuestions || shuffleOptions} onClose={() => setPreviewOpen(false)} />}
    </section>
  );
}
