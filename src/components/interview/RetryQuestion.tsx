/** Answer one question from a practice report again and see the new marks straight away. */
import { useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ReportQuestion } from '@/types/interview';

const MAX_RETRIES = 3;

interface Props {
  question: ReportQuestion;
  onRetry: (text: string) => Promise<void>;
}

export function RetryQuestion({ question, onRetry }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = question.retry;
  const left = MAX_RETRIES - (retry?.tries ?? 0);

  async function send() {
    setBusy(true);
    setError('');
    try {
      await onRetry(text.trim());
      setText('');
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {retry && (
        <div className="rounded-md border border-blue-200 bg-blue-50 p-3.5 space-y-1">
          <p className="font-semibold text-ink-950">
            Your retry: <span className="font-mono text-blue-700 tabular">{retry.score}/10</span>
            <span className="font-normal text-ink-700"> (first answer {question.score}/10)</span>
          </p>
          {retry.feedback && <p className="text-ink-700">{retry.feedback}</p>}
        </div>
      )}
      {open ? (
        <div className="space-y-2">
          <label className="block space-y-1.5">
            <span className="font-medium text-ink-900">Your new answer</span>
            <textarea value={text} onChange={e => setText(e.target.value.slice(0, 4000))} rows={4}
                      className="w-full rounded-md border border-ink-300 bg-white px-3 py-2 text-ink-950 focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20" />
          </label>
          {error && <p role="alert" className="text-redpen-700">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={() => void send()} disabled={busy || !text.trim()}>
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Mark my answer
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      ) : left > 0 && (
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
          <RotateCcw className="w-3.5 h-3.5 mr-2" />Try this question again
        </Button>
      )}
    </div>
  );
}
