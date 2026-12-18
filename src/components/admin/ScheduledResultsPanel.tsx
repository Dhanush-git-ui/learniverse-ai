import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { setScheduledResultsPublished } from '@/services/adminQuestionBankService';

export type TopicSummaryRow = { topic: string; correct: number; questions: number; percentage: number; weak_students: number };

type Props = {
  testId: string;
  published: boolean;
  completed: number;
  topics: TopicSummaryRow[];
  /** Students still writing; publishing now would show them their classmates' marks are out. */
  writing?: number;
  /** Reload the monitor after the release state changes. */
  onChanged: () => void;
};

/** The group's topic-wise report and the switch that releases marks to students. */
export function ScheduledResultsPanel({ testId, published, completed, topics, writing = 0, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = async () => {
    if (!published && writing > 0 && !window.confirm(
      `${writing} student${writing === 1 ? ' is' : 's are'} still writing this test. Publish the results now anyway?`)) return;
    setBusy(true);
    setError('');
    try {
      await setScheduledResultsPublished(testId, !published);
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change the results.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="group-report-heading" className="space-y-3 rounded-lg border border-ink-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="group-report-heading" className="font-heading font-semibold text-ink-950">Results</h3>
          <p className="text-xs text-ink-600">
            {published
              ? 'Students can see their marks and weak topics on their dashboard.'
              : 'Students only see “Submitted”. Marks stay with you until you publish them.'}
          </p>
        </div>
        <Button size="sm" variant={published ? 'outline' : 'default'} disabled={busy} onClick={() => void toggle()}>
          {published ? 'Hide results from students' : 'Publish results'}
        </Button>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {topics.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <caption className="mb-1 text-left text-ink-600">Topic-wise, weakest first ({completed} submitted). Weak = below 50% correct.</caption>
            <thead className="border-b border-ink-200 text-ink-700">
              <tr><th className="py-1.5 pr-3">Topic</th><th className="py-1.5 pr-3">Correct</th><th className="py-1.5 pr-3">Score</th><th className="py-1.5">Students weak here</th></tr>
            </thead>
            <tbody className="divide-y divide-ink-100 tabular-nums">
              {topics.map(row => (
                <tr key={row.topic}>
                  <td className="py-1.5 pr-3 font-medium text-ink-900">{row.topic}</td>
                  <td className="py-1.5 pr-3">{row.correct} / {row.questions}</td>
                  <td className={`py-1.5 pr-3 font-semibold ${row.percentage < 50 ? 'text-redpen-700' : 'text-tick-700'}`}>{row.percentage}%</td>
                  <td className="py-1.5">{row.weak_students}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
