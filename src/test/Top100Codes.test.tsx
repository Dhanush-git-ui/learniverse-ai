import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Top100Codes from '@/pages/Top100Codes';
import { resetAuthStateForTests, setAuthSession } from '@/utils/apiAuth';
import { onSignInRequested } from '@/utils/signInPrompt';
import { Toaster } from '@/components/ui/toaster';

vi.mock('@/components/layout/Navbar', () => ({ default: () => null }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="Source code" value={value} onChange={event => onChange(event.target.value)} />
  ),
}));

function renderPractice() {
  render(
    <MemoryRouter initialEntries={['/top-100-codes?problem=2']}>
      <Top100Codes />
      <Toaster />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  resetAuthStateForTests();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('retries saving the same example result and preserves a completion after a later failed run', async () => {
  setAuthSession({ token: 'student-token' });
  const saved = vi.fn();
  let passing = true;
  let failFirstSave = true;
  let runs = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, request?: RequestInit) => {
    if (url === '/api/analytics/top100-progress') {
      if (request?.method === 'POST') {
        saved(JSON.parse(String(request.body)));
        if (failFirstSave) {
          failFirstSave = false;
          return Response.json({}, { status: 503 });
        }
      }
      return Response.json({ progress: {} });
    }
    if (url === '/api/code/run') {
      runs++;
      const payload = JSON.parse(String(request?.body));
      expect(payload.problemId).toBe('2');
      return Response.json({
        status: passing ? 'success' : 'failed',
        passed: passing,
        passed_cases: passing ? 2 : 0,
        total_cases: 2,
        best_verdict: passing ? 'examples_passed' : 'examples_failed',
        execution_attempt_id: passing ? 'attempt-pass-1' : 'attempt-fail-2',
        results: [
          { testcase: 'Case 1', expected: 'Even', actual: passing ? 'Even' : 'Odd', passed: passing },
          { testcase: 'Case 2', expected: 'Odd', actual: 'Odd', passed: passing },
        ],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }));

  renderPractice();
  const editor = screen.getByRole('textbox', { name: 'Source code' });
  expect((editor as HTMLTextAreaElement).value).toContain('\ndef solve(n):');
  const code = 'n = int(input("Enter the number: "))\nprint("Even" if n % 2 == 0 else "Odd")';
  fireEvent.change(editor, { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Run Examples' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Retry$/ }));
  expect(await screen.findByText('Practice completed')).toBeVisible();
  expect(runs).toBe(1);
  expect(saved.mock.calls[1][0]).toEqual(saved.mock.calls[0][0]);
  expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({
    problem_id: '2',
    code,
    execution_attempt_id: 'attempt-pass-1',
  }));
  const question = screen.getByRole('button', { name: /Even or Odd Number/ });
  expect(within(question).getByLabelText('Solved')).toBeInTheDocument();

  passing = false;
  fireEvent.click(screen.getByRole('button', { name: 'Run Examples' }));
  await waitFor(() => expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({
    problem_id: '2',
    execution_attempt_id: 'attempt-fail-2',
  })));
  expect(within(question).getByLabelText('Solved')).toBeInTheDocument();
}, 15000);

it('shows an error alert and retries when saved progress cannot be loaded', async () => {
  setAuthSession({ token: 'student-token' });
  const loadProgress = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ progress: { '2': { status: 'solved' } } }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/analytics/top100-progress') return loadProgress();
    return Response.json({});
  }));

  renderPractice();
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load saved progress.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry progress' }));
  await waitFor(() => expect(screen.queryByText('Couldn’t load saved progress.')).not.toBeInTheDocument());
  const question = screen.getByRole('button', { name: /Even or Odd Number/ });
  expect(within(question).getByLabelText('Solved')).toBeInTheDocument();
});

it('asks a signed-out visitor to sign in before running, and keeps their code for after', async () => {
  const fetchMock = vi.fn(async () => Response.json({ progress: {} }));
  vi.stubGlobal('fetch', fetchMock);
  const asked = vi.fn();
  const stop = onSignInRequested(asked);

  renderPractice();
  fireEvent.change(screen.getByRole('textbox', { name: 'Source code' }), { target: { value: 'print("mine")' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run Examples' }));
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run Program' }));
  stop();
  expect(asked.mock.calls).toEqual([['/top-100-codes?problem=2'], ['/top-100-codes?problem=2']]);
  expect(fetchMock.mock.calls.filter(([url]: unknown[]) => String(url).startsWith('/api/code'))).toEqual([]);

  act(() => setAuthSession({ token: 'student-token' }));
  expect(screen.getByRole('textbox', { name: 'Source code' })).toHaveValue('print("mine")');
  expect(sessionStorage.getItem('learniverse_top100_pending_draft')).toBeNull();
});

it('shows each Python prompt and sends entered lines as stdin', async () => {
  setAuthSession({ token: 'student-token' });
  const code = 'a = int(input("First: "))\nb = int(input("Second: "))\nprint(a + b)';
  const execute = vi.fn(async (url: string, request: RequestInit) => {
    if (url === '/api/readiness/features') {
      return Response.json({ status: 'ready', critical_ready: true, features: { code_execution: { status: 'ok', available: true, message: 'Code runner available.' } } });
    }
    if (url === '/api/analytics/top100-progress') return Response.json({ progress: {} });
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
  expect(
    execute.mock.calls
      .filter(([url]) => String(url).startsWith('/api/code/'))
      .map(([, request]) => JSON.parse(String(request.body)).stdin),
  ).toEqual(['', '4\n', '4\n5\n']);
});
