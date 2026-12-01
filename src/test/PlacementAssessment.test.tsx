import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PlacementAssessment from '@/pages/PlacementAssessment';

vi.mock('@/utils/apiAuth', () => ({
  getAuthToken: () => 'synthetic-token',
  getAuthHeaders: (headers: Record<string, string>) => ({
    ...headers,
    Authorization: 'Bearer synthetic-token',
  }),
}));

afterEach(() => {
  cleanup();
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

it('shows an analytics error and allows retrying the cohort request', async () => {
  window.history.replaceState(null, '', '/assessment?admin=true');
  localStorage.setItem('learniverse_student', JSON.stringify({ role: 'admin' }));
  const loadStudents = vi.fn()
    .mockResolvedValueOnce(Response.json({ detail: 'Student analytics could not be loaded.' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ students: [], total: 0 }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/analytics/admin/students')) return loadStudents(url);
    return Response.json({ items: [] });
  }));

  render(<PlacementAssessment />);
  fireEvent.click(screen.getByRole('button', { name: 'Students Analytics' }));
  expect(await screen.findByText('Student analytics could not be loaded.')).toBeInTheDocument();
  expect(screen.queryByText('No students match your query')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No students match your query')).toBeInTheDocument();
  expect(loadStudents).toHaveBeenCalledTimes(2);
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
      const count = log.mock.calls.length;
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

  expect(fireEvent.paste(document.body)).toBe(false);
  await screen.findByText('Violations confirmed by the server 2 / 3');
  fireEvent.click(screen.getByRole('button', { name: 'Resume in fullscreen' }));
  await waitFor(() => expect(question).toBeVisible());
  Reflect.deleteProperty(document, 'fullscreenElement');
  fireEvent(document, new Event('fullscreenchange'));
  expect(await screen.findByText('Assessment Disqualified')).toBeVisible();
  expect(log).toHaveBeenCalledTimes(3);
  expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ violation_type: 'fullscreen_exit' }));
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
