/** Weights, companies, benchmarks and eligibility. Every save makes a new version and keeps the old ones. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { ErrorNote, Loading, Panel, fmtDate } from '@/components/admin/teacher/ui';
import { field } from '@/components/readiness/parts';
import type { CompanySettings, ReadinessSettings, SettingsResponse } from '@/types/readiness';
import { readinessApi } from '@/utils/readinessApi';
import { ADMIN_KEY, Shell } from './Shell';

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const lines = (text: string, by: RegExp) => text.split(by).map(t => t.trim()).filter(Boolean);

/** What stops this from being saved, in the order it appears on the page. */
export function settingsProblems(settings: ReadinessSettings): string[] {
  const problems: string[] = [];
  const total = sum(Object.values(settings.weights));
  if (total !== 100) problems.push(`The index weights add up to ${total}. They must add up to 100.`);
  for (const c of settings.companies) {
    const name = c.name.trim() || 'The new company';
    const rules = Object.values(c.benchmarks);
    const weights = sum(rules.map(r => r.weight));
    if (!c.name.trim()) problems.push('Give the new company a name.');
    if (weights !== 100) problems.push(`The weights of ${name} add up to ${weights}. They must add up to 100.`);
    if (rules.some(r => r.required < 1 || r.required > 100 || r.weight < 1)) problems.push(`Benchmarks and weights of ${name} go from 1 to 100.`);
    if (c.verified && !c.source.trim()) problems.push(`Say who confirmed the benchmarks of ${name}.`);
    if (c.links.some(l => !l.startsWith('https://'))) problems.push(`Links of ${name} must start with https://`);
  }
  const slugs = settings.companies.map(c => c.slug);
  if (new Set(slugs).size !== slugs.length) problems.push('Two companies have the same name.');
  return problems;
}

function NumberBox({ label, value, onChange, max = 100 }: { label: string; value: number | null; onChange: (value: number | null) => void; max?: number }) {
  return (
    <input type="number" min={0} max={max} inputMode="numeric" aria-label={label} className={`${field} !min-h-[40px] w-20 tabular`}
           value={value ?? ''} onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))} />
  );
}

const Labelled = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block text-sm font-semibold text-ink-900">{label}<span className="mt-1 block font-normal">{children}</span>{hint && <span className="mt-1 block text-xs font-normal text-ink-600">{hint}</span>}</label>
);

const Total = ({ value }: { value: number }) => (
  <span className={`text-sm font-semibold tabular ${value === 100 ? 'text-tick-800' : 'text-redpen-800'}`}>Total {value}{value === 100 ? '' : ', needs 100'}</span>
);

function CompanyForm({ company, skills, onChange, isNew }: {
  company: CompanySettings; skills: SettingsResponse['benchmark_skills']; onChange: (patch: Partial<CompanySettings>) => void; isNew: boolean;
}) {
  const eligibility = (patch: Partial<CompanySettings['eligibility']>) => onChange({ eligibility: { ...company.eligibility, ...patch } });
  const rule = (key: string, patch: Partial<{ required: number; weight: number }> | null) => {
    const benchmarks = { ...company.benchmarks };
    if (patch === null) delete benchmarks[key];
    else benchmarks[key] = { ...(benchmarks[key] ?? { required: 60, weight: 5 }), ...patch };
    onChange({ benchmarks });
  };
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Company name"><input className={field} maxLength={80} value={company.name} onChange={e => onChange({ name: e.target.value, ...(isNew ? { slug: slugify(e.target.value) } : {}) })} /></Labelled>
        <Labelled label="Type">
          <select className={field} value={company.type} onChange={e => onChange({ type: e.target.value as CompanySettings['type'] })}><option value="service">Service-based</option><option value="product">Product-based</option></select>
        </Labelled>
      </div>
      <label className="flex min-h-[40px] items-center gap-2.5 text-sm text-ink-900"><input type="checkbox" className="h-4 w-4 accent-blue-700" checked={company.active} onChange={e => onChange({ active: e.target.checked })} />Show this company to students</label>
      <div>
        <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-ink-950">Benchmarks and weights</h3><Total value={sum(Object.values(company.benchmarks).map(r => r.weight))} /></div>
        <p className="mt-0.5 text-xs text-ink-600">Untick a skill the company does not test.</p>
        <table className="mt-2 w-full text-sm">
          <thead><tr className="border-b border-ink-200 text-left text-xs text-ink-600"><th className="py-1.5 font-semibold">Skill</th><th className="w-24 py-1.5 font-semibold">Benchmark</th><th className="w-24 py-1.5 font-semibold">Weight %</th></tr></thead>
          <tbody>
            {skills.map(s => {
              const current = company.benchmarks[s.key];
              return (
                <tr key={s.key} className="border-b border-ink-100">
                  <td className="py-1.5"><label className="flex min-h-[40px] items-center gap-2.5 text-ink-900"><input type="checkbox" className="h-4 w-4 accent-blue-700" checked={Boolean(current)} onChange={e => rule(s.key, e.target.checked ? {} : null)} />{s.label}</label></td>
                  <td className="py-1.5">{current && <NumberBox label={`${s.label} benchmark`} value={current.required} onChange={v => rule(s.key, { required: v ?? 0 })} />}</td>
                  <td className="py-1.5">{current && <NumberBox label={`${s.label} weight`} value={current.weight} onChange={v => rule(s.key, { weight: v ?? 0 })} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Labelled label="Where the benchmarks come from"><input className={field} maxLength={300} value={company.source} onChange={e => onChange({ source: e.target.value })} /></Labelled>
      <label className="flex items-start gap-2.5 text-sm text-ink-900"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-700" checked={company.verified} onChange={e => onChange({ verified: e.target.checked })} /><span>Checked by placement staff<span className="block text-xs text-ink-600">Tick only when the company or its drive notice confirmed the numbers. Students then no longer see &ldquo;Estimated benchmarks&rdquo;.</span></span></label>
      <Labelled label="How the company hires"><textarea rows={4} maxLength={1000} className={`${field} py-2`} value={company.process} onChange={e => onChange({ process: e.target.value })} /></Labelled>
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Minimum CGPA"><input type="number" step="0.1" min={0} max={10} className={field} value={company.eligibility.min_cgpa ?? ''} onChange={e => eligibility({ min_cgpa: e.target.value === '' ? null : Number(e.target.value) })} /></Labelled>
        <Labelled label="Active backlogs allowed"><input type="number" min={0} max={50} className={field} value={company.eligibility.max_backlogs ?? ''} onChange={e => eligibility({ max_backlogs: e.target.value === '' ? null : Number(e.target.value) })} /></Labelled>
      </div>
      <Labelled label="Branches" hint="Separated by commas. Leave empty for all."><input key={company.slug} className={field} defaultValue={company.eligibility.branches.join(', ')} onBlur={e => eligibility({ branches: lines(e.target.value, /,/) })} /></Labelled>
      <Labelled label="Other eligibility rules"><textarea rows={2} maxLength={1000} className={`${field} py-2`} value={company.eligibility.notes} onChange={e => eligibility({ notes: e.target.value })} /></Labelled>
      <Labelled label="Source links" hint="One per line."><textarea key={company.slug} rows={2} className={`${field} py-2`} defaultValue={company.links.join('\n')} onBlur={e => onChange({ links: lines(e.target.value, /\s+/) })} /></Labelled>
    </div>
  );
}

const BLANK: CompanySettings = {
  slug: '', name: '', type: 'service', active: true, verified: false, source: 'Learniverse estimate. Not an official cutoff.', process: '', links: [],
  benchmarks: { aptitude: { required: 65, weight: 25 }, dsa: { required: 60, weight: 25 }, technical: { required: 65, weight: 25 }, communication: { required: 65, weight: 25 } },
  eligibility: { min_cgpa: null, max_backlogs: null, branches: [], notes: '' },
};

function Editor({ data }: { data: SettingsResponse }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(data.settings);
  const [picked, setPicked] = useState(0);
  const [note, setNote] = useState('');
  const [loaded, setLoaded] = useState<number | null>(null);
  const saved = data.settings.companies.length;
  useEffect(() => { setDraft(data.settings); setLoaded(null); setNote(''); }, [data.version_id, data.settings]);
  const save = useMutation({
    mutationFn: () => readinessApi.saveSettings(data.version_id, note, draft),
    onSuccess: () => client.invalidateQueries({ queryKey: ADMIN_KEY }),
  });
  const load = useMutation({
    mutationFn: readinessApi.settingsVersion,
    onSuccess: (old, version) => { setDraft(old.settings); setPicked(0); setLoaded(version); setNote(`Back to version ${version}`); },
  });
  const changed = JSON.stringify(draft) !== JSON.stringify(data.settings);
  const problems = settingsProblems(draft);
  const company = draft.companies[picked];
  const edit = (patch: Partial<CompanySettings>) => setDraft({ ...draft, companies: draft.companies.map((c, i) => (i === picked ? { ...c, ...patch } : c)) });
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
        <Panel title="Companies">
          <div className="grid gap-5 md:grid-cols-[12rem_1fr]">
            <div>
              <ul className="flex gap-1 overflow-x-auto md:flex-col">
                {draft.companies.map((c, i) => (
                  <li key={i}>
                    <button type="button" aria-pressed={i === picked} onClick={() => setPicked(i)}
                            className={`min-h-[40px] w-full whitespace-nowrap rounded-md px-3 text-left text-sm ${i === picked ? 'bg-blue-50 font-semibold text-blue-800' : 'text-ink-800 hover:bg-blue-50/60'}`}>
                      {c.name || 'New company'}{!c.active && <span className="font-normal text-ink-600"> (hidden)</span>}
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="mt-2 inline-flex min-h-[40px] items-center gap-1.5 px-3 text-sm font-semibold text-blue-700 hover:underline"
                      onClick={() => { setDraft({ ...draft, companies: [...draft.companies, BLANK] }); setPicked(draft.companies.length); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />Add a company
              </button>
            </div>
            {company && (
              <div>
                <CompanyForm key={`${picked}-${loaded ?? data.version_id}`} company={company} skills={data.benchmark_skills} onChange={edit} isNew={picked >= saved && loaded === null} />
                {picked >= saved && loaded === null && <button type="button" className="mt-4 min-h-[40px] text-sm font-semibold text-redpen-800 hover:underline" onClick={() => { setDraft({ ...draft, companies: draft.companies.filter((_, i) => i !== picked) }); setPicked(0); }}>Discard this company</button>}
              </div>
            )}
          </div>
        </Panel>
        <div className="space-y-5">
          <Panel title="Index weights" action={<Total value={sum(Object.values(draft.weights))} />}>
            <ul className="space-y-2">
              {data.parameters.map(p => (
                <li key={p.key} className="flex items-center justify-between gap-3 text-sm text-ink-900">{p.label}
                  <span className="shrink-0"><NumberBox label={`${p.label} weight`} value={draft.weights[p.key]} onChange={v => setDraft({ ...draft, weights: { ...draft.weights, [p.key]: v ?? 0 } })} /></span></li>
              ))}
            </ul>
          </Panel>
          <Panel title="Version history" subtitle="Old scores stay tied to the version they used.">
            <ol className="divide-y divide-ink-100">
              {data.versions.map(v => (
                <li key={v.version_id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0"><span className="font-semibold text-ink-950">Version {v.version_id}</span>{v.note && <span className="text-ink-800">: {v.note}</span>}<span className="block break-words text-xs text-ink-600">{fmtDate(v.created_at)}, {v.created_by}</span></span>
                  {v.version_id === data.version_id ? <span className="text-xs font-semibold text-tick-800">In use</span>
                    : <button type="button" className="min-h-[32px] text-sm font-semibold text-blue-700 hover:underline" disabled={load.isPending} onClick={() => load.mutate(v.version_id)}>Open<span className="sr-only"> version {v.version_id}</span></button>}
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
      {changed && (
        <div className="sticky bottom-3 rounded-xl border border-blue-200 bg-white p-4 shadow-lg" role="region" aria-label="Unsaved changes">
          {loaded !== null && <p className="mb-2 text-sm text-ink-800">You are looking at version {loaded}. Saving makes it the one in use, as a new version.</p>}
          {problems.length > 0 && <ul className="mb-3 space-y-1 text-sm text-redpen-800">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
          {save.error && <div className="mb-3"><ErrorNote error={save.error} /></div>}
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label="What changed" placeholder="What changed, for the history" maxLength={300} className={`${field} sm:max-w-md`} value={note} onChange={e => setNote(e.target.value)} />
            <button type="button" className="btn-primary disabled:opacity-50" disabled={problems.length > 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save as a new version'}</button>
            <button type="button" className="btn-ghost" onClick={() => { setDraft(data.settings); setLoaded(null); setNote(''); setPicked(0); }}>Undo changes</button>
          </div>
        </div>
      )}
    </>
  );
}

export default function SettingsPage() {
  const { data, error } = useQuery({ queryKey: [...ADMIN_KEY, 'settings'], queryFn: readinessApi.settings, refetchOnWindowFocus: false });
  return (
    <Shell title="Companies and weights" intro="The starting benchmarks are estimates, not official cutoffs. Change them as you learn from real drives. Students see the new version the next time they open their page.">
      {data ? <Editor data={data} /> : error ? <ErrorNote error={error} /> : <Loading label="Loading settings…" />}
    </Shell>
  );
}
