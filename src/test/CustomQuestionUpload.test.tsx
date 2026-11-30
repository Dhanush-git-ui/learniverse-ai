import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CustomQuestionUpload } from '@/components/admin/CustomQuestionUpload';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  fireEvent.change(screen.getByLabelText('Test date'), { target: { value: '2030-02-01' } });
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
  fireEvent.change(screen.getByLabelText('Academic year'), { target: { value: '3rd Year' } });
  fireEvent.change(screen.getByLabelText('Class / department'), { target: { value: 'CSE' } });
  fireEvent.change(screen.getByLabelText('Section'), { target: { value: 'A' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
  fireEvent.change(screen.getByLabelText('Class / department'), { target: { value: 'ECE' } });
  fireEvent.change(screen.getByLabelText('Section'), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
  expect(screen.getByText('5 students selected')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Create test' }));
  expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(await screen.findByText('Assessment scheduled')).toBeInTheDocument();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    academic_year: '3rd Year',
    groups: [{ department: 'CSE', section: 'A' }, { department: 'ECE', section: 'B' }],
    questions: [{ row_number: 3, question: 'Which answer is correct?', options: ['One', 'Two', 'Three', 'Four'], correct_option: 'B' }],
  }));
});
