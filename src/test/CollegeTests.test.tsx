import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollegeTests } from '@/components/admin/CollegeTests';
import { parseRoster } from '@/utils/rollNumbers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sections = [
  { name: 'Quantitative', minutes: 20, questions: 15, marks: 15 }, { name: 'Logical', minutes: 15, questions: 10, marks: 10 },
  { name: 'Verbal', minutes: 10, questions: 10, marks: 10 }, { name: 'Coding', minutes: 45, questions: 2, marks: 30 },
];
const batches = [
  { name: 'Batch 1', papers: ['1A', '1B'], sections, questions: 37, total_marks: 65, minutes: 90 },
  { name: 'Batch 2', papers: ['1C', '1D'], sections, questions: 37, total_marks: 65, minutes: 90 },
];

it('reads rosters pasted from a spreadsheet, a CSV or plain lines', () => {
  expect(parseRoster('S.No\tRoll No\tName\tBranch\n1\t22ab1a0501\tAsha Rao\tCSE\n2\t22AB1A0502\tRavi\tCSE')).toEqual([
    { roll_number: '22AB1A0501', name: 'Asha Rao' }, { roll_number: '22AB1A0502', name: 'Ravi' }]);
  expect(parseRoster('22AB1A0503 Kiran Kumar\n22AB1A0504 22AB1A0505\n22ab1a0503')).toEqual([
    { roll_number: '22AB1A0503', name: 'Kiran Kumar' }, { roll_number: '22AB1A0504', name: '' }, { roll_number: '22AB1A0505', name: '' }]);
});

it('picks a batch, takes the students present and shows the link to share', async () => {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/college-tests') && init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ id: 'scheduled-xyz', title: 'AVNIET Batch 1 test', batch: 'Batch 1', papers: ['1A', '1B'],
        student_count: 2, question_count: 37, total_marks: 65, duration_minutes: 90, sections }, { status: 201 });
    }
    if (url.endsWith('/college-tests')) return Response.json({ college: 'AVNIET', batches, tests: [] });
    throw new Error(`Unexpected request: ${url}`);
  }));
  render(<CollegeTests onBack={vi.fn()} />);
  const first = await screen.findByRole('button', { name: /Batch 1/ });
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  fireEvent.click(first);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

  fireEvent.change(screen.getByLabelText('Link opens at'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('Link closes at'), { target: { value: '12:00' } });
  fireEvent.change(screen.getByLabelText('Students present'), { target: { value: '22AB1A0501, Asha Rao\n22AB1A0502' } });
  expect(screen.getByText('2 students found.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Create link for 2 students' }));

  expect(await screen.findByText('Link ready')).toBeInTheDocument();
  expect(sent[0]).toMatchObject({ batch: 'Batch 1', title: 'AVNIET Batch 1 test', start_time: '10:00', end_time: '12:00',
    students: [{ roll_number: '22AB1A0501', name: 'Asha Rao' }, { roll_number: '22AB1A0502', name: '' }] });
  expect(screen.getByText(/\/join\/scheduled-xyz/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Share on WhatsApp' }).getAttribute('href')).toContain('wa.me');
});
