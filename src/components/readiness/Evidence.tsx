/** Projects, experience and resumes. Nothing counts until placement staff have scored it. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, ExternalLink, XCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { EvidenceInput, EvidenceItem, EvidenceKind, EvidenceStatus } from '@/types/readiness';
import { myKey, readinessApi } from '@/utils/readinessApi';
import { card, field, formatDay } from './parts';

export const KINDS: Record<EvidenceKind, { label: string; title: string; hint: string }> = {
  project: { label: 'Project', title: 'Project name', hint: 'What it does, what you built yourself, and the technologies.' },
  experience: { label: 'Internship, hackathon, training or certificate', title: 'What it was and where', hint: 'Dates, your role and what you did.' },
  resume: { label: 'Resume or professional profile', title: 'Name it, for example "Resume, January"', hint: 'Anything staff should know when they read it.' },
};

const STATUS: Record<EvidenceStatus, { label: string; style: string; Icon: typeof Clock }> = {
  pending: { label: 'Waiting for review', style: 'text-mark-800', Icon: Clock },
  verified: { label: 'Reviewed', style: 'text-tick-800', Icon: CheckCircle2 },
  rejected: { label: 'Not accepted', style: 'text-redpen-800', Icon: XCircle },
};

export function EvidenceEntry({ item, children }: { item: EvidenceItem; children?: React.ReactNode }) {
  const { label, style, Icon } = STATUS[item.status];
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-ink-950">{item.title}</p>
          <p className="text-xs text-ink-600">{KINDS[item.kind].label}, added {formatDay(item.created_at)}</p>
        </div>
        <span className={`inline-flex items-center gap-1 text-xs font-semibold ${style}`}>
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}{item.score !== null && `: ${item.score}/100`}
        </span>
      </div>
      {item.description && <p className="mt-2 max-w-3xl whitespace-pre-line break-words text-sm text-ink-700">{item.description}</p>}
      {item.link && (
        <a href={item.link} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-flex min-h-[32px] max-w-full items-center gap-1 text-sm font-medium text-blue-700 hover:underline">
          <span className="truncate">{item.link}</span><ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </a>
      )}
      {item.feedback && <p className="mt-2 text-sm text-ink-800"><strong className="font-semibold">Staff feedback:</strong> {item.feedback}</p>}
      {children}
    </li>
  );
}

const EMPTY: EvidenceInput = { kind: 'project', title: '', description: '', link: '' };

export function Evidence() {
  const client = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const [removing, setRemoving] = useState<string | null>(null);
  const list = useQuery({ queryKey: myKey('evidence'), queryFn: readinessApi.evidence });
  const refresh = () => client.invalidateQueries({ queryKey: ['readiness'] });
  const add = useMutation({ mutationFn: readinessApi.addEvidence, onSuccess: () => { setForm({ ...EMPTY, kind: form.kind }); void refresh(); } });
  const remove = useMutation({ mutationFn: readinessApi.deleteEvidence, onSuccess: () => { setRemoving(null); void refresh(); } });
  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate(form); };
  const error = add.error ?? remove.error ?? list.error;
  const text = (key: 'title' | 'description' | 'link') => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_3fr] lg:items-start">
      <form onSubmit={submit} className={`${card} space-y-4`} aria-labelledby="add-evidence">
        <div>
          <h2 id="add-evidence" className="font-heading text-lg font-semibold text-ink-950">Add something for review</h2>
          <p className="mt-1 text-sm text-ink-600">Placement staff read it and give a score. It does not change your index before that.</p>
        </div>
        <label className="block text-sm font-semibold text-ink-900">Type
          <select className={`${field} mt-1 font-normal`} value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as EvidenceKind })}>
            {Object.entries(KINDS).map(([value, k]) => <option key={value} value={value}>{k.label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-ink-900">{KINDS[form.kind].title}
          <input required minLength={3} maxLength={150} className={`${field} mt-1 font-normal`} {...text('title')} />
        </label>
        <label className="block text-sm font-semibold text-ink-900">Link
          <input type="url" maxLength={500} placeholder="https://" className={`${field} mt-1 font-normal`} {...text('link')} />
          <span className="mt-1 block text-xs font-normal text-ink-600">GitHub, a live site, or a Drive file staff can open.</span>
        </label>
        <label className="block text-sm font-semibold text-ink-900">Description
          <textarea rows={4} maxLength={3000} className={`${field} mt-1 py-2 font-normal`} {...text('description')} />
          <span className="mt-1 block text-xs font-normal text-ink-600">{KINDS[form.kind].hint}</span>
        </label>
        {error && <p role="alert" className="text-sm text-redpen-800">{error.message}</p>}
        <button type="submit" className="btn-primary w-full disabled:opacity-60" disabled={add.isPending}>{add.isPending ? 'Sending…' : 'Send for review'}</button>
      </form>
      <section aria-labelledby="my-evidence" className={card}>
        <h2 id="my-evidence" className="font-heading text-lg font-semibold text-ink-950">What you have added</h2>
        {list.data?.items.length ? (
          <ul className="mt-1 divide-y divide-ink-100">
            {list.data.items.map(item => (
              <EvidenceEntry key={item.evidence_id} item={item}>
                <div className="mt-2 flex gap-4 text-sm">
                  {removing === item.evidence_id ? (
                    <>
                      <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(item.evidence_id)} className="min-h-[36px] font-semibold text-redpen-800 hover:underline">
                        {item.score === null ? 'Yes, remove it' : 'Yes, remove it and its score'}
                      </button>
                      <button type="button" onClick={() => setRemoving(null)} className="min-h-[36px] font-semibold text-ink-700 hover:underline">Keep it</button>
                    </>
                  ) : <button type="button" onClick={() => setRemoving(item.evidence_id)} className="min-h-[36px] font-medium text-ink-600 hover:text-redpen-800 hover:underline">Remove<span className="sr-only"> {item.title}</span></button>}
                </div>
              </EvidenceEntry>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-ink-600">{list.isLoading ? 'Loading…' : 'Nothing yet. A project with a working link is a good first entry.'}</p>}
      </section>
    </div>
  );
}
