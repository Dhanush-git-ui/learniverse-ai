import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  editScheduledTest, getScheduledTestQuestions, listScheduledTestCohorts, reconductTest, restartTest, saveScheduledTestQuestions,
  type QuestionEdit, type ScheduledQuestion, type StudentCohort,
} from '../../services/adminQuestionBankService';
import type { AdminAssessment } from '../../types/adminAssessment';
import { kolkataParts, kolkataToday, parseRollNumbers } from '../../utils/adminAssessment';

const fieldStyle = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const LETTERS = 'ABCD';
const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

type Audience = { year: string; groupKeys: string[]; rolls: string };
const groupKey = (group: Pick<StudentCohort, 'department' | 'section'>) => JSON.stringify([group.department, group.section]);

function useCohorts(enabled: boolean) {
  const [cohorts, setCohorts] = useState<StudentCohort[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listScheduledTestCohorts()
      .then(({ groups }) => { if (!cancelled) setCohorts(groups); })
      .catch(cause => { if (!cancelled) setError(errorText(cause, 'Could not load classes.')); });
    return () => { cancelled = true; };
  }, [enabled]);
  return { cohorts, error };
}

function selectedGroups(cohorts: StudentCohort[], audience: Audience) {
  return cohorts.filter(group => group.academic_year === audience.year && audience.groupKeys.includes(groupKey(group)));
}

/** Classes and roll numbers for a test's students. */
function AudienceFields({ cohorts, error, value, onChange }: {
  cohorts: StudentCohort[]; error: string; value: Audience; onChange: (next: Audience) => void;
}) {
  const yearGroups = cohorts.filter(group => group.academic_year === value.year);
  const chosen = selectedGroups(cohorts, value);
  const count = chosen.reduce((sum, group) => sum + group.student_count, 0) + parseRollNumbers(value.rolls).length;
  return (
    <div className="space-y-2">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {cohorts.length > 0 && <label className="block max-w-xs space-y-1 text-sm">Academic year
        <select value={value.year} className={fieldStyle}
          onChange={event => onChange({ ...value, year: event.target.value, groupKeys: [] })}>
          <option value="">Choose year</option>
          {[...new Set(cohorts.map(group => group.academic_year))].map(year => <option key={year}>{year}</option>)}
        </select>
      </label>}
      {yearGroups.length > 0 && <div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
        {yearGroups.map(group => {
          const key = groupKey(group);
          return <label key={key} className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
            <input type="checkbox" checked={value.groupKeys.includes(key)} onChange={event => onChange({
              ...value, groupKeys: event.target.checked ? [...value.groupKeys, key] : value.groupKeys.filter(item => item !== key),
            })} />
            {group.department} · {group.section}<span className="ml-auto text-muted-foreground">{group.student_count}</span>
          </label>;
        })}
      </div>}
      <label className="block space-y-1 text-sm">Roll numbers <span className="text-muted-foreground">(optional, one per line or comma separated)</span>
        <Textarea rows={3} value={value.rolls} onChange={event => onChange({ ...value, rolls: event.target.value })} />
      </label>
      <p className="text-xs text-muted-foreground">About {count} students selected.</p>
    </div>
  );
}

function audiencePayload(cohorts: StudentCohort[], audience: Audience) {
  const groups = selectedGroups(cohorts, audience).map(({ department, section }) => ({ department, section }));
  return { academic_year: groups.length ? audience.year : '', groups, roll_numbers: parseRollNumbers(audience.rolls) };
}

const emptyAudience: Audience = { year: '', groupKeys: [], rolls: '' };

/** Edit a published test's details: name, instructions, window, shuffling and students. */
export function EditTestDialog({ test, onClose, onSaved, onRestart }: {
  test: AdminAssessment; onClose: () => void; onSaved: (message: string) => void;
  /** Opens the restart dialog for a test students have started. */
  onRestart?: () => void;
}) {
  const opens = kolkataParts(test.scheduledStartsAt);
  const closes = kolkataParts(test.scheduledEndsAt);
  const started = (test.attemptCount ?? 0) > 0;
  const [title, setTitle] = useState(test.title);
  const [description, setDescription] = useState(test.description ?? '');
  const [date, setDate] = useState(opens.date);
  const [start, setStart] = useState(opens.time);
  const [end, setEnd] = useState(closes.time);
  const [shuffleQuestions, setShuffleQuestions] = useState(!!test.shuffleQuestions);
  const [shuffleOptions, setShuffleOptions] = useState(!!test.shuffleOptions);
  const [mode, setMode] = useState<'keep' | 'add' | 'replace'>('keep');
  const [audience, setAudience] = useState<Audience>(emptyAudience);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { cohorts, error: cohortError } = useCohorts(mode !== 'keep');

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await editScheduledTest(test.id, {
        title: title.trim(), description, scheduled_date: date, start_time: start, end_time: end,
        shuffle_questions: shuffleQuestions, shuffle_options: shuffleOptions,
        audience: mode === 'keep' ? { mode } : { mode, ...audiencePayload(cohorts, audience) },
      });
      onSaved(`Saved ${result.title}.${mode !== 'keep' ? ` ${result.assigned_count} students assigned.` : ''}`);
    } catch (cause) {
      setError(errorText(cause, 'Could not save the changes.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit test details</DialogTitle>
          <DialogDescription>
            {started
              ? `${test.attemptCount} student(s) have started. You can rename it, change instructions, extend the closing time or add students. Their attempts are not affected.`
              : 'No one has started yet, so you can change anything here.'}
            {started && onRestart && <> To change the rest, <button type="button" className="font-medium text-blue-700 hover:underline" onClick={onRestart}>restart the test</button> for everyone first.</>}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
          <label className="block space-y-1 text-sm">Test name
            <Input value={title} maxLength={200} onChange={event => setTitle(event.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm">Date
              <Input type="date" value={date} disabled={started} onChange={event => setDate(event.target.value)} />
            </label>
            <label className="space-y-1 text-sm">Opens (IST)
              <Input type="time" step={1} value={start} disabled={started} onChange={event => setStart(event.target.value)} />
            </label>
            <label className="space-y-1 text-sm">Closes (IST)
              <Input type="time" step={1} value={end} onChange={event => setEnd(event.target.value)} />
            </label>
          </div>
          <label className="block space-y-1 text-sm">Student instructions
            <Textarea rows={2} maxLength={3000} value={description} onChange={event => setDescription(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" disabled={started} checked={shuffleQuestions} onChange={event => setShuffleQuestions(event.target.checked)} />Shuffle within sections</label>
            <label className="flex items-center gap-2"><input type="checkbox" disabled={started} checked={shuffleOptions} onChange={event => setShuffleOptions(event.target.checked)} />Shuffle MCQ options</label>
          </div>
          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Students</legend>
            <p className="text-sm text-muted-foreground">{test.openRegistration ? 'Students register through the link.' : `${test.assignedCount ?? 0} students assigned.`}</p>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="audience-mode" checked={mode === 'keep'} onChange={() => setMode('keep')} />Keep as is</label>
              {!test.openRegistration && <label className="flex items-center gap-2"><input type="radio" name="audience-mode" checked={mode === 'add'} onChange={() => setMode('add')} />Add students</label>}
              {!started && <label className="flex items-center gap-2"><input type="radio" name="audience-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />Replace the list</label>}
            </div>
            {mode !== 'keep' && <AudienceFields cohorts={cohorts} error={cohortError} value={audience} onChange={setAudience} />}
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || title.trim().length < 2 || !date || !start || !end}>{busy ? 'Saving…' : 'Save changes'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type DraftQuestion = ScheduledQuestion & { key: string; marksText: string; answersText: string };

function toDraft(question: ScheduledQuestion): DraftQuestion {
  return { ...question, key: question.id, marksText: String(question.marks ?? 1),
    answersText: (question.accepted_answers ?? []).join('\n') };
}

/** See and change a published test's questions; read-only once a student has started. */
export function EditQuestionsDialog({ test, onClose, onSaved }: {
  test: AdminAssessment; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [questions, setQuestions] = useState<DraftQuestion[] | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const newKey = useRef(0);

  useEffect(() => {
    let cancelled = false;
    getScheduledTestQuestions(test.id).then(result => {
      if (cancelled) return;
      setAttempts(result.attempts);
      setQuestions(result.questions.map(toDraft));
    }).catch(cause => { if (!cancelled) setError(errorText(cause, 'Could not load the questions.')); });
    return () => { cancelled = true; };
  }, [test.id]);

  const locked = attempts > 0;
  const sections = useMemo(() => [...new Set((questions ?? []).map(question => question.section))], [questions]);
  const update = (key: string, change: Partial<DraftQuestion>) =>
    setQuestions(current => current?.map(question => question.key === key ? { ...question, ...change } : question) ?? null);

  const addMcq = (section: string) => {
    newKey.current += 1;
    const sibling = questions?.find(question => question.section === section);
    const added: DraftQuestion = {
      id: '', key: `new-${newKey.current}`, section, question_type: 'mcq', question: '', options: ['', '', '', ''],
      correct_option: 'A', marks: sibling?.marks ?? 1, editable: true, marksText: String(sibling?.marks ?? 1), answersText: '',
    };
    setQuestions(current => {
      if (!current) return current;
      const last = current.map(question => question.section).lastIndexOf(section);
      return [...current.slice(0, last + 1), added, ...current.slice(last + 1)];
    });
  };

  const save = async () => {
    if (!questions) return;
    setBusy(true);
    setError('');
    try {
      const payload: QuestionEdit[] = questions.filter(question => question.question_type !== 'coding_slot').map(question => ({
        ...(question.id ? { id: question.id } : {}), section: question.section, question: question.question,
        options: question.options, correct_option: question.correct_option, marks: question.marksText.trim(),
        accepted_answers: question.question_type === 'fill_blank' ? question.answersText.split('\n') : undefined,
        explanation: question.explanation,
      }));
      const result = await saveScheduledTestQuestions(test.id, payload);
      onSaved(`Saved ${result.question_count} questions (${result.total_score} marks).`);
    } catch (cause) {
      setError(errorText(cause, 'Could not save the questions.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{locked ? 'Questions' : 'Edit questions'} · {test.title}</DialogTitle>
          <DialogDescription>
            {locked
              ? `${attempts} student(s) have started, so the questions are fixed for this sitting. Re-conduct the test to run a changed version.`
              : 'Change wording, options, answer keys or marks, remove questions, or add multiple-choice questions. Students see the change when they start.'}
          </DialogDescription>
        </DialogHeader>
        {!questions && !error && <p role="status" className="text-sm text-muted-foreground">Loading questions…</p>}
        {questions && <fieldset disabled={locked || busy} className="space-y-5">
          {sections.map(section => {
            const inSection = questions.filter(question => question.section === section);
            const draw = inSection.find(question => question.section_draw)?.section_draw;
            return <section key={section} className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{section || 'Questions'} <span className="font-normal text-muted-foreground">· {inSection.length} questions{draw ? `, each student gets ${Math.min(draw, inSection.length)}` : ''}</span></h3>
                {!locked && inSection.some(question => question.question_type === 'mcq') &&
                  <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => addMcq(section)}><Plus className="h-4 w-4" />Add MCQ</Button>}
              </div>
              {inSection.map((question, index) => (
                <QuestionEditor key={question.key} number={index + 1} question={question} locked={locked}
                  onChange={change => update(question.key, change)}
                  onRemove={() => setQuestions(current => current?.filter(item => item.key !== question.key) ?? null)} />
              ))}
            </section>;
          })}
        </fieldset>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{locked ? 'Close' : 'Cancel'}</Button>
          {!locked && <Button type="button" disabled={busy || !questions?.length} onClick={() => void save()}>{busy ? 'Saving…' : 'Save questions'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuestionEditor({ number, question, locked, onChange, onRemove }: {
  number: number; question: DraftQuestion; locked: boolean;
  onChange: (change: Partial<DraftQuestion>) => void; onRemove: () => void;
}) {
  if (question.question_type === 'coding_slot') {
    return <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{number}. {question.question} ({question.marks} marks)</p>;
  }
  const label = { mcq: 'Multiple choice', fill_blank: 'Fill in the blank', scenario: 'Written / SQL', coding: 'Coding' }[question.question_type] ?? question.question_type;
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Q{number} · {label}{question.topic ? ` · ${question.topic}` : ''}{question.id ? '' : ' · new'}</span>
        {!locked && <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 text-destructive" onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5" />Remove
        </Button>}
      </div>
      <Textarea aria-label={`Question ${number}`} rows={2} value={question.question} readOnly={!question.editable}
        onChange={event => onChange({ question: event.target.value })} />
      {question.question_type === 'mcq' && <div className="grid gap-1.5 sm:grid-cols-2">
        {(question.options ?? []).map((option, index) => (
          <label key={index} className="flex items-center gap-2 text-sm">
            <input type="radio" name={`correct-${question.key}`} aria-label={`Option ${LETTERS[index]} is correct`}
              checked={question.correct_option === LETTERS[index]} onChange={() => onChange({ correct_option: LETTERS[index] })} />
            <span className="w-4 font-medium">{LETTERS[index]}</span>
            <Input className="h-8" aria-label={`Option ${LETTERS[index]}`} value={option} onChange={event => onChange({
              options: (question.options ?? []).map((value, at) => at === index ? event.target.value : value),
            })} />
          </label>
        ))}
      </div>}
      {question.question_type === 'fill_blank' && <label className="block space-y-1 text-sm">Accepted answers (one per line)
        <Textarea rows={2} value={question.answersText} onChange={event => onChange({ answersText: event.target.value })} />
      </label>}
      {question.question_type === 'coding' && <p className="text-xs text-muted-foreground">Test cases stay as uploaded.</p>}
      <label className="flex items-center gap-2 text-sm">Marks
        <Input className="h-8 w-24" inputMode="decimal" value={question.marksText} onChange={event => onChange({ marksText: event.target.value })} />
        {question.penalty ? <span className="text-xs text-muted-foreground">−{question.penalty} for a wrong answer</span> : null}
      </label>
    </div>
  );
}

/** Run a published test again with the same questions, in a new window. */
export function ReconductDialog({ test, onClose, onCreated }: {
  test: AdminAssessment; onClose: () => void; onCreated: (message: string) => void;
}) {
  const [title, setTitle] = useState(`${test.title} (re-run)`.slice(0, 200));
  const [description, setDescription] = useState(test.description ?? '');
  const [date, setDate] = useState(kolkataToday());
  const original = { start: kolkataParts(test.scheduledStartsAt).time.slice(0, 5), end: kolkataParts(test.scheduledEndsAt).time.slice(0, 5) };
  const [start, setStart] = useState(original.start);
  const [end, setEnd] = useState(original.end);
  const [shuffleQuestions, setShuffleQuestions] = useState(!!test.shuffleQuestions);
  const [shuffleOptions, setShuffleOptions] = useState(!!test.shuffleOptions);
  const [who, setWho] = useState<'same' | 'choose' | 'link'>('same');
  const [audience, setAudience] = useState<Audience>(emptyAudience);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const { cohorts, error: cohortError } = useCohorts(who === 'choose');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const chosen = who === 'choose' ? audiencePayload(cohorts, audience) : { academic_year: '', groups: [], roll_numbers: [] };
      const result = await reconductTest(test.id, {
        request_id: requestId.current, title: title.trim(), description, scheduled_date: date, start_time: start, end_time: end,
        shuffle_questions: shuffleQuestions, shuffle_options: shuffleOptions,
        same_students: who === 'same', open_registration: who === 'link', ...chosen,
      });
      onCreated(`Scheduled ${result.title}${result.open_registration ? ' with a registration link' : ` for ${result.assigned_count} students`}.`);
    } catch (cause) {
      setError(errorText(cause, 'Could not schedule the test.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Re-conduct test</DialogTitle>
          <DialogDescription>Creates a new scheduled test with the same questions, marks and timers. The original test and its results stay as they are.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label className="block space-y-1 text-sm">Test name
            <Input value={title} maxLength={200} onChange={event => setTitle(event.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm">Date<Input type="date" min={kolkataToday()} value={date} onChange={event => setDate(event.target.value)} /></label>
            <label className="space-y-1 text-sm">Opens (IST)<Input type="time" value={start} onChange={event => setStart(event.target.value)} /></label>
            <label className="space-y-1 text-sm">Closes (IST)<Input type="time" value={end} onChange={event => setEnd(event.target.value)} /></label>
          </div>
          <label className="block space-y-1 text-sm">Student instructions
            <Textarea rows={2} maxLength={3000} value={description} onChange={event => setDescription(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleQuestions} onChange={event => setShuffleQuestions(event.target.checked)} />Shuffle within sections</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleOptions} onChange={event => setShuffleOptions(event.target.checked)} />Shuffle MCQ options</label>
          </div>
          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Who takes it</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="reconduct-who" checked={who === 'same'} onChange={() => setWho('same')} />
                {test.openRegistration ? 'A new registration link, like before' : `Same students (${test.assignedCount ?? 0})`}</label>
              <label className="flex items-center gap-2"><input type="radio" name="reconduct-who" checked={who === 'choose'} onChange={() => setWho('choose')} />Choose classes or roll numbers</label>
              {!test.openRegistration && <label className="flex items-center gap-2"><input type="radio" name="reconduct-who" checked={who === 'link'} onChange={() => setWho('link')} />Anyone with the link</label>}
            </div>
            {who === 'choose' && <AudienceFields cohorts={cohorts} error={cohortError} value={audience} onChange={setAudience} />}
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || title.trim().length < 2 || !date || !start || !end}>{busy ? 'Scheduling…' : 'Schedule re-run'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Restart a test for everyone who started it, or for chosen students. */
export function RestartDialog({ test, onClose, onRestarted }: {
  test: AdminAssessment; onClose: () => void; onRestarted: (message: string) => void;
}) {
  const [everyone, setEveryone] = useState(false);
  const [rolls, setRolls] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chosen = parseRollNumbers(rolls);
  const ended = !!test.scheduledEndsAt && Date.parse(test.scheduledEndsAt) <= Date.now();

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await restartTest(test.id, { everyone, roll_numbers: everyone ? [] : chosen });
      onRestarted(`Restarted ${test.title} for ${result.restarted} student(s).`
        + (result.in_progress_closed ? ` ${result.in_progress_closed} attempt(s) in progress were closed; those students reopen the link.` : '')
        + (ended ? ' The window has closed, so use Edit to set a later closing time.' : ''));
    } catch (cause) {
      setError(errorText(cause, 'Could not restart the test.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Restart test</DialogTitle>
          <DialogDescription>
            Students you restart can open the link and take {test.title} again from the start, within its window.
            Their earlier attempt is kept aside with its answers, and no longer counts in this test's results.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="restart-who" checked={!everyone} onChange={() => setEveryone(false)} />Chosen students</label>
            <label className="flex items-center gap-2"><input type="radio" name="restart-who" checked={everyone} onChange={() => setEveryone(true)} />Everyone who started ({test.attemptCount ?? 0})</label>
          </div>
          {!everyone && <label className="block space-y-1 text-sm">Roll numbers (one per line or comma separated)
            <Textarea rows={4} value={rolls} onChange={event => setRolls(event.target.value)} />
          </label>}
          <p className="text-sm text-amber-800">Anyone restarted while still writing the test has that attempt closed at once and must reopen the link.</p>
          {ended && <p className="text-sm text-muted-foreground">This test's window has closed. After restarting, use Edit to set a later closing time.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={busy || (!everyone && chosen.length === 0)}>
              {busy ? 'Restarting…' : everyone ? 'Restart for everyone' : `Restart for ${chosen.length} student(s)`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
