/** Frame for the teacher pages: admin navbar, page title, section tabs and the class filter. */
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AdminNavbar } from '@/components/admin/AdminNavbar';
import { teacherApi } from '@/utils/teacherApi';
import type { CohortFilters } from '@/types/teacher';

export function useCohortFilters(): [CohortFilters, (patch: Partial<CohortFilters>) => void, string] {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => ({
    branch: params.get('branch') ?? '',
    year: params.get('year') ?? '',
    section: params.get('section') ?? '',
  }), [params]);
  const update = (patch: Partial<CohortFilters>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    setParams(next, { replace: true });
  };
  const query = ['branch', 'year', 'section'].filter(k => params.get(k))
    .map(k => `${k}=${encodeURIComponent(params.get(k) ?? '')}`).join('&');
  return [filters, update, query ? `?${query}` : ''];
}

const TABS = [
  { to: '/admin/students', label: 'Class overview', end: true },
  { to: '/admin/students/roster', label: 'Students', end: false },
  { to: '/admin/students/top100', label: 'Top-100 coding', end: false },
  { to: '/admin/students/quizzes', label: 'Quizzes & tests', end: false },
];

function adminName(): string {
  try {
    const user = JSON.parse(sessionStorage.getItem('learniverse_user') || localStorage.getItem('learniverse_user') || 'null');
    return user?.name || user?.full_name || user?.username || 'Admin';
  } catch {
    return 'Admin';
  }
}

export function CohortFilterBar() {
  const [filters, update] = useCohortFilters();
  const { data } = useQuery({ queryKey: ['teacher', 'filters'], queryFn: teacherApi.filters, staleTime: 5 * 60_000 });
  const select = 'min-h-[40px] rounded-md border border-ink-300 bg-white px-3 text-sm text-ink-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20';
  const active = Boolean(filters.branch || filters.year || filters.section);
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter the class">
      <select aria-label="Branch" className={select} value={filters.branch} onChange={e => update({ branch: e.target.value })}>
        <option value="">All branches</option>
        {(data?.branches ?? []).map(b => <option key={b} value={b}>{b}</option>)}
      </select>
      <select aria-label="Year" className={select} value={filters.year} onChange={e => update({ year: e.target.value })}
              disabled={!data?.years.length}>
        <option value="">All years</option>
        {(data?.years ?? []).map(y => <option key={y} value={y}>{y}</option>)}
      </select>
      <select aria-label="Section" className={select} value={filters.section} onChange={e => update({ section: e.target.value })}
              disabled={!data?.sections.length}>
        <option value="">All sections</option>
        {(data?.sections ?? []).map(s => <option key={s} value={s}>Section {s}</option>)}
      </select>
      {active && (
        <button type="button" className="min-h-[40px] rounded-md px-3 text-sm font-medium text-blue-700 hover:bg-blue-50"
                onClick={() => update({ branch: '', year: '', section: '' })}>
          Clear
        </button>
      )}
    </div>
  );
}

export function TeacherShell({ title, intro, children, showFilters = true, eyebrow = 'Teacher view' }: {
  title: ReactNode; intro?: ReactNode; children: ReactNode; showFilters?: boolean; eyebrow?: string;
}) {
  const navigate = useNavigate();
  const [, , query] = useCohortFilters();
  const [name] = useState(adminName);
  return (
    <div className="min-h-screen bg-paper-deep text-ink-950">
      <AdminNavbar userName={name} activeNav="students" onNavChange={() => navigate('/admin')} />
      <div className="mx-auto max-w-7xl px-4 sm:px-8 pt-8 pb-20">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-xs font-medium text-blue-700">{eyebrow}</p>
            <h1 className="mt-2 font-display text-4xl sm:text-[44px] font-semibold tracking-[-0.025em] text-ink-950">{title}</h1>
            {intro && <p className="mt-2 max-w-2xl text-ink-600">{intro}</p>}
          </div>
          {showFilters && <CohortFilterBar />}
        </header>
        <nav aria-label="Teacher sections" className="mt-6 flex flex-wrap gap-1 border-b border-ink-200">
          {TABS.map(tab => (
            <NavLink key={tab.to} to={`${tab.to}${query}`} end={tab.end}
                     className={({ isActive }) => `-mb-px border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
                       isActive ? 'border-blue-700 text-blue-800 font-semibold' : 'border-transparent text-ink-600 hover:text-blue-800'}`}>
              {tab.label}
            </NavLink>
          ))}
        </nav>
        <main className="mt-6 space-y-6">{children}</main>
      </div>
    </div>
  );
}
