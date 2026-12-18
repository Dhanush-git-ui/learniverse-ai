import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PlacementAssessment from '@/pages/PlacementAssessment';
import { setAuthSession } from '@/utils/apiAuth';

vi.hoisted(() => vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'synthetic-google-client-id'));
afterAll(() => vi.unstubAllEnvs());

beforeEach(() => {
  setAuthSession({ token: 'synthetic-token', csrf_token: 'synthetic-csrf' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  window.sessionStorage.clear();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  Reflect.deleteProperty(document, 'fullscreenElement');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function allowProctoredBrowser() {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({
      getTracks: () => [],
      getVideoTracks: () => [{ readyState: 'live', enabled: true }],
    }) },
  });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: vi.fn(async (name, _options, run) => run({ name })) },
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const requestFullscreen = vi.fn(async () => {
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true, value: document.documentElement,
    });
  });
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true, value: requestFullscreen,
  });
  return requestFullscreen;
}

async function openFullscreenGate(roll: string) {
  render(<PlacementAssessment />);
  fireEvent.change(screen.getByPlaceholderText('Enter your roll number or college email'), { target: { value: roll } });
  fireEvent.change(screen.getByPlaceholderText('Enter your Full Name'), { target: { value: 'Synthetic Student' } });
  fireEvent.click(screen.getByRole('button', { name: /begin assessment setup/i }));
  fireEvent.click(screen.getByRole('button', { name: /i agree, run compatibility check/i }));
  fireEvent.click(screen.getByRole('button', { name: /activate proctor webcam/i }));
  fireEvent.click(await screen.findByRole('button', { name: /verify camera & proceed/i }));
  return screen.getByRole('button', { name: /lock screen & start exam/i });
}

function activeAttempt(id: string, roll: string) {
  return {
    has_active_session: true,
    attempt_id: id,
    test_id: 'placement_assessment_v1',
    deadline_at: '2020-01-01T00:02:00Z',
    server_time: '2020-01-01T00:00:00Z',
    questions: [{ id: 'recovery-q1', category: 'Aptitude', question: 'Synthetic assessment question', options: ['Yes', 'No'], marks: 1 }],
    roll_number: roll,
    role: 'Campus Placement Assessment',
    saved_answers: { 'recovery-q1': 'A' },
    saved_coding_submissions: {},
    draft_revision: 1,
    violation_count: 0,
  };
}

it('offers Google sign-in for the admin console and does not save a student session', async () => {
  window.history.replaceState(null, '', '/assessment?admin=true');
  const initializeGoogle = vi.fn();
  vi.stubGlobal('google', { accounts: { id: { initialize: initializeGoogle, renderButton: vi.fn() } } });
  const fetchAuth = vi.fn(async () => Response.json({ token: 'student-token', user: { role: 'student' } }));
  vi.stubGlobal('fetch', fetchAuth);

  render(<MemoryRouter><PlacementAssessment /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
  expect(screen.getByRole('heading', { name: 'HITAM Admin Sign-In' })).toBeInTheDocument();
  expect(screen.queryByText('Roll Number Fallback')).not.toBeInTheDocument();
  expect(screen.queryByPlaceholderText('Enter password')).not.toBeInTheDocument();

  const [{ callback }] = initializeGoogle.mock.calls[0];
  await act(async () => callback({ credential: 'test-google-credential' }));
  expect(fetchAuth).toHaveBeenCalledWith('/api/auth/google-hitam-login', expect.objectContaining({
    body: JSON.stringify({ token: 'test-google-credential' }),
  }));
  expect(screen.getByRole('alert')).toHaveTextContent('Use a Google account authorized for the admin console.');
  expect(localStorage.getItem('learniverse_token')).toBeNull();
});

it('sends the Students section to the teacher dashboard', async () => {
  window.history.replaceState(null, '', '/assessment?admin=true');
  localStorage.setItem('learniverse_student', JSON.stringify({ role: 'admin' }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [] })));

  render(<PlacementAssessment />);
  expect(screen.getByRole('link', { name: 'Students' })).toHaveAttribute('href', '/admin/students');
});

it('requires a new sign-in after the admin signs out and reloads', async () => {
  window.history.replaceState(null, '', '/assessment?admin=true');
  localStorage.setItem('learniverse_token', 'synthetic-admin-token');
  localStorage.setItem('learniverse_student', JSON.stringify({ role: 'admin', token: 'synthetic-admin-token' }));
  localStorage.setItem('learniverse_user', JSON.stringify({ role: 'admin', token: 'synthetic-admin-token' }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [] })));
  const page = render(<PlacementAssessment />);

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
  expect(localStorage.getItem('learniverse_token')).toBeNull();
  expect(localStorage.getItem('learniverse_student')).toBeNull();
  expect(localStorage.getItem('learniverse_user')).toBeNull();

  page.unmount();
  render(<PlacementAssessment />);
  expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
});

it('keeps the last successful sync time when the catalog fails and clears stale status on recovery', async () => {
  window.history.replaceState(null, '', '/assessment?admin=true');
  localStorage.setItem('learniverse_student', JSON.stringify({ role: 'admin' }));
  let settleInitial: (response: Response) => void = () => {};
  const loadCatalog = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => { settleInitial = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (
    url === '/api/assessment/catalog' ? loadCatalog() : Response.json({ items: [] })
  )));
  render(<PlacementAssessment />);
  // The catalog loads, and its sync status shows, only on the tabs that use it.
  expect(loadCatalog).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Scheduled drives' }));
  expect(screen.getByText(/Drive catalog · Connecting/)).toBeInTheDocument();
  expect(screen.queryByText(/Last synced/)).not.toBeInTheDocument();
  await act(async () => settleInitial(Response.json({})));
  await screen.findByText(/Drive catalog · Polling/);
  const stamp = screen.getByText(/Last synced/).querySelector('time')?.dateTime;
  expect(stamp).toBeTruthy();

  const refreshCatalog = screen.getByRole('button', { name: /↻ Refresh/ });
  fireEvent.click(refreshCatalog);
  await screen.findByText(/Drive catalog · Stale/);
  expect(screen.getByText(/Last synced/).querySelector('time')?.dateTime).toBe(stamp);
  fireEvent.click(refreshCatalog);
  await screen.findByText(/Drive catalog · Polling/);
});

it('marks the monitor live only after a matching snapshot and falls back after disconnecting', async () => {
  const testId = 'scheduled-synthetic';
  window.history.replaceState(null, '', `/assessment?admin=true&monitorTestId=${testId}`);
  localStorage.setItem('learniverse_student', JSON.stringify({ role: 'admin' }));
  let receive = (_id: string) => {};
  let disconnect = () => {};
  class MockWebSocket {
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;

    constructor() {
      receive = id => this.onmessage?.({ data: JSON.stringify({ status: 'success', test: { id } }) });
      disconnect = () => this.onclose?.();
    }

    close() {}
  }
  vi.stubGlobal('WebSocket', MockWebSocket);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [] })));
  render(<PlacementAssessment />);

  await screen.findByText(/Live monitor · Polling/);
  act(() => receive('different-test'));
  expect(screen.getByText(/Live monitor · Polling/)).toBeInTheDocument();
  act(() => receive(testId));
  expect(screen.getByText(/Live monitor · Live/)).toBeInTheDocument();
  act(disconnect);
  expect(screen.getByText(/Live monitor · Stale/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /↻ Refresh/ }));
  await screen.findByText(/Live monitor · Polling/);
});

it('starts only from the fullscreen gate and reuses the attempt after a lost response', async () => {
  const roll = 'RECOVERY001';
  const starts: string[] = [];
  const tokens: string[] = [];
  const requestFullscreen = allowProctoredBrowser().mockRejectedValueOnce(new Error('Fullscreen blocked'));
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url !== '/api/assessment/start') return new Response('{}');
    const body = JSON.parse(String(options?.body));
    starts.push(body.attempt_id);
    tokens.push(body.proctor_token);
    if (starts.length === 1) throw new DOMException('Connection lost', 'TimeoutError');
    return Response.json(activeAttempt(body.attempt_id, roll));
  }));

  const fullscreenGate = await openFullscreenGate(roll);
  expect(starts).toEqual([]);

  fireEvent.click(fullscreenGate);
  expect(await screen.findByText(/fullscreen was blocked/i)).toBeInTheDocument();
  expect(starts).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: /lock screen & start exam/i }));
  expect(await screen.findByText(/did not confirm the start/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /lock screen & start exam/i }));
  expect(await screen.findByText('Synthetic assessment question')).toBeInTheDocument();
  expect(screen.getByText('Draft recovered from the server.')).toBeInTheDocument();
  expect(starts).toEqual([starts[0], starts[0]]);
  expect(starts[0]).toBeTruthy();
  expect(tokens).toEqual([tokens[0], tokens[0]]);
  expect(tokens[0]).toBeTruthy();
  expect(requestFullscreen).toHaveBeenCalledTimes(2);
});

it('renews an expired session while saving an assessment draft', async () => {
  const roll = 'RECOVERY005';
  allowProctoredBrowser();
  const drafts: RequestInit[] = [];
  const refresh = vi.fn(() => Response.json({ token: 'renewed-access', csrf_token: 'renewed-csrf' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/auth/refresh') return refresh();
    if (url === '/api/assessment/start') {
      const { attempt_id } = JSON.parse(String(options?.body));
      return Response.json(activeAttempt(attempt_id, roll));
    }
    if (url === '/api/assessment/autosave') {
      drafts.push(options!);
      return drafts.length === 1
        ? new Response(null, { status: 401 })
        : Response.json({ draft_revision: 3 });
    }
    return Response.json({});
  }));

  const gate = await openFullscreenGate(roll);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  await act(async () => { fireEvent.click(gate); });
  fireEvent.click(screen.getByText('No'));
  await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
  expect(drafts).toHaveLength(2);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(drafts[0].body).toBe(drafts[1].body);
  expect(new Headers(drafts[1].headers).get('Authorization')).toBe('Bearer renewed-access');
});

it('hides exam controls while away, retries the offline violation, and shows server disqualification', async () => {
  const roll = 'RECOVERY002';
  allowProctoredBrowser();
  const connection = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const log = vi.fn();
  let attempt: ReturnType<typeof activeAttempt>;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/assessment/start') {
      attempt = activeAttempt(JSON.parse(String(options?.body)).attempt_id, roll);
      return Response.json(attempt);
    }
    if (url === '/api/assessment/resume') return Response.json(attempt);
    if (url === '/api/assessment/log-violation') {
      log(JSON.parse(String(options?.body)));
      const count = log.mock.calls.filter(([event]) => !['copy_paste_attempt', 'paste_attempt', 'export_attempt', 'tab_switch_attempt'].includes(event.violation_type)).length;
      return Response.json({
        violation_count: count,
        result: count === 3 ? { assessment_status: 'disqualified', score: {}, report: [], violation_count: 3 } : undefined,
      });
    }
    return Response.json({});
  }));

  fireEvent.click(await openFullscreenGate(roll));
  const question = await screen.findByText('Synthetic assessment question');
  expect(question).toBeVisible();

  connection.mockReturnValue(false);
  fireEvent(window, new Event('offline'));
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(window, new Event('blur'));
  Reflect.deleteProperty(document, 'fullscreenElement');
  fireEvent(document, new Event('fullscreenchange'));
  expect(screen.getByRole('dialog', { name: 'Assessment paused' })).toBeVisible();
  expect(question).not.toBeVisible();
  expect(screen.queryByRole('button', { name: 'Submit Assessment' })).toBeNull();
  expect(log).not.toHaveBeenCalled();

  const eventKey = Object.keys(sessionStorage).find(key => key.startsWith('assessment_events_'))!;
  const [pending] = JSON.parse(sessionStorage.getItem(eventKey)!);
  connection.mockReturnValue(true);
  hidden.mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Resume in fullscreen' }));
  await waitFor(() => expect(question).toBeVisible());
  expect(log).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ event_id: pending.event_id, violation_type: 'tab_switch' }));

  // Pasting is blocked and logged, but the test carries on.
  expect(fireEvent.paste(document.body)).toBe(false);
  expect(await screen.findByText(/This is a warning\./)).toBeVisible();
  await waitFor(() => expect(log).toHaveBeenLastCalledWith(expect.objectContaining({
    violation_type: 'paste_attempt', nothing_typed_since_leaving: true,
  })));
  expect(question).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Assessment paused' })).toBeNull();

  // So are browser shortcuts.
  fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  fireEvent.keyDown(window, { key: 'F5' });
  expect(await screen.findByText(/Browser shortcuts are blocked/)).toBeVisible();
  await waitFor(() => expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ violation_type: 'tab_switch_attempt' })));
  expect(screen.queryByRole('dialog', { name: 'Assessment paused' })).toBeNull();

  fireEvent.keyDown(window, { key: 'PrintScreen' });
  await screen.findByText('Violations confirmed by the server 2 / 5');
  fireEvent.click(screen.getByRole('button', { name: 'Resume in fullscreen' }));
  await waitFor(() => expect(question).toBeVisible());
  Reflect.deleteProperty(document, 'fullscreenElement');
  fireEvent(document, new Event('fullscreenchange'));
  expect(await screen.findByText('Assessment Disqualified')).toBeVisible();
  expect(log).toHaveBeenCalledTimes(6);
  expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ violation_type: 'fullscreen_exit' }));
});

it('pauses the test when the server counts a paste after leaving, and tells it whether the student typed', async () => {
  const roll = 'RECOVERY011';
  allowProctoredBrowser();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const log = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/assessment/start') return Response.json(activeAttempt(JSON.parse(String(options?.body)).attempt_id, roll));
    if (url === '/api/assessment/log-violation') {
      log(JSON.parse(String(options?.body)));
      const counted = log.mock.calls.length === 4;
      return Response.json({ violation_count: counted ? 1 : 0, counted });
    }
    return Response.json({});
  }));
  fireEvent.click(await openFullscreenGate(roll));
  await screen.findByText('Synthetic assessment question');

  // Moving around the page is not typing.
  fireEvent.keyDown(window, { key: 'Tab' });
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  fireEvent.keyDown(window, { key: 'v', ctrlKey: true });
  await waitFor(() => expect(log).toHaveBeenLastCalledWith(expect.objectContaining({
    violation_type: 'paste_attempt', nothing_typed_since_leaving: true,
  })));
  await waitFor(() => expect(Object.keys(sessionStorage).some(key => key.startsWith('assessment_events_'))).toBe(false));

  fireEvent(window, new InputEvent('input', { inputType: 'insertText', data: 'a' }));
  fireEvent.keyDown(window, { key: 'v', ctrlKey: true });
  await waitFor(() => expect(log).toHaveBeenLastCalledWith(expect.objectContaining({
    violation_type: 'paste_attempt', nothing_typed_since_leaving: false,
  })));
  fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
  await waitFor(() => expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ violation_type: 'copy_paste_attempt' })));
  expect(screen.queryByRole('dialog', { name: 'Assessment paused' })).toBeNull();

  await waitFor(() => expect(Object.keys(sessionStorage).some(key => key.startsWith('assessment_events_'))).toBe(false));
  fireEvent.keyDown(window, { key: 'v', ctrlKey: true });
  expect(await screen.findByRole('dialog', { name: 'Assessment paused' })).toHaveTextContent('paste after leaving the test');
  expect(screen.getByText('Violations confirmed by the server 1 / 5')).toBeVisible();
});

it('blocks the start when the same assessment is already open in another tab', async () => {
  allowProctoredBrowser();
  vi.mocked(navigator.locks.request).mockImplementation(async (_name, _options, run) => run(null));
  const fetchMock = vi.fn(async (_url: string) => Response.json({}));
  vi.stubGlobal('fetch', fetchMock);
  fireEvent.click(await openFullscreenGate('RECOVERY003'));
  expect(await screen.findByText(/already open in another tab/i)).toBeVisible();
  expect(fetchMock.mock.calls.some(([url]) => url === '/api/assessment/start')).toBe(false);
});

it('retries an overloaded submission and recovers the saved result after a lost response', async () => {
  const roll = 'RECOVERY004';
  allowProctoredBrowser();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const submittedBodies: string[] = [];
  const recover = vi.fn(() => Response.json({
    result: { status: 'success', assessment_status: 'disqualified', score: {}, report: [], violation_count: 3 },
  }));
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    const body = String(options?.body);
    if (url === '/api/assessment/start') return Response.json(activeAttempt(JSON.parse(body).attempt_id, roll));
    if (url === '/api/assessment/resume') return recover();
    if (url === '/api/assessment/submit') {
      submittedBodies.push(body);
      if (submittedBodies.length === 1) return Response.json({ detail: 'Database is temporarily at capacity' }, { status: 503 });
      throw new DOMException('Connection lost', 'TimeoutError');
    }
    return Response.json({});
  }));

  fireEvent.click(await openFullscreenGate(roll));
  await screen.findByText('Synthetic assessment question');
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yes, Submit Final' }));

  expect(await screen.findByText('Assessment Disqualified')).toBeVisible();
  expect(submittedBodies).toHaveLength(2);
  expect(submittedBodies[1]).toBe(submittedBodies[0]);
  expect(recover).toHaveBeenCalledTimes(1);
});

it('shows the score, marks per week and topics to revise after a practice test', async () => {
  const testId = 'scheduled-practice-synthetic';
  const roll = 'WEEK00001';
  window.history.replaceState(null, '', `/assessment?trainerTestId=${testId}`);
  allowProctoredBrowser();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    urls.push(url);
    if (url.startsWith('/api/assessment/published-tests')) {
      return Response.json({
        server_time: new Date().toISOString(),
        items: [{
          test_id: testId, title: 'Practice · Weeks 1, 3', role_name: 'Placement core', total_time: 15,
          question_count: 10, total_score: 10, starts_at: new Date(Date.now() - 60_000).toISOString(),
          ends_at: new Date(Date.now() + 86_400_000).toISOString(), submitted: false,
          weekly: { kind: 'practice', plan_id: 'placement-core', plan_title: 'Placement core', timezone: 'Asia/Kolkata',
                    weeks: [{ week: 1, topics: ['Percentages', 'Averages'], question_count: 5 },
                            { week: 3, topics: ['Syllogisms', 'Blood Relations'], question_count: 5 }] },
        }],
      });
    }
    if (url === '/api/assessment/start') {
      return Response.json({ ...activeAttempt(JSON.parse(String(options?.body)).attempt_id, roll), test_id: testId });
    }
    if (url === '/api/assessment/submit') {
      return Response.json({
        status: 'success', assessment_status: 'completed', violation_count: 0, report: [], scheduled_assessment: true,
        weekly_assessment: true,
        score: { total: 5, max_marks: 10, percentage: 50, attempted: 5, question_count: 10 },
        weeks: [{ week: 1, questions: 5, correct: 5, wrong: 0, marks: 5, max_marks: 5, percentage: 100 },
                { week: 3, questions: 5, correct: 0, wrong: 2, marks: 0, max_marks: 5, percentage: 0 }],
        revise_topics: [{ week: 3, topic: 'Syllogisms', missed: 3, questions: 3 }],
      });
    }
    return Response.json({});
  }));

  render(<PlacementAssessment />);
  expect(await screen.findByText('Weeks and topics covered · 10 marks')).toBeInTheDocument();
  expect(urls).toContain(`/api/assessment/published-tests?test_id=${testId}`);
  fireEvent.change(screen.getByPlaceholderText('Enter your roll number or college email'), { target: { value: roll } });
  fireEvent.change(screen.getByPlaceholderText('Enter your Full Name'), { target: { value: 'Synthetic Student' } });
  fireEvent.click(screen.getByRole('button', { name: /continue to test instructions/i }));
  fireEvent.click(screen.getByRole('button', { name: /i agree, run compatibility check/i }));
  fireEvent.click(screen.getByRole('button', { name: /activate proctor webcam/i }));
  fireEvent.click(await screen.findByRole('button', { name: /verify camera & proceed/i }));
  fireEvent.click(screen.getByRole('button', { name: /lock screen & start exam/i }));
  await screen.findByText('Synthetic assessment question');
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yes, Submit Final' }));

  const result = await screen.findByRole('region', { name: 'Your result' });
  expect(result).toHaveTextContent('5 / 10');
  expect(result).toHaveTextContent('Week 3');
  expect(result).toHaveTextContent('Syllogisms (Week 3, missed 3 of 3)');
});

it('shows a warning-only pause without a violation and still reports a tab switch behind it', async () => {
  const roll = 'RECOVERY012';
  allowProctoredBrowser();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const log = vi.fn();
  let violations = 0;
  let attempt: ReturnType<typeof activeAttempt>;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/assessment/start') {
      attempt = activeAttempt(JSON.parse(String(options?.body)).attempt_id, roll);
      return Response.json(attempt);
    }
    if (url === '/api/assessment/resume') return Response.json(attempt);
    if (url === '/api/assessment/log-violation') {
      const { violation_type: type } = JSON.parse(String(options?.body));
      log(type);
      const counted = type === 'tab_switch';
      if (counted) violations += 1;
      return Response.json({ violation_count: violations, counted });
    }
    return Response.json({});
  }));
  fireEvent.click(await openFullscreenGate(roll));
  await screen.findByText('Synthetic assessment question');

  fireEvent(window, new Event('blur'));
  expect(await screen.findByText(/did not add a violation/)).toBeVisible();
  expect(screen.getByText('Violations confirmed by the server 0 / 5')).toBeVisible();

  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText('Violations confirmed by the server 1 / 5')).toBeVisible();
  expect(screen.queryByText(/did not add a violation/)).toBeNull();
  // The same absence is reported once.
  fireEvent(document, new Event('visibilitychange'));
  expect(log.mock.calls).toEqual([['window_blur'], ['tab_switch']]);
});

it('warns about a browser AI side panel that shrinks the view, but not the pointer leaving fullscreen', async () => {
  const roll = 'RECOVERY010';
  allowProctoredBrowser();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1920);
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(1080);
  const log = vi.fn();
  let attempt: ReturnType<typeof activeAttempt>;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/assessment/start') {
      attempt = activeAttempt(JSON.parse(String(options?.body)).attempt_id, roll);
      return Response.json(attempt);
    }
    if (url === '/api/assessment/resume') return Response.json(attempt);
    if (url === '/api/assessment/log-violation') {
      log(JSON.parse(String(options?.body)));
      return Response.json({ violation_count: 0, counted: false });
    }
    return Response.json({});
  }));

  fireEvent.click(await openFullscreenGate(roll));
  const question = await screen.findByText('Synthetic assessment question');

  // Gemini docks beside the page: fullscreen stays on, but the viewport loses a third of its width.
  width.mockReturnValue(1300);
  fireEvent(window, new Event('resize'));
  expect(await screen.findByText(/The test view got smaller/)).toBeVisible();
  await waitFor(() => expect(log).toHaveBeenCalledWith(expect.objectContaining({ violation_type: 'viewport_shrunk' })));
  expect(screen.queryByRole('dialog', { name: 'Assessment paused' })).toBeNull();
  expect(question).toBeVisible();

  // Logged once while the panel stays open, and again if it comes back.
  fireEvent(window, new Event('resize'));
  expect(log).toHaveBeenCalledTimes(1);
  width.mockReturnValue(1920);
  fireEvent(window, new Event('resize'));
  width.mockReturnValue(1300);
  fireEvent(window, new Event('resize'));
  await waitFor(() => expect(log).toHaveBeenCalledTimes(2));
  width.mockReturnValue(1920);
  fireEvent(window, new Event('resize'));

  // The pointer leaving the fullscreen page is not a violation.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const logged = log.mock.calls.length;
  fireEvent.mouseOut(document.body, { relatedTarget: null });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(question).toBeVisible();
  vi.useRealTimers();
  expect(log).toHaveBeenCalledTimes(logged);
});
