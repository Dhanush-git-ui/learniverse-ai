import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { useExamTimer } from '@/hooks/exam/useExamTimer';
import { useDraftAutosave, type ExamSyncRefs } from '@/hooks/exam/useDraftAutosave';
import { useSubmitAssessment } from '@/hooks/exam/useSubmitAssessment';
import { setAuthSession } from '@/utils/apiAuth';
import type { AssessmentDraft, Question } from '@/types/assessmentExam';

beforeEach(() => {
  setAuthSession({ token: 'synthetic-token', csrf_token: 'synthetic-csrf' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

/** The JSON body sent in one recorded fetch call. */
function sentBody(call: unknown[] | undefined) {
  return JSON.parse(String((call?.[1] as RequestInit | undefined)?.body));
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function useSyncRefs(attemptId: string): ExamSyncRefs {
  return {
    attemptIdRef: useRef<string | null>(attemptId),
    draftRevisionRef: useRef(0),
    savedDraftRef: useRef(''),
    savingDraftRef: useRef<Promise<void> | null>(null),
    isSubmittingRef: useRef(false),
    resultReceivedRef: useRef(false),
    proctorTokenRef: useRef('synthetic-proctor-token'),
    pausedRef: useRef(false),
  };
}

// The timer measures time with performance.now(), which fake timers leave alone unless asked.
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });

describe('useExamTimer', () => {
  it('counts down from the server deadline and expires the attempt exactly once', () => {
    fakeClock();
    const onExpire = vi.fn();
    const { result } = renderHook(() => useExamTimer({ active: true, attemptId: 'attempt-1', onExpire }));

    act(() => result.current.updateDeadline({
      deadline_at: '2026-12-10T10:00:03Z', server_time: '2026-12-10T10:00:00Z',
    }));
    expect(result.current.timeLeft).toBe(3);
    expect(result.current.timeExpired).toBe(false);

    act(() => { vi.advanceTimersByTime(3100); });
    expect(result.current.timeLeft).toBe(0);
    expect(result.current.timeExpired).toBe(true);
    expect(onExpire).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('opens only the section whose time is running', () => {
    fakeClock();
    const { result } = renderHook(() => useExamTimer({ active: true, attemptId: 'attempt-2', onExpire: vi.fn() }));
    act(() => result.current.updateDeadline({
      deadline_at: '2026-12-10T10:00:20Z', server_time: '2026-12-10T10:00:00Z',
      sections: [{ name: 'Aptitude', closes_in: 5 }, { name: 'Verbal', closes_in: 20 }],
    }));
    expect(result.current.openSection).toBe('Aptitude');
    expect(result.current.beforeLastSection).toBe(true);

    act(() => { vi.advanceTimersByTime(6000); });
    expect(result.current.openSection).toBe('Verbal');
    expect(result.current.beforeLastSection).toBe(false);
  });

  it('rejects an invalid deadline and does nothing while inactive', () => {
    const onExpire = vi.fn();
    const { result } = renderHook(() => useExamTimer({ active: false, attemptId: 'attempt-3', onExpire }));
    expect(() => result.current.updateDeadline({ deadline_at: 'not a date', server_time: '2026-12-10T10:00:00Z' }))
      .toThrow('invalid deadline');
    expect(onExpire).not.toHaveBeenCalled();
  });
});

describe('useDraftAutosave', () => {
  it('keeps the draft unconfirmed after a failed save and confirms it on the next retry', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(jsonResponse({ draft_revision: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const messages: string[] = [];
    const draft: AssessmentDraft = { answers: { q1: 'B' }, coding_submissions: {} };

    const { result } = renderHook(() => {
      const refs = useSyncRefs('attempt-1');
      const autosave = useDraftAutosave({
        refs, active: false, attemptId: 'attempt-1', rollNumber: 'SYNTH001',
        answers: draft.answers, codingSubmissions: draft.coding_submissions,
        currentDraft: () => draft, recover: vi.fn(), flushProctorEvents: async () => true,
        hasPendingProctorEvents: () => false, setDraftMessage: message => messages.push(message),
      });
      return { refs, autosave };
    });

    await act(() => result.current.autosave.saveDraft('attempt-1', 'SYNTH001'));
    expect(messages.at(-1)).toBe('Save not confirmed. Keep this tab open to retry.');
    expect(result.current.refs.savedDraftRef.current).toBe('');

    await act(() => result.current.autosave.saveDraft('attempt-1', 'SYNTH001'));
    expect(messages.at(-1)).toBe('Draft saved.');
    expect(result.current.refs.draftRevisionRef.current).toBe(1);
    expect(result.current.refs.savedDraftRef.current).toBe(JSON.stringify(draft));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = sentBody(fetchMock.mock.calls[1]);
    expect(body).toMatchObject({ attempt_id: 'attempt-1', draft_revision: 0, answers: { q1: 'B' } });
    expect(JSON.parse(window.localStorage.getItem('draft_answers_attempt-1') || '{}').draft_revision).toBe(1);

    // Nothing changed since the confirmed save: no new request.
    await act(() => result.current.autosave.saveDraft('attempt-1', 'SYNTH001'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks the server for the attempt when the save conflicts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail: 'stale' }, 409)));
    const recover = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDraftAutosave({
      refs: useSyncRefs('attempt-1'), active: false, attemptId: 'attempt-1', rollNumber: 'SYNTH001',
      answers: { q1: 'A' }, codingSubmissions: {}, currentDraft: () => ({ answers: { q1: 'A' }, coding_submissions: {} }),
      recover, flushProctorEvents: async () => true, hasPendingProctorEvents: () => false, setDraftMessage: vi.fn(),
    }));
    await act(() => result.current.saveDraft('attempt-1', 'SYNTH001'));
    expect(recover).toHaveBeenCalledWith('attempt-1', 'SYNTH001');
  });
});

describe('useSubmitAssessment', () => {
  function setup(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubGlobal('fetch', fetchMock);
    const showResult = vi.fn();
    const setIsSubmitting = vi.fn();
    const setSubmissionError = vi.fn();
    const questions: Question[] = [
      { id: 'q1', category: 'Aptitude', topic: 'Synthetic', difficulty: 'Easy', question: 'Synthetic?', marks: 1 },
      { id: 'c1', category: 'Coding', topic: 'Synthetic', difficulty: 'Easy', question: 'Synthetic code', marks: 10 },
    ];
    const draft: AssessmentDraft = { answers: { q1: 'C', c1: 'print(1)' }, coding_submissions: {} };
    const hook = renderHook(() => useSubmitAssessment({
      refs: useSyncRefs('attempt-1'), questionsRef: useRef(questions), languageRef: useRef('python'),
      pendingProctorEventsRef: useRef<unknown[]>([]), rollNumber: 'SYNTH001', timeExpired: false, submittingCode: false,
      currentDraft: () => draft, flushProctorEvents: async () => true, recover: vi.fn().mockResolvedValue(undefined),
      showResult, setIsSubmitting, setSubmissionError, setShowSubmitModal: vi.fn(), retryDelays: [1],
    }));
    return { hook, showResult, setIsSubmitting, setSubmissionError };
  }

  it('sends one submission when submit is pressed twice', async () => {
    let release: (response: Response) => void = () => {};
    const fetchMock = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const { hook, showResult } = setup(fetchMock);

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    await act(async () => {
      first = hook.result.current();
      second = hook.result.current();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      release(jsonResponse({ status: 'success', assessment_status: 'completed', violation_count: 0, score: {}, report: [] }));
      await first;
      await second;
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(showResult).toHaveBeenCalledTimes(1);
    const body = sentBody(fetchMock.mock.calls[0]);
    expect(body.answers).toEqual({ q1: 'C' });
    expect(body.coding_submissions).toEqual({ c1: { code: 'print(1)', language: 'python' } });
  });

  it('shows an error and allows a new submit after a non-retryable failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ detail: 'Synthetic rejection' }, 400));
    const { hook, setSubmissionError, setIsSubmitting } = setup(fetchMock);
    await act(() => hook.result.current());
    expect(setSubmissionError).toHaveBeenLastCalledWith('Synthetic rejection');
    expect(setIsSubmitting).toHaveBeenLastCalledWith(false);

    await act(() => hook.result.current());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
