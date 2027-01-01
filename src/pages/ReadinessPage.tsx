/** Placement Readiness Index for the signed-in student. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Footer from '@/components/layout/Footer';
import Navbar from '@/components/layout/Navbar';
import { CompanyDetail, CompanyList } from '@/components/readiness/Companies';
import { Evidence } from '@/components/readiness/Evidence';
import { Interviews } from '@/components/readiness/Interviews';
import { Overview } from '@/components/readiness/Overview';
import { Progress } from '@/components/readiness/Progress';
import { myKey, readinessApi } from '@/utils/readinessApi';

const TABS = [['/readiness', 'Overview'], ['/readiness/companies', 'Companies'], ['/readiness/progress', 'Progress'],
  ['/readiness/interviews', 'Interviews'], ['/readiness/evidence', 'Projects and resume']] as const;

function Loaded<T>({ query, children }: { query: { data?: T; error: Error | null; refetch: () => unknown }; children: (data: T) => ReactNode }) {
  if (query.data) return <>{children(query.data)}</>;
  if (query.error) {
    return (
      <div role="alert" className="rounded-xl border border-redpen-200 bg-redpen-50 p-5 text-sm text-redpen-800">
        <p>{query.error.message}</p>
        <button type="button" onClick={() => void query.refetch()} className="mt-2 min-h-[36px] font-semibold underline">Try again</button>
      </div>
    );
  }
  return <p role="status" className="py-16 text-center text-sm text-ink-600">Working out your readiness…</p>;
}

export default function ReadinessPage() {
  const client = useQueryClient();
  const tabs = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    // On a phone the tabs scroll sideways: keep the open one in sight.
    const active = tabs.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (tabs.current && active) tabs.current.scrollLeft = active.offsetLeft - tabs.current.offsetLeft - 16;
  }, [pathname]);
  const view = useQuery({ queryKey: myKey('me'), queryFn: () => readinessApi.mine() });
  const refresh = useMutation({
    mutationFn: () => readinessApi.mine(true),
    onSuccess: data => { client.setQueryData(myKey('me'), data); void client.invalidateQueries({ queryKey: myKey('history') }); },
  });
  const target = useMutation({ mutationFn: readinessApi.setTarget, onSuccess: () => client.invalidateQueries({ queryKey: myKey('me') }) });
  const history = useQuery({ queryKey: myKey('history'), queryFn: readinessApi.history });
  const interviews = useQuery({ queryKey: myKey('interviews'), queryFn: readinessApi.interviews });
  const companies = { onTarget: target.mutate, saving: target.isPending };
  const failed = refresh.error ?? target.error;
  return (
    <div className="flex min-h-screen flex-col bg-paper-deep text-ink-900">
      <Navbar />
      <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pb-24 pt-24 sm:px-8 sm:pt-28">
        <h1 className="font-display text-3xl font-semibold tracking-[-0.025em] text-ink-950 sm:text-4xl">Placement readiness</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-600 sm:text-base">How ready you are, for which companies, and what to work on next. Built from your real results on Learniverse.</p>
        <nav ref={tabs} aria-label="Placement readiness" className="-mx-4 mt-5 flex overflow-x-auto border-b border-ink-200 px-4 sm:mx-0 sm:px-0">
          {TABS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/readiness'}
                     className={({ isActive }) => `-mb-px flex min-h-[44px] items-center whitespace-nowrap border-b-2 px-3.5 text-sm transition-colors ${
                       isActive ? 'border-blue-700 font-semibold text-blue-800' : 'border-transparent font-medium text-ink-600 hover:text-blue-800'}`}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-6">
          {failed && <p role="alert" className="mb-4 rounded-md border border-redpen-200 bg-redpen-50 px-4 py-2.5 text-sm text-redpen-800">{failed.message}</p>}
          <Routes>
            <Route index element={<Loaded query={view}>{data => <Overview view={data} onRefresh={() => refresh.mutate()} refreshing={refresh.isPending} />}</Loaded>} />
            <Route path="companies" element={<Loaded query={view}>{data => <CompanyList view={data} {...companies} />}</Loaded>} />
            <Route path="companies/:slug" element={<Loaded query={view}>{data => <CompanyDetail view={data} {...companies} />}</Loaded>} />
            <Route path="progress" element={<Loaded query={view}>{data => <Loaded query={history}>{past => <Progress view={data} history={past} />}</Loaded>}</Loaded>} />
            <Route path="interviews" element={<Loaded query={interviews}>{data => <Interviews data={data} />}</Loaded>} />
            <Route path="evidence" element={<Evidence />} />
            <Route path="*" element={<Navigate to="/readiness" replace />} />
          </Routes>
        </div>
      </main>
      <Footer />
    </div>
  );
}
