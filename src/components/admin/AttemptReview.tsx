import { useState } from 'react';
import { reviewAttempt, type ReviewAction } from '@/services/adminQuestionBankService';

const LABELS: Record<string, string> = {
  flagged: 'Flagged for review', cleared: 'Flag cleared', cancelled: 'Cancelled', zeroed: 'Marked zero',
};
const ACTIONS: { action: ReviewAction; label: string; question: string }[] = [
  { action: 'clear', label: 'Clear flag', question: 'Clear the flag? The attempt and its marks stay as they are.' },
  { action: 'cancel', label: 'Cancel attempt', question: 'Cancel this attempt? It ends now if the student is still writing, and counts as disqualified.' },
  { action: 'zero', label: 'Mark zero', question: 'Give this attempt 0 marks? It ends now if the student is still writing.' },
];

/** The review state of one attempt, with the decisions an admin can take on a flagged one. */
export function AttemptReview({ testId, sessionId, student, state, finished, onChanged }: {
  testId: string; sessionId?: string; student: string; state?: string; finished: boolean; onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!state) return null;

  const decide = async (action: ReviewAction, question: string) => {
    const reason = window.prompt(`${student}: ${question}\n\nReason (kept in the activity log):`, '');
    if (reason === null || !sessionId) return;
    setBusy(true);
    setError('');
    try {
      await reviewAttempt(testId, sessionId, action, reason.trim().slice(0, 500));
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The decision could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1.5 space-y-1 font-sans text-[11px]">
      <span className={`inline-block rounded border px-2 py-0.5 font-semibold ${
        state === 'cleared' ? 'border-tick-200 bg-tick-50 text-tick-700' : 'border-redpen-200 bg-redpen-50 text-redpen-700'
      }`}>{LABELS[state] ?? state}</span>
      {state === 'flagged' && sessionId && (
        <div className="flex flex-wrap gap-1">
          {ACTIONS.map(({ action, label, question }) => (
            <button key={action} type="button" disabled={busy} onClick={() => void decide(action, question)}
              title={action !== 'clear' && !finished ? 'Ends the attempt now' : undefined}
              className="rounded-md border border-ink-200 bg-white px-2 py-0.5 font-semibold text-ink-800 hover:bg-ink-100 disabled:opacity-50">
              {label}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-redpen-700">{error}</p>}
    </div>
  );
}
