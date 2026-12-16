import type { MutableRefObject } from 'react';
import { authorizedFetch, getAuthHeaders } from '@/utils/apiAuth';
import type { AssessmentDraft, AssessmentResult, Question } from '@/types/assessmentExam';
import type { ExamSyncRefs } from './useDraftAutosave';

interface SubmitAssessmentOptions {
  refs: ExamSyncRefs;
  questionsRef: MutableRefObject<Question[]>;
  languageRef: MutableRefObject<string>;
  pendingProctorEventsRef: MutableRefObject<unknown[]>;
  rollNumber: string;
  timeExpired: boolean;
  /** A coding answer is being graded; a manual submit waits for it. */
  submittingCode: boolean;
  currentDraft: () => AssessmentDraft;
  flushProctorEvents: () => Promise<boolean>;
  recover: (id: string, roll: string) => Promise<void>;
  showResult: (result: AssessmentResult) => void;
  setIsSubmitting: (value: boolean) => void;
  setSubmissionError: (value: string | null) => void;
  setShowSubmitModal: (value: boolean) => void;
  /** Delays between retries of an overloaded or unconfirmed submission. */
  retryDelays?: number[];
}

/**
 * Submits the attempt once. Concurrent calls are ignored while one is running.
 * A lost response is checked with /resume before retrying, so a submission that
 * the server already stored is shown instead of being sent again.
 */
export function useSubmitAssessment(options: SubmitAssessmentOptions) {
  const { refs, currentDraft, flushProctorEvents } = options;

  async function submitAssessment(deadlineReached = options.timeExpired) {
    const id = refs.attemptIdRef.current;
    if (!id || refs.isSubmittingRef.current || refs.resultReceivedRef.current
      || (!deadlineReached && (refs.pausedRef.current || options.submittingCode))) return;
    refs.isSubmittingRef.current = true;
    options.setIsSubmitting(true);
    options.setShowSubmitModal(false);
    options.setSubmissionError(null);
    try {
      const intendedDraft = JSON.stringify(currentDraft());
      await refs.savingDraftRef.current;
      if (!await flushProctorEvents()) throw new Error('Reconnect to confirm the proctoring log before submitting.');
      if (refs.resultReceivedRef.current) return;
      if (refs.pausedRef.current && !deadlineReached) return;
      if (intendedDraft !== JSON.stringify(currentDraft()) && !deadlineReached) {
        throw new Error('Your draft changed while preparing submission. Review your answers and submit again.');
      }
      const { answers: draftAnswers, coding_submissions: draftCoding } = currentDraft();
      const mcqAnswers = { ...draftAnswers };
      const coding = { ...draftCoding };
      for (const question of options.questionsRef.current) {
        if (question.category === 'Coding') {
          const previous = coding[question.id];
          coding[question.id] = {
            ...previous,
            code: draftAnswers[question.id] ?? previous?.code ?? '',
            language: previous?.language || options.languageRef.current,
          };
          delete mcqAnswers[question.id];
        }
      }
      const revision = refs.draftRevisionRef.current;
      const proctorToken = refs.proctorTokenRef.current;
      const submission = JSON.stringify({
        attempt_id: id,
        proctor_token: proctorToken,
        draft_revision: revision,
        answers: mcqAnswers,
        coding_submissions: coding,
      });
      const retryDelays = options.retryDelays ?? [350, 750, 1500];
      for (let attempt = 0; ; attempt++) {
        if (refs.resultReceivedRef.current || refs.attemptIdRef.current !== id || refs.proctorTokenRef.current !== proctorToken) return;
        if (attempt > 0) {
          if (refs.pausedRef.current && !deadlineReached) return;
          if (revision !== refs.draftRevisionRef.current || (!deadlineReached && intendedDraft !== JSON.stringify(currentDraft()))) {
            throw new Error('Your draft changed. Review your answers before submitting again.');
          }
          if (options.pendingProctorEventsRef.current.length && !await flushProctorEvents()) {
            throw new Error('Reconnect to confirm the proctoring log before submitting.');
          }
        }
        const response = await authorizedFetch('/api/assessment/submit', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          signal: AbortSignal.timeout(20000),
          body: submission,
        }).catch(() => undefined);
        const data = await response?.json().catch(() => ({})) ?? {};
        if (refs.attemptIdRef.current !== id || refs.resultReceivedRef.current) return;
        if (response?.ok && data.status === 'success') {
          options.showResult(data);
          return;
        }
        if (response?.status === 409) {
          await options.recover(id, options.rollNumber);
          if (!refs.resultReceivedRef.current) throw new Error(data.detail || 'Review the recovered draft and retry submission.');
          return;
        }
        // A timeout, a dropped response, or a gateway failure can occur after commit.
        const outcomeUnknown = !response || response.ok || [502, 504].includes(response.status);
        if (outcomeUnknown) {
          await options.recover(id, options.rollNumber).catch(() => undefined);
          if (refs.resultReceivedRef.current) return;
        }
        const retryable = outcomeUnknown || response?.status === 429 || response?.status === 503;
        if (!retryable || attempt >= retryDelays.length || !navigator.onLine) {
          throw new Error(data.detail || 'Submission could not be confirmed. Your draft is still available. Please retry.');
        }
        const retryAfterMs = Number(response?.headers.get('Retry-After')) * 1000;
        const delay = Math.max(retryDelays[attempt], Math.min(retryAfterMs || 0, 3000));
        await new Promise(resolve => setTimeout(resolve, delay + Math.random() * 150));
      }
    } catch (error) {
      options.setSubmissionError(error instanceof Error ? error.message : 'Submission could not be confirmed. Please retry.');
      options.setShowSubmitModal(false);
    } finally {
      refs.isSubmittingRef.current = false;
      options.setIsSubmitting(false);
    }
  }

  return submitAssessment;
}
