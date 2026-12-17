import { Fragment, useMemo, useRef, useState } from 'react';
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
import { JoinLinkCard } from './JoinLinkCard';

const letters = ['A', 'B', 'C', 'D'];
/** The template's sheets, their columns and what each type needs. Section and Marks are optional everywhere. */
const templateSheets: [string, string[], string][] = [
  ['MCQ', ['Question', 'Option A–D', 'Correct Option', 'Section', 'Marks'], 'Four options and the correct letter. MCQs without a Section go to Aptitude.'],
  ['Fill in the blank', ['Question', 'Accepted Answers', 'Section', 'Marks'], 'Accepted answers separated by |. Case and spacing do not matter.'],
  ['SQL', ['Question', 'Reference Query', 'Schema SQL', 'Keywords', 'Section', 'Marks'], 'A query that returns the same rows as the reference earns full marks; Keywords give partial credit. Schema SQL (optional) creates your own tables.'],
  ['Coding', ['Question', 'Input Format', 'Output Format', 'Constraints', 'Test 1 Input … Test 6 Output', 'Reference Solution', 'Marks'], 'Up to six tests; the first two are shown as examples. Always its own Coding section.'],
  ['Written', ['Question', 'Model Answer', 'Keywords', 'Section', 'Marks'], 'The model answer is for reviewers; Keywords earn marks when they appear in the answer.'],
];
/** Roll numbers in pasted text or a CSV: 8 to 12 letters and digits with at least one digit, so names are skipped. */
function parseRollNumbers(text: string): string[] {
  return [...new Set(text.toUpperCase().split(/[^A-Z0-9]+/).filter(token => /^(?=.*\d)[A-Z0-9]{8,12}$/.test(token)))];
}
/** The roll-number column of a CSV: the column whose header mentions "roll", else the first column. */
function rollColumn(text: string): string {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  const cells = (line: string) => line.split(/[,;\t]/).map(cell => cell.trim().replace(/^"|"$/g, ''));
  const column = lines.length ? cells(lines[0]).findIndex(cell => /roll/i.test(cell)) : -1;
  return (column >= 0 ? lines.slice(1) : lines).map(line => cells(line)[Math.max(column, 0)] ?? '').join('\n');
}
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}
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

type Kind = 'mcq' | 'fill_blank' | 'sql' | 'coding' | 'written';
const kindAliases: Record<string, Kind> = {
  '': 'mcq', mcq: 'mcq', 'multiple choice': 'mcq', 'multiple-choice': 'mcq',
  'fill in the blank': 'fill_blank', 'fill in the blanks': 'fill_blank', 'fill-in-the-blank': 'fill_blank',
  'fill-in-the-blanks': 'fill_blank', 'fill blank': 'fill_blank', fill_blank: 'fill_blank', blank: 'fill_blank',
  sql: 'sql', 'sql query': 'sql', coding: 'coding', code: 'coding', program: 'coding', programming: 'coding',
  written: 'written', descriptive: 'written', 'short answer': 'written', scenario: 'written',
};
const kindLabels: Record<Kind, string> = { mcq: 'MCQ', fill_blank: 'Fill in the blank', sql: 'SQL', coding: 'Coding', written: 'Written' };
const defaultSections: Partial<Record<Kind, string>> = { fill_blank: 'Fill in the blank', sql: 'SQL', coding: 'Coding', written: 'Written' };
/** Rows from different sheets can share a row number. */
const rowKey = (row: WorkbookPreviewRow) => `${row.sheet ?? ''}:${row.row_number}`;
const rowLabel = (row: WorkbookPreviewRow) => row.sheet ? `${row.sheet} sheet, row ${row.row_number}` : `Excel row ${row.row_number}`;
const rowAria = (row: WorkbookPreviewRow) => `row ${row.row_number}${row.sheet ? ` of ${row.sheet}` : ''}`;
/** The question type of a row, or undefined when the Type cell is not one we know. */
const kindOf = (row: WorkbookPreviewRow): Kind | undefined => kindAliases[normalize(row.type ?? '')];
const objective = (row: WorkbookPreviewRow) => ['mcq', 'fill_blank'].includes(kindOf(row) ?? 'mcq');
const sectionName = (row: WorkbookPreviewRow) => (row.section ?? '').trim() || defaultSections[kindOf(row) ?? 'mcq'] || '';
/** The server puts rows with no section in "Aptitude"; that only matters once another section exists. */
const timedSectionName = (rows: WorkbookPreviewRow[], row: WorkbookPreviewRow) =>
  sectionName(row) || (rows.some(other => sectionName(other)) ? 'Aptitude' : '');
/** A value the admin typed for a section; section names can look like Object properties ("constructor"). */
const own = <T,>(record: Record<string, T>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined);
const splitList = (text: string, separator: RegExp) => text.split(separator).map(part => part.trim()).filter(Boolean);

/** 75 minutes: 25 for coding, the rest shared by question count. The admin can change any of them. */
function suggestedMinutes(rows: WorkbookPreviewRow[], names: string[], coding: number) {
  const pool = coding ? 50 : 75;
  const share = names.map(name => Math.max(1, Math.floor(pool * rows.filter(row => timedSectionName(rows, row) === name).length / rows.length)));
  if (share.length) share[0] += Math.max(0, pool - share.reduce((sum, value) => sum + value, 0));
  return Object.fromEntries([...names.map((name, i) => [name, share[i]]), ...(coding ? [['Coding', 25]] : [])]) as Record<string, number>;
}

function typeErrors(row: WorkbookPreviewRow): string[] {
  const kind = kindOf(row);
  const answer = (row.answer ?? '').trim();
  if (!kind) return ['Type must be MCQ, Fill in the blank, SQL, Coding or Written.'];
  if (kind === 'mcq') {
    const errors: string[] = [];
    // Options are compared as written: "HELLO" and "hello" are different answers.
    const options = row.options.map(option => option.trim().replace(/\s+/g, ' '));
    if (!options.every(Boolean)) errors.push('All four options are required.');
    else if (new Set(options).size !== 4) errors.push('The four options must be distinct.');
    if (!letters.includes(row.correct_option.trim().toUpperCase())) errors.push('Correct Option must be A, B, C or D.');
    return errors;
  }
  if (kind === 'fill_blank' && !splitList(answer, /[|\n]/).length) return ['Give at least one accepted Answer for the blank.'];
  if (kind === 'sql' && !answer) return ['Give the reference query in the Answer column.'];
  if (kind === 'sql' && !/^(select|with)\b/i.test(answer)) return ['The reference query must be a single SELECT (or WITH) statement.'];
  if (kind === 'coding' && !(row.tests ?? []).length) return ['Give at least one test: Test 1 Input and Test 1 Output.'];
  if (kind === 'written' && !answer && !(row.keywords ?? '').trim()) return ['Give a model Answer or Keywords so the answer can be reviewed.'];
  return [];
}

function validateRows(rows: WorkbookPreviewRow[]) {
  // MCQs and blanks each either all name a Section or all leave it empty.
  const sectioned = new Set(rows.filter(row => objective(row) && (row.section ?? '').trim()).map(kindOf));
  const counts = new Map<string, number>();
  rows.forEach(({ question }) => {
    const key = normalize(question);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return rows.map(row => {
    const errors = new Set(row.import_errors);
    // Only the server can run an uploaded schema; keep its verdict until the row is edited.
    row.errors.filter(issue => issue.includes('Schema SQL')).forEach(issue => errors.add(issue));
    const prompt = normalize(row.question);
    if (!prompt) errors.add('Question is required.');
    else if ((counts.get(prompt) ?? 0) > 1) errors.add('Duplicate question in this upload.');
    typeErrors(row).forEach(issue => errors.add(issue));
    if (row.question.length > 4000 || row.options.some(option => option.length > 1000)) {
      errors.add('Questions must be at most 4,000 characters and options at most 1,000.');
    }
    if (objective(row)) {
      if (sectioned.has(kindOf(row)) && !(row.section ?? '').trim()) {
        errors.add(`Give every ${kindLabels[kindOf(row) ?? 'mcq']} question a Section, or leave Section empty for all of them.`);
      }
      else if (['coding', 'real-world scenarios'].includes(normalize(row.section ?? ''))) {
        errors.add('This Section name is reserved. Coding questions are added automatically.');
      }
    } else if (kindOf(row) === 'coding' && (row.section ?? '').trim() && normalize(row.section ?? '') !== 'coding') {
      errors.add('Coding questions always go in the Coding section. Leave Section empty or write Coding.');
    }
    if ((row.marks ?? '').trim() && !(Number(row.marks) >= 0.5 && Number(row.marks) <= 100)) errors.add('Marks must be a number from 0.5 to 100.');
    return [...errors];
  });
}

function RowAnswer({ row }: { row: WorkbookPreviewRow }) {
  const kind = kindOf(row);
  if (kind === 'mcq' || !kind) return <>
    <p className="text-muted-foreground">{row.options.map((option, i) => `${letters[i]}. ${option || 'Missing'}`).join(' · ')}</p>
    <p>Correct option {row.correct_option || 'missing'}</p>
  </>;
  if (kind === 'fill_blank') return <p>Accepted answers: {splitList(row.answer ?? '', /[|\n]/).join(' · ') || 'missing'}</p>;
  if (kind === 'coding') return <p className="text-muted-foreground">{(row.tests ?? []).length} test cases{(row.answer ?? '').trim() ? ' · reference solution included' : ''}</p>;
  return <>
    {(row.answer ?? '').trim() && <p className="whitespace-pre-line font-mono text-xs text-muted-foreground">{kind === 'sql' ? 'Reference query: ' : 'Model answer: '}{row.answer}</p>}
    {kind === 'sql' && <p className="text-muted-foreground">{(row.schema_sql ?? '').trim() ? 'Runs on the tables in Schema SQL' : 'Runs on the built-in Employee/Department tables'}</p>}
    {(row.keywords ?? '').trim() && <p className="text-muted-foreground">Keywords: {splitList(row.keywords ?? '', /[\n,;]/).join(', ')}</p>}
  </>;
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
  const [editing, setEditing] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [duration, setDuration] = useState('75');
  const [marks, setMarks] = useState('1');
  const [negativeMarks, setNegativeMarks] = useState('0.25');
  const [codingCount, setCodingCount] = useState(0);
  const [codingMarks, setCodingMarks] = useState('20');
  const [sectionTimer, setSectionTimer] = useState(true);
  // Questions each student gets per section; empty means all of them.
  const [draws, setDraws] = useState<Record<string, string>>({});
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [cohorts, setCohorts] = useState<StudentCohort[]>([]);
  const [year, setYear] = useState('');
  const [department, setDepartment] = useState('');
  const [section, setSection] = useState('');
  const [selected, setSelected] = useState<StudentCohort[]>([]);
  const [openRegistration, setOpenRegistration] = useState(false);
  const [rollText, setRollText] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedScheduledTest | null>(null);
  const rowErrors = useMemo(() => validateRows(rows), [rows]);
  const invalid = rowErrors.filter(issues => issues.length).length;
  const inSections = selected.reduce((count, group) => count + group.student_count, 0);
  const rollNumbers = useMemo(() => parseRollNumbers(rollText), [rollText]);
  // Roll numbers already in a selected section are counted once by the server; this is the upper bound.
  const assigned = inSections + rollNumbers.length;
  const sectionNames = [...new Set(rows.map(row => timedSectionName(rows, row)).filter(Boolean))];
  const ownCoding = rows.some(row => kindOf(row) === 'coding');
  const timedSections = sectionNames.length ? [...sectionNames, ...(codingCount && !sectionNames.includes('Coding') ? ['Coding'] : [])] : [];
  const timed = sectionTimer && timedSections.length > 0;
  const suggested = suggestedMinutes(rows, sectionNames, codingCount);
  const minutesFor = (name: string) => own(minutes, name) ?? String(own(suggested, name) ?? 1);
  const testMinutes = timed ? timedSections.reduce((sum, name) => sum + (Number(minutesFor(name)) || 0), 0) : Number(duration);
  const rowMarks = (row: WorkbookPreviewRow) => {
    if ((row.marks ?? '').trim()) return Number(row.marks) || 0;
    const kind = kindOf(row);
    if (kind === 'coding') return Number(codingMarks) || 0;
    return kind === 'sql' || kind === 'written' ? 10 : Number(marks) || 0;
  };
  // The server puts rows without a Section in "Aptitude".
  // A Map, so a section named like an Object property ("constructor") is still its own pool.
  const pools = Object.fromEntries(rows.reduce((found, row) => {
    const name = sectionName(row) || 'Aptitude';
    return found.set(name, [...(found.get(name) ?? []), row]);
  }, new Map<string, WorkbookPreviewRow[]>()));
  const drawFor = (name: string) => {
    const value = Number(own(draws, name));
    return Number.isInteger(value) && value >= 1 && value < pools[name].length ? value : null;
  };
  const sectionDraws = Object.fromEntries(Object.keys(pools).flatMap(name => drawFor(name) ? [[name, drawFor(name)!]] : []));
  const dealtCount = Object.entries(pools).reduce((sum, [name, pool]) => sum + (drawFor(name) ?? pool.length), 0);
  const unequalDraws = Object.keys(sectionDraws).filter(name => new Set(pools[name].map(rowMarks)).size > 1);
  const totalMarks = Object.entries(pools).reduce((sum, [name, pool]) => sum + (drawFor(name)
    ? drawFor(name)! * rowMarks(pool[0]) : pool.reduce((part, row) => part + rowMarks(row), 0)), 0)
    + codingCount * (Number(codingMarks) || 0);
  const typeCounts = Object.entries(rows.reduce<Record<string, number>>((counts, row) => {
    const label = kindLabels[kindOf(row) ?? 'mcq'];
    return { ...counts, [label]: (counts[label] ?? 0) + 1 };
  }, {}));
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
      setCodingCount(preview.coding_questions ?? 0);
      setMinutes({});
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

  const updateRow = (key: string, changes: Partial<WorkbookPreviewRow>) => {
    setRows(current => current.map(row => rowKey(row) === key ? { ...row, ...changes, import_errors: [], errors: [] } : row));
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
        academic_year: openRegistration ? '' : year,
        groups: openRegistration ? [] : selected.map(group => ({ department: group.department, section: group.section })),
        ...(!openRegistration && rollNumbers.length ? { roll_numbers: rollNumbers } : {}),
        ...(openRegistration ? { open_registration: true } : {}),
        scheduled_date: date,
        start_time: startTime,
        end_time: endTime,
        duration_minutes: testMinutes,
        marks_per_question: marks,
        negative_marks: negativeMarks || '0',
        ...(codingCount || ownCoding ? { coding_marks_per_question: Number(codingMarks) } : {}),
        ...(Object.keys(sectionDraws).length ? { section_draws: sectionDraws } : {}),
        ...(timed ? { section_minutes: Object.fromEntries(timedSections.map(name => [name, Number(minutesFor(name))])) } : {}),
        shuffle_questions: shuffleQuestions,
        shuffle_options: shuffleOptions,
        questions: rows.map(({ errors: _errors, import_errors: _imported, section: name, ...row }) => ({
          ...row, ...(name?.trim() ? { section: name.trim() } : {}),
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
        {created.open_registration ? <>
          <p><strong>{created.title}</strong> is ready with {created.question_count} questions. Students register through this link or QR code during the test window.</p>
          <JoinLinkCard testId={created.id} title={created.title} />
        </> : <p><strong>{created.title}</strong> assigned to {created.assigned_count} students with {created.question_count} questions.</p>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={onCreated}>Back to assessments</Button>
          {!created.open_registration && <Button asChild variant="outline"><a href={trainerTestLink(created.id)} target="_blank" rel="noreferrer">Open candidate link</a></Button>}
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
            <p className="max-w-xl text-sm text-muted-foreground">The template has one sheet per question type: MCQ, Fill in the blank, SQL, Coding and Written. Each sheet becomes its own section of the test, and each row is one question. Keep the sheet names, leave a sheet empty when you have none of that type, and replace the example rows before uploading. A single sheet with a Type column (or only the MCQ columns) still works.</p>
            <Button variant="outline" onClick={download} disabled={downloading}><Download className="mr-2 h-4 w-4" />{downloading ? 'Downloading…' : 'Download Excel template'}</Button>
          </div>
          <dl className="grid gap-x-4 gap-y-2 text-xs text-muted-foreground sm:grid-cols-[max-content_1fr]">
            {templateSheets.map(([sheet, sheetColumns, note]) => (
              <Fragment key={sheet}>
                <dt className="font-semibold text-foreground">{sheet} sheet</dt>
                <dd className="space-y-1">
                  <ul className="flex flex-wrap gap-1">{sheetColumns.map(column => <li key={column} className="rounded bg-muted px-2 py-0.5">{column}</li>)}</ul>
                  <p>{note}</p>
                </dd>
              </Fragment>
            ))}
          </dl>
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
            {typeCounts.length > 1 && <span className="text-muted-foreground">{typeCounts.map(([label, count]) => `${count} ${label}`).join(' · ')}</span>}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setStep('upload')} className="ml-auto">Replace workbook</Button>
          </div>
          {rows.length === 0 && <p>No questions remain. Upload a workbook to continue.</p>}
          <ol className="max-h-[60vh] space-y-3 overflow-auto pr-1">
            {rows.map((row, index) => (
              <li key={rowKey(row)} className="space-y-3 rounded-xl border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p><span className="font-semibold">{rowLabel(row)}</span>
                    <span className="text-muted-foreground">{[kindOf(row) ? kindLabels[kindOf(row)!] : row.type, sectionName(row),
                      (row.marks ?? '').trim() && `${row.marks} marks`].filter(Boolean).map(part => ` · ${part}`).join('')}</span></p>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" aria-label={`Edit ${rowAria(row)}`} onClick={() => setEditing(editing === rowKey(row) ? null : rowKey(row))}>
                      <Pencil className="h-4 w-4" />{editing === rowKey(row) ? 'Done' : 'Edit'}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete ${rowAria(row)}`} onClick={() => setRows(current => current.filter(item => rowKey(item) !== rowKey(row)))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                {editing === rowKey(row) ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="sm:col-span-2">Question <textarea className={fieldClass} value={row.question} maxLength={4000}
                      onChange={event => updateRow(rowKey(row), { question: event.target.value })} /></label>
                    {kindOf(row) === 'mcq' ? <>
                    {letters.map((letter, optionIndex) => (
                      <label key={letter}>Option {letter}<Input value={row.options[optionIndex]} maxLength={1000}
                        onChange={event => updateRow(rowKey(row), { options: row.options.map((option, i) => i === optionIndex ? event.target.value : option) })} /></label>
                    ))}
                    <label>Correct Option <select className={fieldClass} value={letters.includes(row.correct_option.toUpperCase()) ? row.correct_option.toUpperCase() : ''}
                      onChange={event => updateRow(rowKey(row), { correct_option: event.target.value })}>
                      <option value="">Choose an option</option>
                      {letters.map(letter => <option key={letter}>{letter}</option>)}
                    </select></label>
                    </> : <>
                    <label className="sm:col-span-2">{kindOf(row) === 'fill_blank' ? 'Accepted answers (separate with |)' : kindOf(row) === 'sql' ? 'Reference query'
                      : kindOf(row) === 'coding' ? 'Reference solution (optional)' : 'Model answer'}<textarea className={fieldClass} value={row.answer ?? ''} maxLength={20000}
                      onChange={event => updateRow(rowKey(row), { answer: event.target.value })} /></label>
                    {(kindOf(row) === 'sql' || kindOf(row) === 'written') && <label className="sm:col-span-2">Keywords (one per line)<textarea className={fieldClass} value={row.keywords ?? ''} maxLength={2000}
                      onChange={event => updateRow(rowKey(row), { keywords: event.target.value })} /></label>}
                    {kindOf(row) === 'coding' && <p className="text-muted-foreground sm:col-span-2">Edit coding tests in the workbook and upload it again.</p>}
                    </>}
                    <label>Marks (optional)<Input value={row.marks ?? ''} inputMode="decimal" maxLength={10}
                      onChange={event => updateRow(rowKey(row), { marks: event.target.value })} /></label>
                    <label>Section (optional)<Input value={row.section ?? ''} maxLength={40}
                      onChange={event => updateRow(rowKey(row), { section: event.target.value })} /></label>
                  </div>
                ) : (
                  <div className="space-y-1 break-words">
                    <p className="whitespace-pre-line font-medium">{row.question || 'Missing question'}</p>
                    <RowAnswer row={row} />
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
          } else if (timed && (Date.parse(`2000-01-01T${endTime}`) - Date.parse(`2000-01-01T${startTime}`)) / 60000 < testMinutes) {
            setError(`The time between start and end must be at least ${testMinutes} minutes.`);
          } else if ((openRegistration || assigned > 0) && !invalid && rows.length) {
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
            <label>Duration (minutes)<Input required type="number" min={1} max={480} readOnly={timed} value={timed ? String(testMinutes) : duration} onChange={event => setDuration(event.target.value)} /></label>
            <label>Marks per question<Input required type="number" min={0.01} max={100} step={0.01} value={marks} onChange={event => setMarks(event.target.value)} /></label>
            <label>Marks lost per wrong answer<Input required type="number" min={0} max={Number(marks) || 100} step={0.01} value={negativeMarks} onChange={event => setNegativeMarks(event.target.value)} /></label>
            {codingCount > 0 && <label>Marks per coding question ({codingCount}; all test cases must pass)<Input required type="number" min={1} max={100} step={1} value={codingMarks} onChange={event => setCodingMarks(event.target.value)} /></label>}
            {ownCoding && <label>Marks per coding question (rows without their own Marks)<Input required type="number" min={1} max={100} step={1} value={codingMarks} onChange={event => setCodingMarks(event.target.value)} /></label>}
            <label>Total marks per student<output className="block px-1 py-2 font-semibold">{totalMarks.toFixed(2)}</output></label>
            <div className="space-y-2 rounded-lg border p-3 sm:col-span-3">
              <p className="font-medium">Questions per student</p>
              <p className="text-muted-foreground">Leave empty to give everyone every question. A smaller number gives each student their own random set from that section{shuffleOptions ? ', with the options shuffled' : ''}.</p>
              <div className="grid gap-3 sm:grid-cols-4">
                {Object.entries(pools).map(([name, pool]) => <label key={name}>{name} (of {pool.length})
                  <Input type="number" min={1} max={pool.length} step={1} placeholder={`All ${pool.length}`} value={own(draws, name) ?? ''}
                    onChange={event => setDraws(current => ({ ...current, [name]: event.target.value }))} /></label>)}
              </div>
              <p className="font-semibold" aria-live="polite">Each student gets {dealtCount + codingCount} questions.</p>
              {unequalDraws.length > 0 && <p role="alert" className="text-destructive">Give every question in {unequalDraws.join(', ')} the same marks to draw a random set.</p>}
            </div>
            {timedSections.length > 0 && <div className="space-y-2 rounded-lg border p-3 sm:col-span-3">
              <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={sectionTimer} onChange={event => setSectionTimer(event.target.checked)} /> Separate timer for each section</label>
              {timed && <>
                <p className="text-muted-foreground">Sections run in this order. Students cannot go back or move ahead early. Set the end time to the latest moment anyone may finish: a late starter loses time from the last section.</p>
                <div className="grid gap-3 sm:grid-cols-4">
                  {timedSections.map(name => <label key={name}>{name} (minutes)<Input required type="number" min={1} max={480} value={minutesFor(name)}
                    onChange={event => setMinutes(current => ({ ...current, [name]: event.target.value }))} /></label>)}
                </div>
              </>}
            </div>}
            <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleQuestions} onChange={event => setShuffleQuestions(event.target.checked)} /> Shuffle questions</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={shuffleOptions} onChange={event => setShuffleOptions(event.target.checked)} /> Shuffle options</label>
          </fieldset>
          <fieldset className="space-y-3 rounded-xl border bg-card p-4 text-sm">
            <legend className="px-2 font-semibold">Select students</legend>
            <label className="flex items-start gap-2 font-medium">
              <input type="checkbox" className="mt-1" checked={openRegistration} onChange={event => setOpenRegistration(event.target.checked)} />
              <span>Students register with a link or QR code (for another college)
                <span className="block font-normal text-muted-foreground">No student list is needed. Anyone who has the link can register during the test window.</span>
              </span>
            </label>
            {!openRegistration && <>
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
            <div className="space-y-2 border-t pt-3">
              <label className="block space-y-1">Roll numbers (a training group or any list of students)
                <textarea className={`${fieldClass} min-h-24 font-mono`} value={rollText} placeholder="One roll number per line, or separated by commas"
                  onChange={event => setRollText(event.target.value)} />
              </label>
              <label className="block text-muted-foreground">Or load them from a .csv or .txt file (only the Roll Number column, or else the first column, is read)
                <input type="file" accept=".csv,.txt,text/csv,text/plain" className="mt-1 block text-sm" aria-label="Roll number file"
                  onChange={async event => {
                    const file = event.target.files?.[0];
                    const input = event.target;
                    if (!file) return;
                    input.value = '';
                    try {
                      const text = await readText(file);
                      setRollText(current => [current.trim(), rollColumn(text).trim()].filter(Boolean).join('\n'));
                    } catch {
                      setError('Could not read that file. Save it as .csv or .txt and try again.');
                    }
                  }} />
              </label>
              {!!rollNumbers.length && <p className="text-muted-foreground">{rollNumbers.length} roll numbers found.
                <button type="button" className="ml-2 font-semibold text-destructive hover:underline" onClick={() => setRollText('')}>Clear</button></p>}
            </div>
            <p className="font-semibold" aria-live="polite">{rollNumbers.length && inSections
              ? `Up to ${assigned} students selected (${inSections} in sections, ${rollNumbers.length} by roll number)`
              : `${assigned} students selected`}</p>
            </>}
          </fieldset>
          <Button type="submit" disabled={!(openRegistration || assigned) || !rows.length || invalid > 0 || unequalDraws.length > 0 || busy}>Create test</Button>
        </form>
      )}
      <AlertDialog open={confirming} onOpenChange={value => { if (!busy) setConfirming(value); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Schedule this assessment?</AlertDialogTitle>
            <AlertDialogDescription>{openRegistration
              ? `${rows.length} uploaded questions. Anyone with the registration link can register and start during the scheduled window.`
              : `${rows.length} uploaded questions will be assigned to ${rollNumbers.length && inSections ? 'up to ' : ''}${assigned} students${rollNumbers.length ? '' : ' in the selected groups'}. Only those students can start during the scheduled window.`}</AlertDialogDescription>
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
