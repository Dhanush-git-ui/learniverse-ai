import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, CheckCircle2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  listScheduledTestCohorts, previewTrainerTest, publishTrainerDraft, saveTrainerTest,
  type BankDraftSchedule, type CandidatePreviewQuestion, type CreatedScheduledTest, type StudentCohort,
} from '../../services/adminQuestionBankService';
import type { AdminAssessment, AssessmentSection } from '../../types/adminAssessment';
import { trainerTestLink } from '../../utils/trainerTestLink';
import { assessmentBlockers, buildAssessmentDraft, kolkataToday, scheduleWindowError, sectionIssue } from '../../utils/adminAssessment';
import { AssessmentCandidatePreview } from './AssessmentCandidatePreview';
import { AssessmentStepper } from './AssessmentStepper';
import { JoinLinkCard } from './JoinLinkCard';

interface FinalReviewPublishProps {
  draftId: string;
  roleTitle: string;
  sections: AssessmentSection[];
  initialStep?: 'review' | 'schedule';
  onBackToSections: () => void;
  onSaveDraft: (assessment: AdminAssessment) => Promise<boolean>;
  /** The draft was saved before publishing; it now has this revision. */
  onDraftStored: (revision: number) => void;
  /** The revision of the draft as it was opened, checked by the server on save. */
  revision?: number;
  onReturnToAssessments: () => void;
  onRemoveQuestion: (sectionId: string, questionId: string, topic?: string, difficulty?: string) => void;
}

const fieldStyle = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const marksPattern = /^\d+(?:\.\d{1,2})?$/;

export function FinalReviewPublish({
  draftId, roleTitle, sections, initialStep = 'review', onBackToSections, onSaveDraft, onDraftStored, onReturnToAssessments, onRemoveQuestion,
  revision,
}: FinalReviewPublishProps) {
  const [step, setStep] = useState<'review' | 'schedule'>(initialStep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cohorts, setCohorts] = useState<StudentCohort[]>([]);
  const [loading, setLoading] = useState(false);
  const [cohortError, setCohortError] = useState('');
  const [loadVersion, setLoadVersion] = useState(0);
  const [openLink, setOpenLink] = useState(false);
  const [year, setYear] = useState('');
  const [groupKeys, setGroupKeys] = useState<string[]>([]);
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [description, setDescription] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleOptions, setShuffleOptions] = useState(false);
  const [negativeMarks, setNegativeMarks] = useState('0');
  const [receipt, setReceipt] = useState<CreatedScheduledTest | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [questionText, setQuestionText] = useState<Record<string, CandidatePreviewQuestion>>({});
  const [questionsError, setQuestionsError] = useState('');
  const requestInFlight = useRef(false);

  const assessment = useMemo(() => buildAssessmentDraft(draftId, roleTitle, sections), [draftId, roleTitle, sections]);
  const { sections: sectionsForDraft, totalTime: duration, totalScore: marks } = assessment;
  const count = sectionsForDraft.reduce((sum, section) => sum + section.questionsCount, 0);
  const blockers = assessmentBlockers(roleTitle, sections);
  const canSchedule = blockers.length === 0;
  const validTitle = roleTitle.trim().length >= 2;
  const sectionTimers = sections.length > 0 && sections.every(section => section.useSectionTimer);

  const groupKey = (group: Pick<StudentCohort, 'department' | 'section'>) => JSON.stringify([group.department, group.section]);
  const yearGroups = cohorts.filter(group => group.academic_year === year);
  const groups = yearGroups.filter(group => groupKeys.includes(groupKey(group)));
  const assigned = groups.reduce((sum, group) => sum + group.student_count, 0);

  const mcqMarks = sectionsForDraft.filter(section => section.type === 'MCQ').map(section => section.marksPerQuestion ?? 1);
  const maxPenalty = mcqMarks.length ? Math.min(...mcqMarks) : 0;
  const penalty = Number(negativeMarks);
  const penaltyError = !marksPattern.test(negativeMarks) ? 'Enter 0 or a number with up to two decimals.'
    : penalty > maxPenalty ? `A wrong answer can cost at most ${maxPenalty} (the lowest MCQ marks).` : '';
  const windowError = scheduleWindowError(date, startTime, endTime, duration);
  const audienceReady = openLink || (!!year && groups.length > 0 && groups.length <= 60);
  const canPublish = canSchedule && !busy && audienceReady && !!date && !!startTime && !!endTime && !windowError && !penaltyError;

  useEffect(() => {
    if (step !== 'schedule' || openLink) return;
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
  }, [step, loadVersion, openLink]);

  // Load question text once per question; removing one only hides it.
  const allIds = sectionsForDraft.flatMap(section => section.selectedQuestionIds ?? []);
  const missingKey = allIds.filter(id => !questionText[id]).join('|');
  useEffect(() => {
    if (step !== 'review' || !canSchedule || !missingKey) return;
    const controller = new AbortController();
    setQuestionsError('');
    previewTrainerTest(assessment, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setQuestionText(current => ({ ...current, ...Object.fromEntries(result.questions.map(question => [question.id, question])) }));
    }).catch(cause => {
      if (!controller.signal.aborted) setQuestionsError(cause instanceof Error ? cause.message : 'Could not load the questions.');
    });
    return () => controller.abort();
  // The assessment object changes with every edit; the missing ids decide whether to fetch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, canSchedule, missingKey]);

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
      const saved = await saveTrainerTest({ ...assessment, revision });
      onDraftStored(saved.revision);
      const schedule: BankDraftSchedule = {
        description, scheduled_date: date, start_time: startTime, end_time: endTime,
        shuffle_questions: shuffleQuestions, shuffle_options: shuffleOptions,
        academic_year: openLink ? '' : year,
        groups: openLink ? [] : groups.map(({ department, section }) => ({ department, section })),
        open_registration: openLink,
        negative_marks: penalty ? negativeMarks : '0',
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
      <section className="mx-auto max-w-3xl space-y-4 p-4">
        <div className="rounded-lg border bg-card p-5">
          <CheckCircle2 className="mb-3 h-6 w-6 text-emerald-600" />
          <h1 className="text-xl font-semibold">Assessment scheduled</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {receipt.open_registration
              ? `${receipt.title} has ${receipt.question_count} questions. Students join with the link below.`
              : `${receipt.title} has ${receipt.question_count} questions and ${receipt.assigned_count} assigned students.`}
          </p>
          {receipt.open_registration && <div className="mt-4"><JoinLinkCard testId={receipt.id} title={receipt.title} /></div>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" asChild><a href={`/assessment?admin=true&monitorTestId=${encodeURIComponent(receipt.id)}`}>Open monitor</a></Button>
            {!receipt.open_registration && <Button size="sm" variant="outline" asChild><a href={trainerTestLink(receipt.id)} target="_blank" rel="noreferrer">Open student link</a></Button>}
            <Button size="sm" variant="ghost" onClick={onReturnToAssessments}>Back to assessments</Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-5xl space-y-4 p-4">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-ink-200 pb-3">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2 h-7 gap-1.5 px-2" disabled={busy} onClick={() => step === 'review' ? onBackToSections() : setStep('review')}>
            <ArrowLeft className="h-4 w-4" />{step === 'review' ? 'Back to sections' : 'Back to review'}
          </Button>
          <h1 className="mt-1 text-xl font-semibold">{step === 'review' ? 'Review assessment' : 'Schedule and assign'}</h1>
          <p className="text-xs text-muted-foreground">
            {roleTitle || 'Untitled'} · {count} questions · {duration} minutes · {marks} marks · {sectionTimers ? 'timed per section' : 'one timer'}
          </p>
        </div>
        <AssessmentStepper current={step} disabled={busy} scheduleBlockedReason={blockers.join(' ')}
          onSelect={next => { if (next === 'sections') onBackToSections(); else { setError(''); setStep(next); } }} />
      </header>
      {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {step === 'review' ? (
        <div className="space-y-3">
          {!sectionsForDraft.length && <p className="text-sm text-muted-foreground">Add a section to begin.</p>}
          {sectionsForDraft.map(section => {
            const issue = sectionIssue(section);
            return (
              <details key={section.id} open={sectionsForDraft.length <= 3} className="rounded-lg border bg-card">
                <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                  <span className="font-semibold">{section.name} <span className="font-normal text-muted-foreground">· {section.type}</span>
                    {issue && <span className="ml-2 text-xs font-medium text-mark-700">{issue}</span>}
                  </span>
                  <span className="tabular-nums text-ink-700">{section.questionsCount} questions · {section.timeLimit} min · {section.score} marks</span>
                </summary>
                <ol className="divide-y border-t text-sm">
                  {(section.selectedQuestionIds ?? []).map((id, index) => {
                    const question = questionText[id];
                    return (
                      <li key={id} className="flex items-center gap-2 px-4 py-1">
                        <span className="w-6 shrink-0 pt-0.5 text-xs tabular-nums text-ink-500">{index + 1}.</span>
                        <span className="min-w-0 flex-1 line-clamp-2 break-words">{question?.question ?? <span className="text-ink-500">{id}</span>}</span>
                        <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label={`Remove question ${index + 1} from ${section.name}`}
                          onClick={() => onRemoveQuestion(section.id, id, question?.topic, question?.difficulty)}>
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    );
                  })}
                </ol>
              </details>
            );
          })}
          {questionsError && <p role="alert" className="text-sm text-destructive">{questionsError}</p>}
          {blockers.length > 0 && (
            <ul aria-label="Before scheduling" className="space-y-0.5 rounded-md border border-mark-200 bg-mark-50 px-3 py-2 text-xs text-ink-900">
              {blockers.map(blocker => <li key={blocker}>{blocker}</li>)}
            </ul>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="outline" disabled={busy || !validTitle} onClick={() => void submit(false)}>Save as draft</Button>
            <Button size="sm" variant="outline" disabled={busy || !canSchedule} onClick={() => setPreviewOpen(true)}>Preview as candidate</Button>
            <Button size="sm" disabled={busy || !canSchedule} onClick={() => { setError(''); setStep('schedule'); }}>Choose schedule and cohorts</Button>
          </div>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (canPublish) void submit(true); }}>
          <fieldset disabled={busy} className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3">
            <legend className="flex items-center gap-2 px-2 text-sm font-medium"><CalendarDays className="h-4 w-4" />Exam window in Asia/Kolkata</legend>
            <label className="space-y-1 text-sm">Exam date<Input required type="date" min={kolkataToday()} value={date} onChange={event => setDate(event.target.value)} /></label>
            <label className="space-y-1 text-sm">Opens at<Input required type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
            <label className="space-y-1 text-sm">Closes at<Input required type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
            {windowError && <p role="alert" className="text-sm text-destructive sm:col-span-3">{windowError}</p>}
            <label className="space-y-1 text-sm sm:col-span-3">Student instructions <span className="text-muted-foreground">(optional)</span>
              <Textarea rows={2} maxLength={3000} value={description} onChange={event => setDescription(event.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={shuffleQuestions} onChange={event => setShuffleQuestions(event.target.checked)} />Shuffle within sections</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={shuffleOptions} onChange={event => setShuffleOptions(event.target.checked)} />Shuffle MCQ options</label>
            {mcqMarks.length > 0 && (
              <label className="flex items-center gap-2 text-sm">Negative marks per wrong MCQ
                <Input aria-describedby="penalty-help" className="h-8 w-20" inputMode="decimal" value={negativeMarks} onChange={event => setNegativeMarks(event.target.value.trim())} />
              </label>
            )}
            {mcqMarks.length > 0 && (
              <p id="penalty-help" className={`text-xs sm:col-span-3 ${penaltyError ? 'text-destructive' : 'text-muted-foreground'}`}>
                {penaltyError || 'Unanswered questions cost nothing. Use 0 for no negative marking.'}
              </p>
            )}
          </fieldset>
          <fieldset disabled={busy || loading} className="space-y-3 rounded-lg border p-4">
            <legend className="px-2 text-sm font-medium">Who takes it</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="audience" checked={!openLink} onChange={() => setOpenLink(false)} />Assigned classes</label>
              <label className="flex items-center gap-2"><input type="radio" name="audience" checked={openLink} onChange={() => setOpenLink(true)} />Anyone with the link</label>
            </div>
            {openLink ? (
              <p className="text-sm text-muted-foreground">Students register with their roll number through a link and QR code you get after publishing.</p>
            ) : <>
              {loading && <p role="status" className="text-sm text-muted-foreground">Loading cohorts…</p>}
              {cohortError && <div className="flex items-center gap-3 text-sm"><p role="alert">{cohortError}</p><Button variant="outline" size="sm" type="button" onClick={() => setLoadVersion(value => value + 1)}>Retry</Button></div>}
              {!loading && !cohortError && cohorts.length === 0 && <p className="text-sm text-muted-foreground">Import your student roster to make cohorts available, or use a link.</p>}
              {cohorts.length > 0 && <>
                <label className="block max-w-xs space-y-1 text-sm">Academic year
                  <select required value={year} onChange={event => { setYear(event.target.value); setGroupKeys([]); }} className={fieldStyle}>
                    <option value="">Choose year</option>
                    {[...new Set(cohorts.map(group => group.academic_year))].map(value => <option key={value}>{value}</option>)}
                  </select>
                </label>
                {yearGroups.length > 1 && (
                  <button type="button" className="text-xs font-semibold text-blue-700 hover:underline"
                    onClick={() => setGroupKeys(groups.length === yearGroups.length ? [] : yearGroups.map(groupKey))}>
                    {groups.length === yearGroups.length ? 'Clear all' : 'Select all'}
                  </button>
                )}
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {yearGroups.map(group => {
                    const key = groupKey(group);
                    return (
                      <label key={key} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                        <input type="checkbox" checked={groupKeys.includes(key)} onChange={event => (
                          setGroupKeys(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))
                        )} />
                        {group.department} · {group.section} <span className="ml-auto text-muted-foreground">{group.student_count} students</span>
                      </label>
                    );
                  })}
                </div>
              </>}
              <p className="text-sm font-medium">{assigned} students selected{groups.length > 60 ? ' · choose at most 60 sections' : ''}</p>
            </>}
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy || !canSchedule} onClick={() => setPreviewOpen(true)}>Preview as candidate</Button>
            <Button type="submit" size="sm" disabled={!canPublish}>{busy ? 'Publishing…' : openLink ? 'Publish and get link' : 'Publish and assign'}</Button>
          </div>
        </form>
      )}
      {previewOpen && <AssessmentCandidatePreview assessment={assessment} instructions={description}
        shuffled={shuffleQuestions || shuffleOptions} sectionTimers={sectionTimers}
        negativeMarks={step === 'schedule' && !penaltyError ? penalty : 0} onClose={() => setPreviewOpen(false)} />}
    </section>
  );
}
