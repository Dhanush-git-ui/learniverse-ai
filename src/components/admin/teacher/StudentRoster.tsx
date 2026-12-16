/** Every student in one sortable table, with search, a status filter and CSV export. */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { downloadText, studentsToCsv, teacherApi } from '@/utils/teacherApi';
import type { StudentRow } from '@/types/teacher';
import { TeacherShell, useCohortFilters } from './TeacherShell';
import { Empty, ErrorNote, Loading, Meter, RiskBadge, fmtPct, fmtWhen, scoreTone, td, th } from './ui';

type SortKey = 'name' | 'top100_solved' | 'topics_covered' | 'quiz_accuracy' | 'avg_test_pct' | 'interviews_taken'
  | 'tutor_messages' | 'last_active_at' | 'risk';

const RISK_ORDER = { high: 0, watch: 1, ok: 2 } as const;

function sortValue(row: StudentRow, key: SortKey): number | string {
  if (key === 'name') return (row.name || row.roll_number).toLowerCase();
  if (key === 'risk') return RISK_ORDER[row.risk.level];
  if (key === 'last_active_at') return row.last_active_at ? new Date(row.last_active_at).getTime() : 0;
  return row[key] ?? -1;
}

export function sortStudents(rows: StudentRow[], key: SortKey, ascending: boolean): StudentRow[] {
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    const order = x < y ? -1 : x > y ? 1 : a.roll_number.localeCompare(b.roll_number);
    return ascending ? order : -order;
  });
}

const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: 'name', label: 'Student' },
  { key: 'risk', label: 'Status' },
  { key: 'top100_solved', label: 'Top-100', numeric: true },
  { key: 'topics_covered', label: 'Topics', numeric: true },
  { key: 'quiz_accuracy', label: 'Quiz acc.', numeric: true },
  { key: 'avg_test_pct', label: 'Tests', numeric: true },
  { key: 'interviews_taken', label: 'Interviews', numeric: true },
  { key: 'tutor_messages', label: 'Tutor', numeric: true },
  { key: 'last_active_at', label: 'Last active' },
];

export default function StudentRoster() {
  const [filters] = useCohortFilters();
  const [params, setParams] = useSearchParams();
  const [typed, setTyped] = useState(params.get('q') ?? '');
  const [search, setSearch] = useState(typed);
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: 'risk', asc: true });
  const risk = params.get('risk') ?? 'all';

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const { data, error, isLoading } = useQuery({
    queryKey: ['teacher', 'students', filters, search], queryFn: () => teacherApi.students(filters, search),
  });

  const rows = useMemo(() => {
    const all = data?.students ?? [];
    const filtered = risk === 'attention' ? all.filter(s => s.risk.level !== 'ok')
      : risk === 'ok' ? all.filter(s => s.risk.level === 'ok') : all;
    return sortStudents(filtered, sort.key, sort.asc);
  }, [data, risk, sort]);

  const setRisk = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === 'all') next.delete('risk'); else next.set('risk', value);
    setParams(next, { replace: true });
  };
  const toggleSort = (key: SortKey) => setSort(s => ({ key, asc: s.key === key ? !s.asc : key === 'name' || key === 'risk' }));
  const counts = {
    all: data?.students.length ?? 0,
    attention: data?.students.filter(s => s.risk.level !== 'ok').length ?? 0,
    ok: data?.students.filter(s => s.risk.level === 'ok').length ?? 0,
  };

  return (
    <TeacherShell title="Students" intro="Everyone in the class with their progress. Click a name for the full report.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative">
            <span className="sr-only">Search students</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
            <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search by name, roll number or email"
                   className="min-h-[40px] w-72 rounded-md border border-ink-300 bg-white pl-9 pr-3 text-sm focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20" />
          </label>
          <div className="inline-flex rounded-md border border-ink-200 bg-white p-0.5" role="group" aria-label="Show">
            {([['all', 'Everyone'], ['attention', 'Needs attention'], ['ok', 'On track']] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={risk === value} onClick={() => setRisk(value)}
                      className="rounded px-3 py-1.5 text-sm font-medium text-ink-700 aria-pressed:bg-blue-700 aria-pressed:text-white">
                {label} <span className="tabular opacity-80">{counts[value]}</span>
              </button>
            ))}
          </div>
        </div>
        <Button variant="outline" disabled={!rows.length}
                onClick={() => downloadText(studentsToCsv(rows), `students-${new Date().toISOString().slice(0, 10)}.csv`)}>
          <Download className="mr-1.5 h-4 w-4" />Download CSV
        </Button>
      </div>

      {error ? <ErrorNote error={error} /> : isLoading ? <Loading /> : rows.length === 0 ? (
        <Empty>{search ? `Nobody matches “${search}”.` : 'No students to show.'}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-ink-200 bg-white">
          <table className="w-full min-w-[980px]">
            <thead className="sticky top-0 border-b border-ink-200 bg-ink-50">
              <tr>
                {COLUMNS.map(col => (
                  <th key={col.key} className={th} aria-sort={sort.key === col.key ? (sort.asc ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" onClick={() => toggleSort(col.key)} className="inline-flex items-center gap-1 uppercase hover:text-blue-800">
                      {col.label}
                      {sort.key === col.key && (sort.asc ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map(s => (
                <tr key={s.user_id} className="hover:bg-blue-50/40">
                  <td className={td}>
                    <Link to={`/admin/students/report/${encodeURIComponent(s.roll_number)}`} className="font-medium text-ink-950 hover:text-blue-700 hover:underline">
                      {s.name || s.roll_number}
                    </Link>
                    <span className="block text-xs text-ink-600 tabular">
                      {s.roll_number}{[s.branch, s.year, s.section && `Sec ${s.section}`].filter(Boolean).map(v => ` · ${v}`).join('')}
                    </span>
                  </td>
                  <td className={td}><RiskBadge level={s.risk.level} reasons={s.risk.reasons} /></td>
                  <td className={`${td} w-36`}>
                    <span className="tabular font-medium text-ink-950">{s.top100_solved}</span><span className="text-xs text-ink-500"> / 175</span>
                    <Meter value={s.top100_solved} max={175} label="Top-100 solved" />
                  </td>
                  <td className={`${td} tabular`}>{s.topics_covered}<span className="text-xs text-ink-500"> / {s.topics_total}</span></td>
                  <td className={`${td} tabular font-medium ${scoreTone(s.quiz_accuracy)}`}>
                    {fmtPct(s.quiz_accuracy)}<span className="block text-xs font-normal text-ink-500">{s.quiz_answered} answers</span>
                  </td>
                  <td className={`${td} tabular font-medium ${scoreTone(s.avg_test_pct, 60, 40)}`}>
                    {fmtPct(s.avg_test_pct)}<span className="block text-xs font-normal text-ink-500">{s.tests_taken} taken</span>
                  </td>
                  <td className={`${td} tabular`}>
                    {s.interviews_taken}{s.avg_interview_score !== null && <span className="block text-xs text-ink-500">avg {s.avg_interview_score}</span>}
                  </td>
                  <td className={`${td} tabular`}>{s.tutor_messages}</td>
                  <td className={`${td} whitespace-nowrap`}>{fmtWhen(s.last_active_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TeacherShell>
  );
}
