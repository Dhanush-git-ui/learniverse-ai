import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Top100Codes from '@/pages/Top100Codes';

vi.mock('@/components/Navbar', () => ({ default: () => null }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="Source code" value={value} onChange={event => onChange(event.target.value)} />
  ),
}));

function renderPractice() {
  render(
    <MemoryRouter initialEntries={['/top-100-codes?problem=2']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Top100Codes />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('saves the original code and completion together after all examples pass', async () => {
  localStorage.setItem('learniverse_token', 'student-token');
  const saved = vi.fn();
  let passing = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string, request?: RequestInit) => {
    if (url === '/api/analytics/top100-progress') {
      if (request?.method === 'POST') saved(JSON.parse(String(request.body)));
      return Response.json({ progress: {} });
    }

    const harness = JSON.parse(String(request?.body)).files[0].content;
    const markers = ['I', 'P', 'A', 'E'].map(field => harness.match(new RegExp(`__CODE_${field}_\\w+__`))[0]);
    const [index, pass, actual, expected] = markers;
    const stdout = [
      `${index}0`, `${pass}${passing}`, `${actual}Even`, `${expected}Even`,
      `${index}1`, `${pass}${passing}`, `${actual}Odd`, `${expected}Odd`,
    ].join('\n');
    return Response.json({ run: { stdout, code: 0 } });
  }));

  renderPractice();
  const editor = screen.getByRole('textbox', { name: 'Source code' });
  expect((editor as HTMLTextAreaElement).value).toContain('\ndef solve(n):');
  const code = 'n = int(input("Enter the number: "))\nprint("Even" if n % 2 == 0 else "Odd")';
  fireEvent.change(editor, { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Run Examples' }));
  expect(await screen.findByText('Practice completed')).toBeVisible();
  expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({
    problem_id: '2', status: 'solved', best_verdict: 'examples_passed', code, passed: 2, total: 2,
  }));
  const question = screen.getByRole('button', { name: /Even or Odd Number/ });
  expect(within(question).getByLabelText('Solved')).toBeInTheDocument();

  passing = false;
  fireEvent.click(screen.getByRole('button', { name: 'Run Examples' }));
  await waitFor(() => expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({
    status: 'attempted', best_verdict: 'examples_failed', passed: 0,
  })));
  expect(within(question).getByLabelText('Solved')).toBeInTheDocument();
});

it('shows each Python prompt and sends entered lines as stdin', async () => {
  const code = 'a = int(input("First: "))\nb = int(input("Second: "))\nprint(a + b)';
  const execute = vi.fn(async (_url: string, request: RequestInit) => {
    const payload = JSON.parse(String(request.body));
    expect(payload.files[0].content).toBe(code);
    const eof = 'Traceback (most recent call last):\nEOFError: EOF when reading a line';
    const run = payload.stdin === '4\n5\n'
      ? { stdout: 'First: Second: 9\n', code: 0 }
      : { stdout: payload.stdin ? 'First: Second: ' : 'First: ', stderr: eof, code: 1 };
    return Response.json({ run });
  });
  vi.stubGlobal('fetch', execute);

  renderPractice();
  fireEvent.change(screen.getByRole('textbox', { name: 'Source code' }), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run Program' }));
  expect(await screen.findByText('First:')).toBeVisible();
  const firstInput = screen.getByRole('textbox', { name: 'Program input' });
  expect(firstInput).toHaveFocus();
  fireEvent.change(firstInput, { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('First: 4 Second:')).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: 'Program input' }), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('First: 4 Second: 5 9')).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Program input' })).not.toBeInTheDocument();
  expect(execute.mock.calls.map(([, request]) => JSON.parse(String(request.body)).stdin)).toEqual(['', '4\n', '4\n5\n']);
});
