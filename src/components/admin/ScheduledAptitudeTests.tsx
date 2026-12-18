import { useEffect, useState } from 'react';
import { CalendarClock, Copy, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScheduledAptitudeTest, listScheduledAptitudeTests } from '@/services/adminQuestionBankService';

const when = (test: ScheduledAptitudeTest) => {
  const day = new Date(`${test.scheduled_date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${day}, ${test.start_time} to ${test.end_time}`;
};

/** Aptitude tests made from this card: edit one before it starts, or duplicate one with the same batches. */
export function ScheduledAptitudeTests({ refreshKey, onEdit, onDuplicate }: {
  refreshKey: number; onEdit: (test: ScheduledAptitudeTest) => void; onDuplicate: (test: ScheduledAptitudeTest) => void;
}) {
  const [tests, setTests] = useState<ScheduledAptitudeTest[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    listScheduledAptitudeTests()
      .then(response => { if (live) setTests(response.tests); })
      .catch(failure => { if (live) setError(failure instanceof Error ? failure.message : 'Could not load the scheduled tests.'); });
    return () => { live = false; };
  }, [refreshKey]);

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!tests) return <p className="text-sm text-muted-foreground">Loading scheduled aptitude tests…</p>;
  if (!tests.length) return null;
  return (
    <section aria-label="Scheduled aptitude tests" className="space-y-2 rounded-2xl border bg-card p-4 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><CalendarClock className="h-4 w-4" aria-hidden="true" />Scheduled aptitude tests</h2>
      <ul className="divide-y">
        {tests.map(test => (
          <li key={test.id} className="flex flex-wrap items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{test.title}</p>
              <p className="text-xs text-muted-foreground">
                {when(test)} · {test.batches.join(', ') || 'Picked students'} · {test.assigned_count} students
                {test.attempts ? ` · ${test.attempts} attempts` : ''}{test.past ? ' · finished' : !test.editable ? ' · started' : ''}
              </p>
            </div>
            {test.editable && (
              <Button type="button" variant="outline" size="sm" onClick={() => onEdit(test)} aria-label={`Edit ${test.title}`}>
                <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Edit
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => onDuplicate(test)} aria-label={`Duplicate ${test.title}`}>
              <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Duplicate
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
