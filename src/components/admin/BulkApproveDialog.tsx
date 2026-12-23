import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  bulkApproveQuestions, previewBulkApprove,
  type BulkApproveSelection, type BulkSkipped, type BulkSkipReason,
} from '../../services/adminQuestionBankService';

const SKIP_LABELS: Record<BulkSkipReason, string> = {
  missing_answer_key: 'without a usable answer key or options',
  missing_test_cases: 'coding, without test cases the grader can run',
  incomplete: 'with missing content',
  unsupported_type: 'of a type tests cannot use',
  not_pending: 'no longer pending',
};

const total = (skipped: BulkSkipped) => Object.values(skipped).reduce((sum, count) => sum + (count ?? 0), 0);

export function BulkApproveDialog({ selection, onClose, onApproved }: {
  selection: BulkApproveSelection;
  onClose: () => void;
  onApproved: (approved: number, skipped: number) => void;
}) {
  const [preview, setPreview] = useState<{ approvable: number; skipped: BulkSkipped } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    previewBulkApprove(selection).then(result => {
      if (!cancelled) setPreview(result);
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not count the questions.');
    });
    return () => { cancelled = true; };
  }, [selection, attempt]);

  const count = preview?.approvable ?? 0;
  const valid = count > 0 && evidence.trim().length >= 20;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await bulkApproveQuestions(selection, evidence.trim(), count);
      onApproved(result.approved, total(result.skipped));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not approve the questions.');
      setAttempt(value => value + 1);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const skipped = preview ? (Object.entries(preview.skipped) as Array<[BulkSkipReason, number]>) : [];

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving.current) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Approve questions in bulk</DialogTitle>
          <DialogDescription>Approved questions can be used in tests straight away. This page has no bulk undo.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => void submit(event)}>
          <div className="space-y-2 rounded-lg border bg-muted/50 p-3 text-sm" aria-live="polite">
            {preview ? (
              <>
                <p className="font-semibold">{count.toLocaleString()} pending {count === 1 ? 'question' : 'questions'} will be approved.</p>
                {skipped.length > 0 && (
                  <div className="text-muted-foreground">
                    <p>Left as they are, to review one by one:</p>
                    <ul className="list-disc pl-5">
                      {skipped.map(([reason, number]) => <li key={reason}>{number.toLocaleString()} {SKIP_LABELS[reason] ?? reason}</li>)}
                    </ul>
                  </div>
                )}
              </>
            ) : <p>{error && !busy ? 'The questions could not be counted.' : 'Counting questions…'}</p>}
          </div>
          <label className="block space-y-1 text-sm font-medium">How were these answers checked?
            <Textarea minLength={20} maxLength={4000} required disabled={busy} value={evidence} onChange={event => setEvidence(event.target.value)} />
            <span className="text-xs font-normal text-muted-foreground">At least 20 characters. Saved with your account on every question approved.</span>
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!valid || busy}>{busy ? 'Approving…' : `Approve ${count.toLocaleString()} ${count === 1 ? 'question' : 'questions'}`}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
