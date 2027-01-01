/** What students sent for review: score it or send it back with feedback. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorNote, Loading } from '@/components/admin/teacher/ui';
import { EvidenceEntry } from '@/components/readiness/Evidence';
import { card, field } from '@/components/readiness/parts';
import type { EvidenceStatus, ReviewItem } from '@/types/readiness';
import { readinessApi } from '@/utils/readinessApi';
import { ADMIN_KEY, Shell, select } from './Shell';

function ReviewForm({ item }: { item: ReviewItem }) {
  const client = useQueryClient();
  const [score, setScore] = useState(item.score === null ? '' : String(item.score));
  const [feedback, setFeedback] = useState(item.feedback);
  const save = useMutation({
    mutationFn: (accepted: boolean) => readinessApi.review(item.evidence_id, accepted, accepted ? Number(score) : null, feedback),
    onSuccess: () => client.invalidateQueries({ queryKey: ADMIN_KEY }),
  });
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-[7rem_1fr_auto] sm:items-end">
      <label className="text-sm font-medium text-ink-900">Score / 100
        <input type="number" min={0} max={100} inputMode="numeric" className={`${field} mt-1`} value={score} onChange={e => setScore(e.target.value)} />
      </label>
      <label className="text-sm font-medium text-ink-900">Feedback
        <input maxLength={1000} className={`${field} mt-1`} value={feedback} onChange={e => setFeedback(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button type="button" className="btn-primary !px-4 disabled:opacity-50" disabled={score === '' || save.isPending} onClick={() => save.mutate(true)}>Accept<span className="sr-only"> {item.title}</span></button>
        <button type="button" className="btn-ghost !px-4 disabled:opacity-50" disabled={save.isPending || !feedback.trim()} title={feedback.trim() ? undefined : 'Write feedback first'} onClick={() => save.mutate(false)}>Don&rsquo;t accept<span className="sr-only"> {item.title}</span></button>
      </div>
      {save.error && <div className="sm:col-span-3"><ErrorNote error={save.error} /></div>}
    </div>
  );
}

export default function Reviews() {
  const [status, setStatus] = useState<EvidenceStatus>('pending');
  const { data, error } = useQuery({ queryKey: [...ADMIN_KEY, 'reviews', status], queryFn: () => readinessApi.reviews(status) });
  return (
    <Shell title="Reviews" intro="Projects, experience and resumes count towards a student's score only after you have scored them. To refuse an entry, write why first."
           action={(
             <select aria-label="Show" className={select} value={status} onChange={e => setStatus(e.target.value as EvidenceStatus)}>
               <option value="pending">Waiting for review</option><option value="verified">Accepted</option><option value="rejected">Not accepted</option>
             </select>
           )}>
      {!data ? (error ? <ErrorNote error={error} /> : <Loading label="Loading reviews…" />) : data.items.length ? (
        <ul className={`${card} divide-y divide-ink-100 !py-1`}>
          {data.items.map(item => (
            <EvidenceEntry key={item.evidence_id} item={item}>
              <p className="mt-1 text-sm text-ink-700">From <Link className="font-semibold text-blue-700 hover:underline" to={`/admin/readiness/students/${encodeURIComponent(item.student_key)}`}>{item.name || item.roll_number}</Link>, {item.roll_number}{item.branch && `, ${item.branch}`}</p>
              <ReviewForm item={item} />
            </EvidenceEntry>
          ))}
        </ul>
      ) : <Empty>{status === 'pending' ? 'Nothing is waiting for review.' : 'Nothing here yet.'}</Empty>}
    </Shell>
  );
}
