/** How the class is doing on the 175 Top-100 coding problems, and who solved each one. */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { teacherApi } from '@/utils/teacherApi';
import type { Top100Problem } from '@/types/teacher';
import { TeacherShell, useCohortFilters } from './TeacherShell';
import { Empty, ErrorNote, Loading, Meter, Panel, StatTile, fmtDate, fmtPct, scoreTone, td, th } from './ui';

const DIFFICULTY_STYLE: Record<string, string> = {
  Easy: 'bg-tick-50 text-tick-800 border-tick-200',
  Medium: 'bg-mark-50 text-mark-800 border-mark-200',
  Hard: 'bg-redpen-50 text-redpen-800 border-redpen-200',
};

function Difficulty({ value }: { value: string }) {
  return <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${DIFFICULTY_STYLE[value] ?? 'border-ink-200 text-ink-700'}`}>{value}</span>;
}

function ProblemDrawer({ problem, onClose }: { problem: Top100Problem; onClose: () => void }) {
  const [filters] = useCohortFilters();
  const { data, error, isLoading } = useQuery({
    queryKey: ['teacher', 'top100', problem.problem_id, filters],
    queryFn: () => teacherApi.top100Problem(problem.problem_id, filters),
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink-950/30" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={`Who attempted ${problem.title}`}
             className="h-full w-full max-w-xl overflow-y-auto bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-ink-200 bg-white px-6 py-5">
          <div>
            <p className="font-mono text-xs text-blue-700">Problem #{problem.problem_id} · {problem.category}</p>
            <h2 className="mt-1 font-heading text-xl font-semibold text-ink-950">{problem.title}</h2>
            <p className="mt-1 text-sm text-ink-600">
              {problem.solved_students} solved of {problem.attempted_students} who tried · {problem.total_attempts} runs
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-2 text-ink-600 hover:bg-ink-100"><X className="h-5 w-5" /></button>
        </header>
        <div className="px-6 py-5">
          {error ? <ErrorNote error={error} /> : isLoading || !data ? <Loading /> : data.students.length === 0 ? (
            <Empty>No student has tried this problem yet.</Empty>
          ) : (
            <table className="w-full">
              <thead className="border-b border-ink-200"><tr>
                <th className={th}>Student</th><th className={th}>Result</th><th className={th}>Runs</th><th className={th}>Last try</th>
              </tr></thead>
              <tbody className="divide-y divide-ink-100">
                {data.students.map(s => (
                  <tr key={s.roll_number}>
                    <td className={td}>
                      <Link to={`/admin/students/report/${encodeURIComponent(s.roll_number)}`} className="font-medium text-ink-950 hover:text-blue-700 hover:underline">{s.name || s.roll_number}</Link>
                      <span className="block text-xs text-ink-600">{s.roll_number}{s.languages ? ` · ${s.languages}` : ''}</span>
                    </td>
                    <td className={td}>
                      <span className={s.status === 'solved' ? 'font-semibold text-tick-700' : 'text-mark-700'}>{s.status === 'solved' ? 'Solved' : 'Not yet'}</span>
                    </td>
                    <td className={`${td} tabular`}>{s.attempts}</td>
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(s.last_ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </aside>
    </div>
  );
}

type View = 'all' | 'hardest' | 'untouched';

export default function Top100Insights() {
  const [filters] = useCohortFilters();
  const [difficulty, setDifficulty] = useState('');
  const [category, setCategory] = useState('');
  const [view, setView] = useState<View>('all');
  const [open, setOpen] = useState<Top100Problem | null>(null);
  const { data, error, isLoading } = useQuery({ queryKey: ['teacher', 'top100', filters], queryFn: () => teacherApi.top100(filters) });

  const problems = useMemo(() => {
    if (!data) return [];
    const list = view === 'hardest' ? data.hardest : view === 'untouched'
      ? data.problems.filter(p => p.attempted_students === 0) : data.problems;
    return list.filter(p => (!difficulty || p.difficulty === difficulty) && (!category || p.category === category));
  }, [data, view, difficulty, category]);

  const totalSolves = data?.problems.reduce((n, p) => n + p.solved_students, 0) ?? 0;
  const totalTried = data?.problems.reduce((n, p) => n + p.attempted_students, 0) ?? 0;
  const select = 'min-h-[40px] rounded-md border border-ink-300 bg-white px-3 text-sm';

  return (
    <TeacherShell title="Top-100 coding" intro="How the class is working through the 175-problem coding catalog. Click a problem to see who solved it.">
      {error ? <ErrorNote error={error} /> : isLoading || !data ? <Loading /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="Problems tried" value={`${175 - data.untouched}`} detail={`of 175 by at least one student · ${data.untouched} untouched`} />
            <StatTile label="Solves" value={totalSolves.toLocaleString('en-IN')} detail={`Across ${data.cohort_size} students`} />
            <StatTile label="Solve rate" value={fmtPct(totalTried ? (100 * totalSolves) / totalTried : null)}
                      tone={scoreTone(totalTried ? (100 * totalSolves) / totalTried : null, 70, 40)} detail="Solved out of attempted" />
            <StatTile label="Per student" value={data.cohort_size ? (totalSolves / data.cohort_size).toFixed(1) : '–'} detail="Average problems solved" />
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Panel title="By difficulty" subtitle="Solves out of attempts">
              <ul className="space-y-3">
                {data.by_difficulty.map(g => (
                  <li key={g.name}>
                    <div className="flex justify-between text-sm"><span className="font-medium">{g.name} <span className="font-normal text-ink-500">· {g.problems} problems</span></span>
                      <span className="tabular text-ink-700">{g.solves} / {g.attempts} · {fmtPct(g.solve_rate)}</span></div>
                    <Meter value={g.solves} max={g.attempts || 1} label={`${g.name} solve rate`} />
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="By category" subtitle="Solves out of attempts">
              <ul className="space-y-3">
                {data.by_category.map(g => (
                  <li key={g.name}>
                    <div className="flex justify-between text-sm"><span className="font-medium">{g.name} <span className="font-normal text-ink-500">· {g.problems}</span></span>
                      <span className="tabular text-ink-700">{g.solves} / {g.attempts} · {fmtPct(g.solve_rate)}</span></div>
                    <Meter value={g.solves} max={g.attempts || 1} label={`${g.name} solve rate`} />
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <Panel title="Problems" subtitle={`${problems.length} shown`}
                 action={(
                   <div className="flex flex-wrap gap-2">
                     <select aria-label="View" className={select} value={view} onChange={e => setView(e.target.value as View)}>
                       <option value="all">All problems</option><option value="hardest">Hardest for the class</option><option value="untouched">Nobody has tried</option>
                     </select>
                     <select aria-label="Difficulty" className={select} value={difficulty} onChange={e => setDifficulty(e.target.value)}>
                       <option value="">Any difficulty</option><option>Easy</option><option>Medium</option><option>Hard</option>
                     </select>
                     <select aria-label="Category" className={select} value={category} onChange={e => setCategory(e.target.value)}>
                       <option value="">Any category</option>
                       {data.by_category.map(g => <option key={g.name}>{g.name}</option>)}
                     </select>
                   </div>
                 )}>
            {problems.length === 0 ? <Empty>No problems match.</Empty> : (
              <div className="-mx-4 -my-4 max-h-[640px] overflow-auto">
                <table className="w-full min-w-[760px]">
                  <thead className="sticky top-0 border-b border-ink-200 bg-ink-50"><tr>
                    <th className={th}>#</th><th className={th}>Problem</th><th className={th}>Difficulty</th>
                    <th className={th}>Tried</th><th className={th}>Solved</th><th className={th}>Solve rate</th><th className={th}>Runs</th>
                  </tr></thead>
                  <tbody className="divide-y divide-ink-100">
                    {problems.map(p => (
                      <tr key={p.problem_id} className="cursor-pointer hover:bg-blue-50/40" onClick={() => setOpen(p)}>
                        <td className={`${td} font-mono text-xs text-ink-500`}>{p.problem_id}</td>
                        <td className={td}>
                          <button type="button" className="text-left font-medium text-ink-950 hover:text-blue-700 hover:underline" onClick={e => { e.stopPropagation(); setOpen(p); }}>{p.title}</button>
                          <span className="block text-xs text-ink-600">{p.category}</span>
                        </td>
                        <td className={td}><Difficulty value={p.difficulty} /></td>
                        <td className={`${td} tabular`}>{p.attempted_students}<span className="block text-xs text-ink-500">{fmtPct(p.reach)} of class</span></td>
                        <td className={`${td} tabular`}>{p.solved_students}</td>
                        <td className={`${td} w-40`}>
                          <span className={`tabular font-medium ${scoreTone(p.solve_rate, 70, 40)}`}>{fmtPct(p.solve_rate)}</span>
                          <Meter value={p.solve_rate} label={`${p.title} solve rate`} />
                        </td>
                        <td className={`${td} tabular`}>{p.total_attempts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          {open && <ProblemDrawer problem={open} onClose={() => setOpen(null)} />}
        </>
      )}
    </TeacherShell>
  );
}
