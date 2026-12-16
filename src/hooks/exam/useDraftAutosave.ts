import { useEffect, useRef, type MutableRefObject } from 'react';
import { authorizedFetch, getAuthHeaders } from '@/utils/apiAuth';
import { writeAttemptStorage } from '@/utils/attemptStorage';
import type { AssessmentDraft, CodingSubmissions } from '@/types/assessmentExam';

/** Mutable attempt state shared by the exam page, autosave and submit. */
export interface ExamSyncRefs {
  attemptIdRef: MutableRefObject<string | null>;
  draftRevisionRef: MutableRefObject<number>;
  /** JSON of the last draft the server confirmed. */
  savedDraftRef: MutableRefObject<string>;
  savingDraftRef: MutableRefObject<Promise<void> | null>;
  isSubmittingRef: MutableRefObject<boolean>;
  resultReceivedRef: MutableRefObject<boolean>;
  proctorTokenRef: MutableRefObject<string>;
  pausedRef: MutableRefObject<boolean>;
}

interface DraftAutosaveOptions {
  refs: ExamSyncRefs;
  /** True while the timed test is on screen. */
  active: boolean;
  attemptId: string | null;
  rollNumber: string;
  answers: Record<string, string>;
  codingSubmissions: CodingSubmissions;
  currentDraft: () => AssessmentDraft;
  /** Ask the server for the attempt (after a 409 or a reconnect). */
  recover: (id: string, roll: string) => Promise<void>;
  flushProctorEvents: () => Promise<boolean>;
  hasPendingProctorEvents: () => boolean;
  setDraftMessage: (message: string) => void;
}

/**
 * Saves the draft to the server every 5-7 seconds while it changed, and keeps a local
 * copy so a reload can resume. A failed save is retried on the next tick.
 */
export function useDraftAutosave(options: DraftAutosaveOptions) {
  const { refs, active, attemptId, rollNumber, answers, codingSubmissions, currentDraft, setDraftMessage } = options;

  function rememberDraft(id: string) {
    writeAttemptStorage(`draft_answers_${id}`, JSON.stringify({
      ...currentDraft(), draft_revision: refs.draftRevisionRef.current,
    }));
  }

  useEffect(() => {
    if (!active || !attemptId || refs.resultReceivedRef.current) return;
    const draft = { answers, coding_submissions: codingSubmissions };
    writeAttemptStorage(
      `draft_answers_${attemptId}`,
      JSON.stringify({ ...draft, draft_revision: refs.draftRevisionRef.current }),
    );
    if (JSON.stringify(draft) !== refs.savedDraftRef.current) setDraftMessage('Changes are waiting to sync.');
  }, [active, attemptId, answers, codingSubmissions]);

  async function saveDraft(id: string, roll: string) {
    if (refs.savingDraftRef.current || refs.isSubmittingRef.current || refs.resultReceivedRef.current || !navigator.onLine) return;
    const draft = currentDraft();
    const fingerprint = JSON.stringify(draft);
    if (fingerprint === refs.savedDraftRef.current) return;
    const request = (async () => {
      try {
        const response = await authorizedFetch('/api/assessment/autosave', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            ...draft, attempt_id: id, draft_revision: refs.draftRevisionRef.current, proctor_token: refs.proctorTokenRef.current,
          }),
        });
        if (refs.resultReceivedRef.current || refs.attemptIdRef.current !== id) return;
        if (response.status === 409) {
          await recoverRef.current(id, roll);
          return;
        }
        if (!response.ok) throw new Error('Save was not confirmed');
        const data = await response.json();
        if (refs.resultReceivedRef.current || refs.attemptIdRef.current !== id) return;
        refs.draftRevisionRef.current = data.draft_revision;
        refs.savedDraftRef.current = fingerprint;
        rememberDraft(id);
        setDraftMessage(fingerprint === JSON.stringify(currentDraft()) ? 'Draft saved.' : 'New changes are waiting to sync.');
      } catch {
        if (!refs.resultReceivedRef.current) setDraftMessage('Save not confirmed. Keep this tab open to retry.');
      }
    })();
    refs.savingDraftRef.current = request;
    try {
      await request;
    } finally {
      refs.savingDraftRef.current = null;
    }
  }

  const saveDraftRef = useRef(saveDraft);
  const recoverRef = useRef(options.recover);
  useEffect(() => {
    saveDraftRef.current = saveDraft;
    recoverRef.current = options.recover;
  });

  useEffect(() => {
    if (!active || !attemptId) return;
    const sync = () => {
      if (!refs.pausedRef.current) void saveDraftRef.current(attemptId, rollNumber);
    };
    const reconnect = () => {
      void options.flushProctorEvents().then(confirmed => {
        if (confirmed && !refs.resultReceivedRef.current) {
          void recoverRef.current(attemptId, rollNumber)
            .then(sync)
            .catch(() => setDraftMessage('Reconnection could not be confirmed. Your draft will retry.'));
        }
      });
    };
    const timer = setInterval(() => {
      if (options.hasPendingProctorEvents()) void options.flushProctorEvents();
      sync();
    }, 5000 + Math.floor(Math.random() * 2000));
    if (options.hasPendingProctorEvents()) void options.flushProctorEvents();
    window.addEventListener('online', reconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', reconnect);
    };
  }, [active, attemptId, rollNumber]);

  return { saveDraft, saveDraftRef, rememberDraft };
}
