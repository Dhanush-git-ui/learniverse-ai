/** One student: the same numbers the student sees, plus a form to record an interview held by staff. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorNote, Loading, td, th } from '@/components/admin/teacher/ui';
import { EvidenceEntry } from '@/components/readiness/Evidence';
import { Interviews } from '@/components/readiness/Interviews';
import { Overview } from '@/components/readiness/Overview';
import { Progress } from '@/components/readiness/Progress';
import { StatusBadge, card, field, points } from '@/components/readiness/parts';
import type { AdminStudentReadiness } from '@/types/readiness';
import { readinessApi } from '@/utils/readinessApi';
import { ADMIN_KEY, Shell } from './Shell';

function InterviewForm({ data }: { data: AdminStudentReadiness }) {
  const client = useQueryClient();
  const [scores, setScores] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const save = useMutation({
    mutationFn: () => readinessApi.addInterview(data.student.key,
      Object.fromEntries(Object.entries(scores).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])), notes),
    onSuccess: () => { setScores({}); setNotes(''); void client.invalidateQueries({ queryKey: ADMIN_KEY }); },
  });
  const filled = Object.values(scores).filter(v => v !== '').length;
  return (
    <form className={`${card} space-y-4`} aria-labelledby="record-interview" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 id="record-interview" className="font-heading text-lg font-semibold text-ink-950">Record an interview you held</h2>
        <p className="mt-1 text-sm text-ink-600">Score at least three criteria from 0 to 100. The student sees the scores and your notes, marked as staff.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {data.interviews.criteria.map(c => (
          <label key={c.key} className="text-sm font-medium text-ink-900">{c.label}
            <input type="number" min={0} max={100} step={1} inputMode="numeric" className={`${field} mt-1`} value={scores[c.key] ?? ''} onChange={e => setScores({ ...scores, [c.key]: e.target.value })} />
          </label>
        ))}
      </div>
      <label className="block text-sm font-medium text-ink-900">Notes for the student
        <textarea rows={3} maxLength={2000} className={`${field} mt-1 py-2`} value={notes} onChange={e => setNotes(e.target.value)} />
      </label>
      {save.error && <ErrorNote error={save.error} />}
      {save.isSuccess && !filled && <p role="status" className="text-sm font-medium text-tick-800">Interview saved.</p>}
      <button type="submit" className="btn-primary disabled:opacity-50" disabled={filled < 3 || save.isPending}>{save.isPending ? 'Saving…' : 'Save interview'}</button>
    </form>
  );
}

export default function Student() {
  const { key = '' } = useParams();
  const { data, error } = useQuery({ queryKey: [...ADMIN_KEY, 'student', key], queryFn: () => readinessApi.student(key) });
  const s = data?.student;
  return (
    <Shell title={s ? s.name || s.roll_number : 'Student'} intro={s && [s.roll_number, s.branch, s.year, s.section && `Section ${s.section}`].filter(Boolean).join(', ')}>
      {!data ? (error ? <ErrorNote error={error} /> : <Loading />) : (
        <div className="space-y-6">
          <Overview view={data.view} who="The student" />
          <section aria-label="Companies" className="overflow-x-auto rounded-xl border border-ink-200 bg-white">
            <table className="w-full min-w-[640px]">
              <thead><tr className="border-b border-ink-200"><th className={th}>Company</th><th className={th}>Score</th><th className={th}>Status</th><th className={th}>Below the benchmark</th></tr></thead>
              <tbody>
                {data.view.companies.map(c => (
                  <tr key={c.slug} className="border-b border-ink-100 last:border-0">
                    <td className={`${td} font-semibold text-ink-950`}>{c.name}{c.slug === data.view.target && <span className="ml-2 text-xs font-semibold text-blue-700">Target</span>}</td>
                    <td className={`${td} tabular`}>{c.score ?? '–'}</td><td className={td}><StatusBadge status={c.status} /></td>
                    <td className={td}>{c.criteria.filter(x => (x.gap ?? 0) < 0).map(x => `${x.label} by ${points(-x.gap!)}`).join(', ') || 'None of the evaluated skills'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <div className="grid gap-6 lg:grid-cols-2 lg:items-start"><Interviews data={data.interviews} links={false} /><InterviewForm data={data} /></div>
          <Progress view={data.view} history={data.history} />
          <section aria-labelledby="student-evidence" className={card}>
            <h2 id="student-evidence" className="font-heading text-lg font-semibold text-ink-950">Projects, experience and resume</h2>
            {data.evidence.length ? <ul className="divide-y divide-ink-100">{data.evidence.map(e => <EvidenceEntry key={e.evidence_id} item={e} />)}</ul> : <p className="mt-2 text-sm text-ink-600">The student has not added anything.</p>}
          </section>
        </div>
      )}
    </Shell>
  );
}
