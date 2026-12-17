import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CustomQuestionUpload } from '@/components/admin/CustomQuestionUpload';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('lets admins choose section, branch, and year in any order before students are imported', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/custom-tests/preview')) {
      return Response.json({ rows: [{
        row_number: 2,
        question: 'Which answer is correct?',
        options: ['One', 'Two', 'Three', 'Four'],
        correct_option: 'B',
        errors: [],
        import_errors: [],
      }] });
    }
    if (url.endsWith('/custom-tests/audiences')) return Response.json({ groups: [] });
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CustomQuestionUpload initialTitle="Cohort assessment" onBack={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Excel workbook'), { target: { files: [new File(['synthetic'], 'questions.xlsx')] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm questions' }));

  const year = await screen.findByLabelText('Academic year');
  const branch = screen.getByLabelText('Branch');
  const section = screen.getByLabelText('Section');
  const optionValues = (field: HTMLElement) => within(field).getAllByRole<HTMLOptionElement>('option').map(option => option.value);

  expect(optionValues(year)).toEqual(['', '1st Year', '2nd Year', '3rd Year', '4th Year']);
  expect(branch).toBeEnabled();
  expect(optionValues(branch)).toEqual(['', 'CSE', 'CSM', 'CSD', 'ECE', 'EEE', 'MECH']);
  expect(section).toBeEnabled();
  expect(optionValues(section)).toEqual(['', 'A', 'B', 'C', 'D', 'E']);
  fireEvent.change(section, { target: { value: 'E' } });
  fireEvent.change(branch, { target: { value: 'CSM' } });
  fireEvent.change(year, { target: { value: '4th Year' } });
  expect(branch).toHaveValue('CSM');
  expect(section).toHaveValue('E');
  expect(screen.getByText('No students are registered for this year, branch, and section.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add section' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Create test' })).toBeDisabled();
});

it('repairs invalid rows before scheduling the confirmed questions for multiple cohorts', async () => {
  const create = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/custom-tests/preview')) {
      expect(options?.body).toBeInstanceOf(File);
      return Response.json({ rows: [{
        row_number: 3,
        question: 'Which answer is correct?',
        options: ['One', '', 'Three', 'Four'],
        correct_option: 'E',
        errors: ['All four options are required.', 'Correct Option must be A, B, C or D.'],
        import_errors: [],
      }] });
    }
    if (url.endsWith('/custom-tests/audiences')) {
      return Response.json({ groups: [
        { academic_year: '3rd Year', department: 'CSE', section: 'A', student_count: 2 },
        { academic_year: '3rd Year', department: 'ECE', section: 'B', student_count: 3 },
      ] });
    }
    if (url.endsWith('/custom-tests') && options?.method === 'POST') {
      const payload = JSON.parse(String(options.body));
      create(payload);
      return Response.json({ id: 'scheduled-test', title: payload.title, question_count: 1, assigned_count: 5 });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CustomQuestionUpload initialTitle="Cohort assessment" onBack={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Excel workbook'), { target: { files: [new File(['synthetic'], 'questions.xlsx')] } });
  expect(await screen.findByText('Excel row 3')).toBeInTheDocument();
  expect(screen.getByText('1 invalid')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Confirm questions' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Edit row 3' }));
  fireEvent.change(screen.getByLabelText('Option B'), { target: { value: 'Two' } });
  fireEvent.change(screen.getByLabelText('Correct Option'), { target: { value: 'B' } });
  expect(screen.getByText('1 valid')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm questions' }));
  await screen.findByText('Select students');

  fireEvent.change(screen.getByLabelText('Academic year'), { target: { value: '3rd Year' } });
  fireEvent.change(screen.getByLabelText('Branch'), { target: { value: 'CSE' } });
  fireEvent.change(screen.getByLabelText('Section'), { target: { value: 'A' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
  fireEvent.change(screen.getByLabelText('Branch'), { target: { value: 'ECE' } });
  fireEvent.change(screen.getByLabelText('Section'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
  expect(screen.getByText('5 students selected')).toBeInTheDocument();

  const createButton = screen.getByRole('button', { name: 'Create test' });
  const testDate = screen.getByLabelText('Test date (required)');
  const startTime = screen.getByLabelText('Start time (required)');
  const endTime = screen.getByLabelText('End time (required)');
  const scheduleFields = [[testDate, '2030-02-01'], [startTime, '10:00'], [endTime, '11:00']] as const;
  for (const [field, value] of scheduleFields) {
    expect(field).toBeRequired();
    fireEvent.change(field, { target: { value } });
  }
  for (const [field, value] of scheduleFields) {
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(createButton);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value } });
  }
  fireEvent.change(endTime, { target: { value: '09:00' } });
  fireEvent.click(createButton);
  expect(screen.getByRole('alert')).toHaveTextContent('End time must be after start time.');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

  fireEvent.change(endTime, { target: { value: '11:00' } });
  fireEvent.click(createButton);
  expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(await screen.findByText('Assessment scheduled')).toBeInTheDocument();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    academic_year: '3rd Year',
    scheduled_date: '2030-02-01',
    start_time: '10:00',
    end_time: '11:00',
    groups: [{ department: 'CSE', section: 'A' }, { department: 'ECE', section: 'B' }],
    questions: [{ row_number: 3, question: 'Which answer is correct?', options: ['One', 'Two', 'Three', 'Four'], correct_option: 'B' }],
  }));
});

it('previews and schedules a workbook with one sheet per question type', async () => {
  const create = vi.fn();
  const blank = { options: ['', '', '', ''], correct_option: '', errors: [], import_errors: [] };
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/custom-tests/preview')) {
      return Response.json({ coding_questions: 0, rows: [
        { ...blank, sheet: 'MCQ', row_number: 2, type: 'MCQ', question: 'print("hi".upper())?', options: ['HI', 'Hi', 'hi', 'Error'], correct_option: 'A' },
        { ...blank, sheet: 'Fill in the blank', row_number: 2, type: 'Fill in the blank', question: 'Rows are removed with ____.', answer: '' },
        { ...blank, sheet: 'SQL', row_number: 2, type: 'SQL', question: 'List the courses.', answer: 'SELECT title FROM courses',
          schema_sql: 'CREATE TABLE courses(title TEXT);', keywords: 'SELECT' },
        { ...blank, sheet: 'Coding', row_number: 2, type: 'Coding', question: 'Add two numbers.', marks: '4',
          tests: [{ stdin: '2 3\n', expected: '5' }] },
        { ...blank, sheet: 'Written', row_number: 2, type: 'Written', question: 'Why normalise tables?', keywords: 'redundancy', marks: '2' },
      ] });
    }
    if (url.endsWith('/custom-tests/audiences')) return Response.json({ groups: [] });
    if (url.endsWith('/custom-tests') && options?.method === 'POST') {
      const payload = JSON.parse(String(options.body));
      create(payload);
      return Response.json({ id: 'scheduled-test', title: payload.title, question_count: 5, assigned_count: 0, open_registration: true });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CustomQuestionUpload initialTitle="Mixed assessment" onBack={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Excel workbook'), { target: { files: [new File(['synthetic'], 'questions.xlsx')] } });
  expect(await screen.findByText('1 invalid')).toBeInTheDocument();
  expect(screen.getByText('Give at least one accepted Answer for the blank.')).toBeInTheDocument();
  expect(screen.getByText('1 test cases')).toBeInTheDocument();
  expect(screen.getByText('Runs on the tables in Schema SQL')).toBeInTheDocument();

  // Every sheet has a row 2; each row is still edited on its own.
  expect(screen.getByText('SQL sheet, row 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Edit row 2 of Fill in the blank' }));
  fireEvent.change(screen.getByLabelText('Accepted answers (separate with |)'), { target: { value: 'DELETE | delete from' } });
  expect(screen.getByText('5 valid')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm questions' }));
  await screen.findByText('Select students');
  fireEvent.change(screen.getByLabelText('Marks per coding question (rows without their own Marks)'), { target: { value: '10' } });
  // 1 + 1 for the objective rows, 10 for SQL by default, 4 and 2 from the rows' own Marks.
  expect(screen.getByText('18.00')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('checkbox', { name: /register with a link/ }));
  fireEvent.change(screen.getByLabelText('Test date (required)'), { target: { value: '2030-02-01' } });
  fireEvent.change(screen.getByLabelText('Start time (required)'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time (required)'), { target: { value: '12:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create test' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm and create' }));
  expect(await screen.findByText('Assessment scheduled')).toBeInTheDocument();
  const payload = create.mock.calls[0][0];
  expect(payload.coding_marks_per_question).toBe(10);
  // Each type is its own timed section; MCQs without a Section go to "Aptitude" on the server.
  expect(Object.keys(payload.section_minutes).sort()).toEqual(['Aptitude', 'Coding', 'Fill in the blank', 'SQL', 'Written']);
  expect(payload.questions.map((row: { sheet: string }) => row.sheet)).toEqual(['MCQ', 'Fill in the blank', 'SQL', 'Coding', 'Written']);
  expect(payload.questions[1]).toEqual(expect.objectContaining({ type: 'Fill in the blank', answer: 'DELETE | delete from' }));
  expect(payload.questions[2]).toEqual(expect.objectContaining({ type: 'SQL', schema_sql: 'CREATE TABLE courses(title TEXT);' }));
  expect(payload.questions[3]).toEqual(expect.objectContaining({ type: 'Coding', tests: [{ stdin: '2 3\n', expected: '5' }], marks: '4' }));
  expect(payload.questions.every((row: Record<string, unknown>) => !('errors' in row) && !('import_errors' in row))).toBe(true);
});

it('gives each student a random set of questions from a section', async () => {
  const create = vi.fn();
  const mcq = (n: number) => ({ row_number: n, section: n === 5 ? 'constructor' : 'Aptitude', question: `Pool question ${n}?`, options: ['a', 'b', 'c', 'd'], correct_option: 'A',
    errors: [], import_errors: [] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    // A section named like an Object property is its own pool.
    if (url.includes('/custom-tests/preview')) return Response.json({ coding_questions: 0, rows: [2, 3, 4, 5].map(mcq) });
    if (url.endsWith('/custom-tests/audiences')) return Response.json({ groups: [] });
    if (url.endsWith('/custom-tests') && options?.method === 'POST') {
      const payload = JSON.parse(String(options.body));
      create(payload);
      return Response.json({ id: 'scheduled-test', title: payload.title, question_count: 2, assigned_count: 0, open_registration: true });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CustomQuestionUpload initialTitle="Random set" onBack={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Excel workbook'), { target: { files: [new File(['synthetic'], 'questions.xlsx')] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm questions' }));
  await screen.findByText('Select students');
  expect(screen.getByText('Each student gets 4 questions.')).toBeInTheDocument();
  expect(screen.getByLabelText(/constructor \(of 1\)/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Aptitude \(of 3\)/), { target: { value: '2' } });
  expect(screen.getByText('Each student gets 3 questions.')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('checkbox', { name: /register with a link/ }));
  fireEvent.change(screen.getByLabelText('Test date (required)'), { target: { value: '2030-02-01' } });
  fireEvent.change(screen.getByLabelText('Start time (required)'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time (required)'), { target: { value: '12:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create test' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm and create' }));
  expect(await screen.findByText('Assessment scheduled')).toBeInTheDocument();
  expect(create.mock.calls[0][0].section_draws).toEqual({ Aptitude: 2 });
  expect(create.mock.calls[0][0].questions).toHaveLength(4);
});

it('assigns a test to the roll numbers pasted or loaded from a file', async () => {
  const create = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/custom-tests/preview')) {
      return Response.json({ coding_questions: 0, rows: [{ row_number: 2, question: 'Which is even?', options: ['1', '2', '3', '5'],
        correct_option: 'B', errors: [], import_errors: [] }] });
    }
    if (url.endsWith('/custom-tests/audiences')) return Response.json({ groups: [] });
    if (url.endsWith('/custom-tests') && options?.method === 'POST') {
      const payload = JSON.parse(String(options.body));
      create(payload);
      return Response.json({ id: 'scheduled-test', title: payload.title, question_count: 1, assigned_count: 3 });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CustomQuestionUpload initialTitle="AIML 1 test" onBack={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Excel workbook'), { target: { files: [new File(['synthetic'], 'questions.xlsx')] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm questions' }));
  await screen.findByText('Select students');
  expect(screen.getByRole('button', { name: 'Create test' })).toBeDisabled();

  fireEvent.change(screen.getByLabelText(/^Roll numbers/), { target: { value: 'synth00001, SYNTH00002\nSYNTH00001' } });
  // A CSV export: only the Roll Number column is read, not phone numbers or email addresses.
  const csv = new File(['Student Name,Roll Number,Phone,Email\nSynthetic Student,SYNTH00007,9876543210,synth00008@example.com\n'],
    'AIML 1.csv', { type: 'text/csv' });
  fireEvent.change(screen.getByLabelText('Roll number file'), { target: { files: [csv] } });
  expect(await screen.findByText(/3 roll numbers found/)).toBeInTheDocument();
  expect(screen.getByText('3 students selected')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Test date (required)'), { target: { value: '2030-02-01' } });
  fireEvent.change(screen.getByLabelText('Start time (required)'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time (required)'), { target: { value: '12:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create test' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm and create' }));
  expect(await screen.findByText('Assessment scheduled')).toBeInTheDocument();
  expect(create.mock.calls[0][0]).toEqual(expect.objectContaining({ groups: [], roll_numbers: ['SYNTH00001', 'SYNTH00002', 'SYNTH00007'] }));
});
