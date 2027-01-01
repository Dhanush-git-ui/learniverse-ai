/** Every student's scores, with filters and a CSV of what is shown. */
import { Download, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Empty, ErrorNote, Loading, td, th } from '@/components/admin/teacher/ui';
import { StatusBadge } from '@/components/readiness/parts';
import type { ClassReadiness, ClassStudent } from '@/types/readiness';
import { readinessCsv } from '@/utils/readinessApi';
import { downloadText } from '@/utils/teacherApi';
import { Shell, needsPreparation, select, useClass } from './Shell';

const PAGE = 50;

export function filterStudents(students: ClassStudent[], params: URLSearchParams): ClassStudent[] {
  const search = (params.get('search') ?? '').trim().toLowerCase();
  const show = params.get('show');
  return students.filter(s =>
    (['branch', 'year', 'section'] as const).every(k => !params.get(k) || s[k] === params.get(k))
    && (!search || `${s.roll_number} ${s.name}`.toLowerCase().includes(search))
    && (!show || (show === 'preparation' ? needsPreparation(s) : show === 'unscored' ? s.overall === null : s.classification === show)))
    .sort((a, b) => (a.overall ?? 101) - (b.overall ?? 101) || a.roll_number.localeCompare(b.roll_number));
}

function Table({ data }: { data: ClassReadiness }) {
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(PAGE);
  const rows = filterStudents(data.students, params);
  const company = data.companies.find(c => c.slug === params.get('company'));
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };
  const options = (key: 'branch' | 'year' | 'section') => [...new Set(data.students.map(s => s[key]).filter(Boolean))].sort();
  const pick = (key: string, label: string, all: string, values: { value: string; label: string }[]) => (
    <select aria-label={label} className={select} value={params.get(key) ?? ''} onChange={e => set(key, e.target.value)}>
      <option value="">{all}</option>{values.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
    </select>
  );
  const plain = (values: string[]) => values.map(value => ({ value, label: value }));
  return (
    <section aria-label="Students" className="rounded-xl border border-ink-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-4">
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Search by roll number or name</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
          <input type="search" className={`${select} w-full pl-9`} placeholder="Roll number or name" value={params.get('search') ?? ''} onChange={e => set('search', e.target.value)} />
        </label>
        {pick('branch', 'Department', 'All departments', plain(options('branch')))}
        {pick('year', 'Year', 'All years', plain(options('year')))}
        {pick('section', 'Section', 'All sections', plain(options('section')))}
        {pick('show', 'Readiness', 'Any readiness', [{ value: 'preparation', label: 'Needs preparation' }, ...plain(data.classes), { value: 'unscored', label: 'Not enough data' }])}
        {pick('company', 'Company column', 'Show target company', data.companies.map(c => ({ value: c.slug, label: `Show ${c.name}` })))}
        <button type="button" className="btn-ghost !min-h-[40px] !px-4 text-sm disabled:opacity-50 sm:ml-auto" disabled={!rows.length}
                onClick={() => downloadText(readinessCsv(rows, data), 'placement-readiness.csv')}>
          <Download className="h-4 w-4" aria-hidden="true" />Export {rows.length} as CSV
        </button>
      </div>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead><tr className="border-b border-ink-200"><th className={th}>Student</th><th className={th}>Group</th><th className={th}>Overall</th><th className={th}>Evaluated</th><th className={th}>{company?.name ?? 'Target company'}</th></tr></thead>
            <tbody>
              {rows.slice(0, limit).map(s => {
                const slug = company?.slug ?? s.target;
                const result = slug ? s.companies[slug] : undefined;
                return (
                  <tr key={s.key} className="border-b border-ink-100 last:border-0 hover:bg-blue-50/40">
                    <td className={td}><Link to={`/admin/readiness/students/${encodeURIComponent(s.key)}`} className="font-semibold text-blue-700 hover:underline">{s.name || s.roll_number}</Link><span className="block text-xs text-ink-600">{s.roll_number}</span></td>
                    <td className={td}>{[s.branch, s.year, s.section && `Section ${s.section}`].filter(Boolean).join(', ') || 'Not recorded'}</td>
                    <td className={td}><span className="mr-2 inline-block w-7 font-semibold tabular">{s.overall ?? '–'}</span><StatusBadge status={s.classification ?? 'Not enough data'} /></td>
                    <td className={`${td} tabular`}>{s.coverage}%</td>
                    <td className={td}>{result && slug ? <><span className="mr-2 font-semibold tabular">{result.score ?? '–'}</span>{!company && `${data.companies.find(c => c.slug === slug)?.name}: `}{result.status}</> : <span className="text-ink-600">{company ? 'Not calculated' : 'None chosen'}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <div className="p-4"><Empty>No student matches these filters.</Empty></div>}
      {rows.length > limit && <div className="border-t border-ink-100 p-3 text-center"><button type="button" className="min-h-[40px] px-4 text-sm font-semibold text-blue-700 hover:underline" onClick={() => setLimit(limit + PAGE)}>Show more ({rows.length - limit} left)</button></div>}
    </section>
  );
}

export default function Students() {
  const query = useClass();
  return (
    <Shell title="Students" intro="Lowest readiness first. Open a student to see why, and to record an interview.">
      {query.data ? <Table data={query.data} /> : query.error ? <ErrorNote error={query.error} /> : <Loading />}
    </Shell>
  );
}
