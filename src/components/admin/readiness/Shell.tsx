/** Frame for the placement staff's readiness pages: title, tabs and the shared class data. */
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { AdminNavbar } from '@/components/admin/AdminNavbar';
import type { ClassStudent } from '@/types/readiness';
import { readinessApi } from '@/utils/readinessApi';

export const select = 'min-h-[40px] rounded-md border border-ink-300 bg-white px-3 text-sm text-ink-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20';
export const ADMIN_KEY = ['admin-readiness'];

export const useClass = () => useQuery({ queryKey: [...ADMIN_KEY, 'students'], queryFn: readinessApi.students });

/** Below "Developing", or with a target company that they are not ready for. */
export const needsPreparation = (s: ClassStudent) =>
  (s.overall !== null && s.overall < 60) || (s.target !== null && s.companies[s.target]?.status === 'Needs preparation');

export const average = (values: (number | null | undefined)[]): number | null => {
  const known = values.filter((v): v is number => typeof v === 'number');
  return known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null;
};

const TABS = [['/admin/readiness', 'Institution'], ['/admin/readiness/students', 'Students'], ['/admin/readiness/reviews', 'Reviews'],
  ['/admin/readiness/settings', 'Companies and weights']] as const;

function adminName(): string {
  try {
    return JSON.parse(localStorage.getItem('learniverse_user') || 'null')?.name || 'Admin';
  } catch {
    return 'Admin';
  }
}

export function Shell({ title, intro, action, children }: { title: ReactNode; intro?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const navigate = useNavigate();
  const [name] = useState(adminName);
  const { data } = useClass();
  return (
    <div className="min-h-screen bg-paper-deep text-ink-950">
      <AdminNavbar userName={name} activeNav="readiness" onNavChange={() => navigate('/admin')} />
      <div className="mx-auto max-w-[1440px] px-4 pb-12 pt-5 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold tracking-[-0.025em] text-ink-950">{title}</h1>
            {intro && <p className="mt-1 max-w-3xl text-sm text-ink-600">{intro}</p>}
          </div>
          {action}
        </header>
        <nav aria-label="Placement readiness" className="mt-4 flex overflow-x-auto border-b border-ink-200">
          {TABS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/admin/readiness'}
                     className={({ isActive }) => `-mb-px flex min-h-[40px] items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm transition-colors ${
                       isActive ? 'border-blue-700 font-semibold text-blue-800' : 'border-transparent font-medium text-ink-600 hover:text-blue-800'}`}>
              {label}
              {label === 'Reviews' && Boolean(data?.pending_reviews) && (
                <span className="rounded-full bg-mark-100 px-1.5 text-xs font-semibold text-mark-800 tabular">{data!.pending_reviews}<span className="sr-only"> waiting</span></span>
              )}
            </NavLink>
          ))}
        </nav>
        <main className="mt-5 space-y-5">{children}</main>
      </div>
    </div>
  );
}
