import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { reviewQuestion } from '../../services/adminQuestionBankService';
import type { QuestionItem } from '../../types/adminAssessment';

type Decision = 'Approved' | 'Rejected';

export function QuestionReviewDialog({ question, onClose, onReviewed }: {
  question: QuestionItem;
  onClose: () => void;
  onReviewed: (decision: Decision) => void;
}) {
  const [decision, setDecision] = useState<Decision | ''>('');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState('');
  const [selectedKey, setSelectedKey] = useState<string>(question.correctAnswer || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const isMcq = !question.questionType || ['mcq', 'multiple_choice', 'multiple-choice'].includes(question.questionType.toLowerCase());
  const needsKey = decision === 'Approved' && isMcq && (question.options?.length ?? 0) >= 2 && !question.correctAnswer;
  const keyValid = !needsKey || 'ABCD'.slice(0, question.options?.length ?? 4).includes(selectedKey.toUpperCase());
  const valid = decision !== '' && note.trim().length >= 12
    && (decision === 'Rejected' || (evidence.trim().length >= 20 && keyValid));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || !decision || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await reviewQuestion(
        question.id,
        decision,
        note.trim(),
        decision === 'Approved' ? evidence.trim() : undefined,
        needsKey ? selectedKey.toUpperCase() : undefined,
      );
      onReviewed(decision);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record the question review.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving.current) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Review question</DialogTitle>
          <DialogDescription>Check the prompt and answer, then record your decision.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-lg border bg-muted/50 p-3 text-sm">
          <p className="whitespace-pre-wrap font-medium">{question.prompt}</p>
          {question.options?.map((option, index) => {
            const letter = 'ABCD'[index];
            return <p key={letter}>{letter}. {option}{(question.correctAnswer || selectedKey) === letter && ' (marked correct)'}</p>;
          })}
          {question.testCases?.length ? <p>{question.testCases.length} server-grading cases</p> : null}
          {question.referenceSolution && (
            <pre className="mt-2 overflow-x-auto rounded border bg-white p-2.5 text-xs text-ink-900">{question.referenceSolution}</pre>
          )}
          {question.explanation && <p className="whitespace-pre-wrap text-muted-foreground">{question.explanation}</p>}
        </div>
        <form className="space-y-4" onSubmit={event => void submit(event)}>
          <fieldset disabled={busy} className="space-y-4">
            <label className="block space-y-1 text-sm font-medium">Decision
              <select className="block w-full rounded-md border border-input bg-background px-3 py-2"
                value={decision} onChange={event => setDecision(event.target.value as Decision | '')}>
                <option value="">Choose a decision</option>
                <option value="Approved">Approve</option>
                <option value="Rejected">Reject</option>
              </select>
            </label>
            {needsKey && (
              <div className="space-y-2 rounded-md border border-mark-300 bg-mark-50 p-3">
                <p className="text-xs font-semibold text-ink-950">This imported question has no answer key. Choose the verified correct option:</p>
                <div className="flex flex-wrap gap-2">
                  {(question.options ?? []).map((_, index) => {
                    const letter = 'ABCD'[index];
                    const active = selectedKey.toUpperCase() === letter;
                    return (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => setSelectedKey(letter)}
                        aria-pressed={active}
                        className={`min-h-[36px] min-w-[44px] rounded-md border px-3 text-xs font-semibold transition-colors ${
                          active ? 'border-blue-700 bg-blue-700 text-white' : 'border-ink-300 bg-white text-ink-900 hover:border-blue-400'
                        }`}
                      >
                        Option {letter}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <label className="block space-y-1 text-sm font-medium">Review reason
              <Textarea minLength={12} maxLength={2000} required value={note} onChange={event => setNote(event.target.value)} />
              <span className="text-xs font-normal text-muted-foreground">At least 12 characters.</span>
            </label>
            {decision === 'Approved' && (
              <label className="block space-y-1 text-sm font-medium">Approval evidence
                <Textarea minLength={20} maxLength={4000} required value={evidence} onChange={event => setEvidence(event.target.value)} />
                <span className="text-xs font-normal text-muted-foreground">Record an independent answer check or a reliable source in at least 20 characters.</span>
              </label>
            )}
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!valid || busy}>{busy ? 'Saving…' : 'Save review'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
