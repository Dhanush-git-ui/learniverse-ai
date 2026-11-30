import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  vi.unstubAllGlobals();
});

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
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
  });
  const requestFullscreen = vi.fn().mockRejectedValueOnce(new Error('Fullscreen blocked')).mockResolvedValue(undefined);
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: requestFullscreen,
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url !== '/api/assessment/start') return new Response('{}');
    const id = JSON.parse(String(options?.body)).attempt_id;
    starts.push(id);
    if (starts.length === 1) throw new DOMException('Connection lost', 'TimeoutError');
    return Response.json({
      has_active_session: true,
      attempt_id: id,
      deadline_at: '2020-01-01T00:02:00Z',
      server_time: '2020-01-01T00:00:00Z',
      questions: [{ id: 'recovery-q1', category: 'Aptitude', question: 'Synthetic assessment question', options: ['Yes', 'No'], marks: 1 }],
      roll_number: roll,
      role: 'Campus Placement Assessment',
      saved_answers: { 'recovery-q1': 'A' },
      saved_coding_submissions: {},
      draft_revision: 1,
      violation_count: 0,
    });
  }));

  render(<PlacementAssessment />);
  fireEvent.change(screen.getByPlaceholderText('Enter your roll number or college email'), { target: { value: roll } });
  fireEvent.change(screen.getByPlaceholderText('Enter your Full Name'), { target: { value: 'Synthetic Student' } });
  fireEvent.click(screen.getByRole('button', { name: /begin assessment setup/i }));
  fireEvent.click(screen.getByRole('button', { name: /i agree, run compatibility check/i }));
  fireEvent.click(screen.getByRole('button', { name: /activate proctor webcam/i }));
  fireEvent.click(await screen.findByRole('button', { name: /verify camera & proceed/i }));
  expect(starts).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: /lock screen & start exam/i }));
  expect(await screen.findByText(/fullscreen was blocked/i)).toBeInTheDocument();
  expect(starts).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: /lock screen & start exam/i }));
  expect(await screen.findByText(/did not confirm the start/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /lock screen & start exam/i }));
  expect(await screen.findByText('Synthetic assessment question')).toBeInTheDocument();
  expect(screen.getByText('Draft recovered from the server.')).toBeInTheDocument();
  expect(starts).toEqual([starts[0], starts[0]]);
  expect(starts[0]).toBeTruthy();
  expect(requestFullscreen).toHaveBeenCalledTimes(3);
});
