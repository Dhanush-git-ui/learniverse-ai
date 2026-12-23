import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MyQuestionsManager } from '../components/admin/MyQuestionsManager';

afterEach(() => vi.unstubAllGlobals());

function setup(approve: () => Response = () => Response.json({ approved: 2, skipped: { missing_answer_key: 1 } })) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/facets')) return Response.json({ categories: [], topics: [{ value: 'DSA' }], question_types: [], companies: [], roles: [] });
    if (url.includes('/questions?')) return Response.json({
      items: [['q1', 'Pending Review'], ['q2', 'Pending Review'], ['q3', 'Approved']].map(([id, review_status]) => (
        { id, question: `Prompt ${id}`, topic: 'DSA', options: ['Queue', 'Stack'], correct_option: 'B', review_status })),
      total: 3, page: 1, pages: 1,
    });
    calls.push({ url, body: JSON.parse(String(options?.body)) });
    if (url.endsWith('/bulk-approve/preview')) return Response.json({ approvable: 2, skipped: { missing_answer_key: 1 } });
    if (url.endsWith('/bulk-approve')) return approve();
    throw new Error(`Unexpected request to ${url}`);
  }));
  render(<MyQuestionsManager questions={[]} onDeleteQuestion={vi.fn()} onUpdateQuestion={vi.fn()} />);
  return calls;
}

const evidence = 'Checked against the source workbook.';

it('approves the ticked pending questions after showing what will be left out', async () => {
  const calls = setup();
  expect(await screen.findByRole('button', { name: 'Approve selected' })).toBeDisabled();
  expect(screen.queryByLabelText('Select question: Prompt q3')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Select pending on this page'));
  expect(screen.getByText('2 selected')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));

  const confirm = await screen.findByRole('button', { name: 'Approve 2 questions' });
  expect(screen.getByText('1 without a usable answer key or options')).toBeInTheDocument();
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/How were these answers checked/), { target: { value: evidence } });
  fireEvent.click(confirm);

  await screen.findByText('2 questions approved. 1 left as they were.');
  expect(calls.at(-1)?.body).toEqual({ question_ids: ['q1', 'q2'], evidence, expected_count: 2 });
  expect(await screen.findByText('0 selected')).toBeInTheDocument();
});

it('approves everything matching the current filters and keeps the dialog open on a conflict', async () => {
  const calls = setup(() => Response.json({ detail: 'The question bank changed.' }, { status: 409 }));
  fireEvent.change(await screen.findByDisplayValue('All Topics'), { target: { value: 'DSA' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Approve all matching filters' }));
  await screen.findByRole('button', { name: 'Approve 2 questions' });
  fireEvent.change(screen.getByLabelText(/How were these answers checked/), { target: { value: evidence } });
  fireEvent.click(screen.getByRole('button', { name: 'Approve 2 questions' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('The question bank changed.');
  const sent = calls.find(call => call.url.endsWith('/bulk-approve'));
  expect(sent?.body).toEqual({
    filters: { search: '', category: '', topic: 'DSA', difficulty: '', company: '', mine: false }, evidence, expected_count: 2,
  });
});

it('hides bulk approval when only approved questions are listed', async () => {
  setup();
  await screen.findByRole('button', { name: 'Approve all matching filters' });
  fireEvent.change(screen.getByLabelText('Review status'), { target: { value: 'Approved' } });
  expect(screen.queryByRole('button', { name: 'Approve all matching filters' })).not.toBeInTheDocument();
});
