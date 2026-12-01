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
