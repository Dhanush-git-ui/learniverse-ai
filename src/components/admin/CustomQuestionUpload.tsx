import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Pencil, Trash2, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  createScheduledTest, downloadQuestionTemplate, listScheduledTestCohorts, previewQuestionWorkbook,
  CreatedScheduledTest, StudentCohort, WorkbookPreviewRow,
} from '@/services/adminQuestionBankService';
import { trainerTestLink } from '@/utils/trainerTestLink';

const letters = ['A', 'B', 'C', 'D'];
const columns = ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Option'];
const academicYears = ['1st Year', '2nd Year', '3rd Year', '4th Year'];
const branches = new Map([
  ['CSE', 'Computer Science Engineering (CSE)'],
  ['CSM', 'AI/ML (CSM)'],
  ['CSD', 'Data Science (CSD)'],
  ['ECE', 'ECE'],
  ['EEE', 'EEE'],
  ['MECH', 'MECH'],
]);
const sections = ['A', 'B', 'C', 'D', 'E'];
const fieldClass = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const cohortKey = (row: StudentCohort) => JSON.stringify([row.department, row.section]);
const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

function validateRows(rows: WorkbookPreviewRow[]) {
  const counts = new Map<string, number>();
  rows.forEach(({ question }) => {
    const key = normalize(question);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return rows.map(row => {
    const errors = new Set(row.import_errors);
    const prompt = normalize(row.question);
    const options = row.options.map(normalize);
    if (!prompt) errors.add('Question is required.');
    else if ((counts.get(prompt) ?? 0) > 1) errors.add('Duplicate question in this upload.');
    if (!options.every(Boolean)) errors.add('All four options are required.');
    else if (new Set(options).size !== 4) errors.add('The four options must be distinct.');
    if (row.question.length > 4000 || row.options.some(option => option.length > 1000)) {
      errors.add('Questions must be at most 4,000 characters and options at most 1,000.');
    }
    if (!letters.includes(row.correct_option.trim().toUpperCase())) errors.add('Correct Option must be A, B, C or D.');
    return [...errors];
  });
}

export function CustomQuestionUpload({ initialTitle, onBack, onCreated }: {
  initialTitle: string;
  onBack: () => void;
  onCreated: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const requestId = useRef<string | null>(null);
  const [step, setStep] = useState<'upload' | 'preview' | 'configure'>('upload');
  const [rows, setRows] = useState<WorkbookPreviewRow[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [duration, setDuration] = useState('30');
  const [marks, setMarks] = useState('1');
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleOptions, setShuffleOptions] = useState(false);
  const [cohorts, setCohorts] = useState<StudentCohort[]>([]);
  const [year, setYear] = useState('');
  const [department, setDepartment] = useState('');
  const [section, setSection] = useState('');
  const [selected, setSelected] = useState<StudentCohort[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedScheduledTest | null>(null);
  const rowErrors = useMemo(() => validateRows(rows), [rows]);
  const invalid = rowErrors.filter(issues => issues.length).length;
  const assigned = selected.reduce((count, group) => count + group.student_count, 0);
  const years = [...new Set([...academicYears, ...cohorts.map(cohort => cohort.academic_year)])];
  const departments = [...new Set([...branches.keys(), ...cohorts.map(cohort => cohort.department)])];
  const sectionOptions = [...new Set([...sections, ...cohorts.map(cohort => cohort.section)])];
  const activeGroup = cohorts.find(group => group.academic_year === year
    && group.department === department
    && group.section === section
    && group.student_count > 0);

  const upload = async (file: File) => {
    setError('');
    setUploading(true);
    try {
      const preview = await previewQuestionWorkbook(file);
      setFileName(file.name);
      setRows(preview.rows);
      setEditing(null);
      setStep('preview');
    } catch (failure) {
      setError(message(failure, 'Could not read this workbook.'));
    } finally {
      setUploading(false);
    }
  };

  const download = async () => {
    setError('');
    setDownloading(true);
    try {
      await downloadQuestionTemplate();
    } catch (failure) {
      setError(message(failure, 'Could not download the template.'));
    } finally {
      setDownloading(false);
    }
  };

  const updateRow = (rowNumber: number, changes: Partial<WorkbookPreviewRow>) => {
    setRows(current => current.map(row => row.row_number === rowNumber ? { ...row, ...changes, import_errors: [] } : row));
  };

  const configure = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await listScheduledTestCohorts();
      setCohorts(data.groups);
      setSelected(current => data.groups.filter(group => group.academic_year === year
        && group.student_count > 0
        && current.some(item => cohortKey(item) === cohortKey(group))));
      setStep('configure');
    } catch (failure) {
      setError(message(failure, 'Could not load student cohorts.'));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    setError('');
    try {
      requestId.current ??= crypto.randomUUID();
      setCreated(await createScheduledTest({
        request_id: requestId.current,
        title: title.trim(),
        description: description.trim(),
        academic_year: year,
        groups: selected.map(group => ({ department: group.department, section: group.section })),
        scheduled_date: date,
        start_time: startTime,
        end_time: endTime,
        duration_minutes: Number(duration),
        marks_per_question: marks,
        shuffle_questions: shuffleQuestions,
        shuffle_options: shuffleOptions,
        questions: rows.map(({ row_number, question, options, correct_option }) => ({
          row_number, question, options, correct_option,
        })),
      }));
    } catch (failure) {
      setError(message(failure, 'Could not create the assessment.'));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  };

  if (created) {
    return (
      <section role="status" className="mx-auto max-w-2xl space-y-4 rounded-2xl border bg-card p-8 text-card-foreground">
        <CheckCircle2 className="h-8 w-8 text-emerald-600" aria-hidden="true" />
        <h2 className="text-2xl font-bold">Assessment scheduled</h2>
        <p><strong>{created.title}</strong> assigned to {created.assigned_count} students with {created.question_count} questions.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onCreated}>Back to assessments</Button>
          <Button asChild variant="outline"><a href={trainerTestLink(created.id)} target="_blank" rel="noreferrer">Open candidate link</a></Button>
        </div>
      </section>
    );
  }

  const goBack = () => {
    setError('');
    if (step === 'configure') setStep('preview');
    else if (step === 'preview') setStep('upload');
    else onBack();
  };

  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-6 text-foreground sm:px-6" aria-labelledby="upload-title">
      <header className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="ghost" size="icon" aria-label="Back" disabled={busy || uploading} onClick={goBack}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h2 id="upload-title" className="text-2xl font-bold">Custom Questions</h2>
          <p className="text-sm text-muted-foreground">Upload Excel questions and schedule an assessment for selected students.</p>
        </div>
      </header>
      <ol className="flex flex-wrap gap-x-6 gap-y-2 border-b pb-3 text-sm text-muted-foreground">
        {(['upload', 'preview', 'configure'] as const).map((item, index) => (
          <li key={item} aria-current={item === step ? 'step' : undefined} className={item === step ? 'font-semibold text-primary' : ''}>
            {index + 1}. {item === 'upload' ? 'Upload' : item === 'preview' ? 'Validate and preview' : 'Configure and assign'}
          </li>
        ))}
      </ol>
      {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

      {step === 'upload' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-xl text-sm text-muted-foreground">Use one worksheet with these headers in row 1. Enter four distinct options and one correct letter per row. Replace or remove the example rows before uploading.</p>
            <Button variant="outline" onClick={download} disabled={downloading}><Download className="mr-2 h-4 w-4" />{downloading ? 'Downloading…' : 'Download Excel template'}</Button>
          </div>
          <ul className="flex flex-wrap gap-2 text-xs">{columns.map(column => <li key={column} className="rounded bg-muted px-2 py-1">{column}</li>)}</ul>
          <div
            className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-primary/30 bg-card p-6 text-center"
            onDragOver={event => event.preventDefault()}
            onDrop={event => {
              event.preventDefault();
              if (uploading) return;
              if (event.dataTransfer.files.length !== 1) {
                setError('Drop one Excel workbook at a time.');
                return;
              }
              void upload(event.dataTransfer.files[0]);
            }}
          >
            <UploadCloud className="h-9 w-9 text-primary" aria-hidden="true" />
            <p className="font-semibold">Drag and drop your Excel file here</p>
            <p className="text-sm text-muted-foreground">.xlsx or .xls, up to 5 MB and 500 questions</p>
            <input ref={fileInput} aria-label="Excel workbook" type="file" accept=".xlsx,.xls" className="sr-only" disabled={uploading}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void upload(file);
              }} />
            <Button onClick={() => fileInput.current?.click()} disabled={uploading}>{uploading ? 'Validating workbook…' : 'Browse files'}</Button>
          </div>
        </div>
      )}

      {step === 'preview' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
            <FileSpreadsheet className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="font-semibold">{fileName}</span>
            <span>{rows.length - invalid} valid</span>
            <span className={invalid ? 'font-semibold text-destructive' : 'text-muted-foreground'}>{invalid} invalid</span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setStep('upload')} className="ml-auto">Replace workbook</Button>
          </div>
          {rows.length === 0 && <p>No questions remain. Upload a workbook to continue.</p>}
          <ol className="max-h-[60vh] space-y-3 overflow-auto pr-1">
            {rows.map((row, index) => (
              <li key={row.row_number} className="space-y-3 rounded-xl border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="font-semibold">Excel row {row.row_number}</span>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" aria-label={`Edit row ${row.row_number}`} onClick={() => setEditing(editing === row.row_number ? null : row.row_number)}>
                      <Pencil className="h-4 w-4" />{editing === row.row_number ? 'Done' : 'Edit'}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete row ${row.row_number}`} onClick={() => setRows(current => current.filter(item => item.row_number !== row.row_number))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                {editing === row.row_number ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="sm:col-span-2">Question <textarea className={fieldClass} value={row.question} maxLength={4000}
                      onChange={event => updateRow(row.row_number, { question: event.target.value })} /></label>
                    {letters.map((letter, optionIndex) => (
                      <label key={letter}>Option {letter}<Input value={row.options[optionIndex]} maxLength={1000}
                        onChange={event => updateRow(row.row_number, { options: row.options.map((option, i) => i === optionIndex ? event.target.value : option) })} /></label>
                    ))}
                    <label>Correct Option <select className={fieldClass} value={letters.includes(row.correct_option.toUpperCase()) ? row.correct_option.toUpperCase() : ''}
                      onChange={event => updateRow(row.row_number, { correct_option: event.target.value })}>
                      <option value="">Choose an option</option>
                      {letters.map(letter => <option key={letter}>{letter}</option>)}
                    </select></label>
                  </div>
                ) : (
                  <div className="space-y-1 break-words">
                    <p className="font-medium">{row.question || 'Missing question'}</p>
                    <p className="text-muted-foreground">{row.options.map((option, i) => `${letters[i]}. ${option || 'Missing'}`).join(' · ')}</p>
                    <p>Correct option {row.correct_option || 'missing'}</p>
                  </div>
                )}
                {rowErrors[index].length > 0 && <ul className="list-disc pl-5 text-destructive">{rowErrors[index].map(issue => <li key={issue}>{issue}</li>)}</ul>}
              </li>
            ))}
          </ol>
          <Button disabled={!rows.length || invalid > 0 || busy} onClick={configure}>{busy ? 'Loading student cohorts…' : 'Confirm questions'}</Button>
        </div>
      )}

      {step === 'configure' && (
        <form className="space-y-6" onSubmit={event => {
          event.preventDefault();
          if (!date || !startTime || !endTime) {
            setError('Enter the test date, start time, and end time.');
          } else if (startTime >= endTime) {
            setError('End time must be after start time.');
          } else if (assigned > 0 && !invalid && rows.length) {
            setError('');
            setConfirming(true);
          }
        }}>
          <fieldset className="grid gap-4 rounded-xl border bg-card p-4 text-sm sm:grid-cols-3">
            <legend className="px-2 font-semibold">Test details and schedule (Asia/Kolkata)</legend>
            <label className="space-y-1 sm:col-span-3">Test name<Input required minLength={2} maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
            <label className="space-y-1 sm:col-span-3">Test description<textarea className={fieldClass} value={description} maxLength={3000} onChange={event => setDescription(event.target.value)} /></label>
            <label>Test date <span className="text-muted-foreground">(required)</span><Input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
            <label>Start time <span className="text-muted-foreground">(required)</span><Input required type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
            <label>End time <span className="text-muted-foreground">(required)</span><Input required type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
            <label>Duration (minutes)<Input required type="number" min={1} max={480} value={duration} onChange={event => setDuration(event.target.value)} /></label>
            <label>Marks per question<Input required type="number" min={0.01} max={100} step={0.01} value={marks} onChange={event => setMarks(event.target.value)} /></label>
            <label>Total marks<output className="block px-1 py-2 font-semibold">{(rows.length * (Number(marks) || 0)).toFixed(2)}</output></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleQuestions} onChange={event => setShuffleQuestions(event.target.checked)} /> Shuffle questions</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleOptions} onChange={event => setShuffleOptions(event.target.checked)} /> Shuffle options</label>
          </fieldset>
          <fieldset className="space-y-3 rounded-xl border bg-card p-4 text-sm">
            <legend className="px-2 font-semibold">Select students</legend>
            {cohorts.length === 0 && <p role="status" className="text-muted-foreground">Import the student roster with year, branch, and section to assign tests.</p>}
            <div className="grid gap-3 sm:grid-cols-3">
              <label>Academic year<select className={fieldClass} value={year} onChange={event => {
                setYear(event.target.value);
                setSelected([]);
              }}><option value="">Choose a year</option>{years.map(value => <option key={value}>{value}</option>)}</select></label>
              <label>Branch<select className={fieldClass} value={department} onChange={event => setDepartment(event.target.value)}>
                <option value="">Choose a branch</option>{departments.map(value => <option key={value} value={value}>{branches.get(value) ?? value}</option>)}</select></label>
              <label>Section<select className={fieldClass} value={section} onChange={event => setSection(event.target.value)}>
                <option value="">Choose a section</option>{sectionOptions.map(value => <option key={value}>{value}</option>)}</select></label>
            </div>
            {year && department && section && !activeGroup && <p role="status" className="text-muted-foreground">No students are registered for this year, branch, and section.</p>}
            <Button type="button" variant="outline" disabled={!activeGroup || selected.some(group => cohortKey(group) === cohortKey(activeGroup))}
              onClick={() => {
                if (activeGroup) setSelected(current => [...current, activeGroup]);
              }}>Add section</Button>
            {!!selected.length && <ul className="flex flex-wrap gap-2">
              {selected.map(group => <li key={cohortKey(group)} className="flex items-center gap-2 rounded bg-muted px-2 py-1">
                <span>{branches.get(group.department) ?? group.department} · {group.section} · {group.student_count} students</span>
                <button type="button" className="rounded px-1 font-semibold text-destructive hover:underline" aria-label={`Remove ${group.department} section ${group.section}`}
                  onClick={() => setSelected(current => current.filter(item => cohortKey(item) !== cohortKey(group)))}>×</button>
              </li>)}
            </ul>}
            <p className="font-semibold" aria-live="polite">{assigned} students selected</p>
          </fieldset>
          <Button type="submit" disabled={!assigned || !rows.length || invalid > 0 || busy}>Create test</Button>
        </form>
      )}
      <AlertDialog open={confirming} onOpenChange={value => { if (!busy) setConfirming(value); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Schedule this assessment?</AlertDialogTitle>
            <AlertDialogDescription>{rows.length} uploaded questions will be assigned to {assigned} students in the selected groups. Only those students can start during the scheduled window.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Review settings</AlertDialogCancel>
            <Button disabled={busy} onClick={publish}>{busy ? 'Creating test…' : 'Confirm and create'}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
