/** The whole institution: how many are ready, which groups and skills need work. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorNote, Loading, Meter, Panel, StatTile, fmtDate, td, th } from '@/components/admin/teacher/ui';
import type { ClassReadiness, ClassStudent } from '@/types/readiness';
import { readinessApi } from '@/utils/readinessApi';
import { ADMIN_KEY, Shell, average, needsPreparation, select, useClass } from './Shell';

type GroupBy = 'branch' | 'section' | 'year';

const groupName = (s: ClassStudent, by: GroupBy) =>
  by === 'section' ? (s.section ? `${s.branch || 'Unknown'} ${s.section}` : 'No section recorded') : s[by] || 'Not recorded';

/** Value of the chosen measure for one student: "overall", "skill:dsa" or "company:tcs" (only when fully evaluated). */
function measure(s: ClassStudent, metric: string): number | null {
  const [kind, key] = metric.split(':');
  if (kind === 'skill') return s.skills[key] ?? null;
  if (kind === 'company') return s.companies[key]?.complete ? s.companies[key].score : null;
  return s.overall;
}

export function groups(students: ClassStudent[], by: GroupBy, metric: string) {
  const found = new Map<string, ClassStudent[]>();
  for (const s of students) found.set(groupName(s, by), [...(found.get(groupName(s, by)) ?? []), s]);
  return [...found].map(([name, members]) => ({
    name, students: members.length, scored: members.filter(s => measure(s, metric) !== null).length,
    average: average(members.map(s => measure(s, metric))), needing: members.filter(needsPreparation).length,
  })).sort((a, b) => (b.average ?? -1) - (a.average ?? -1) || a.name.localeCompare(b.name));
}

function Dashboard({ data }: { data: ClassReadiness }) {
  const [by, setBy] = useState<GroupBy>('branch');
  const [metric, setMetric] = useState('overall');
  const { students } = data;
  const scored = students.filter(s => s.overall !== null);
  const bands = [...data.classes.map(label => ({ label, count: students.filter(s => s.classification === label).length })),
    { label: 'Not enough data', count: students.length - scored.length }];
  const skills = data.skills.map(k => ({ ...k, average: average(students.map(s => s.skills[k.key])), known: students.filter(s => s.skills[k.key] !== null).length }))
    .sort((a, b) => (a.average ?? 101) - (b.average ?? 101));
  const companies = data.companies.map(c => {
    const complete = students.filter(s => s.companies[c.slug]?.complete);
    return { ...c, judged: complete.length, ready: complete.filter(s => s.companies[c.slug].meets_all).length, average: average(complete.map(s => s.companies[c.slug].score)) };
  });
  const outdated = students.filter(s => s.calculated_on && !s.current_settings).length;
  const rows = groups(students, by, metric);
  return (
    <>
      {(outdated > 0 || !data.last_calculated) && students.length > 0 && (
        <p className="rounded-md border border-mark-200 bg-mark-50 px-4 py-2.5 text-sm text-mark-800">
          {data.last_calculated ? `${outdated} students still have scores from older weights or benchmarks.` : 'No scores are stored yet.'} Press Recalculate everyone to update them.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Students" value={students.length} detail={`${scored.length} with a score`} />
        <StatTile label="Average readiness" value={average(scored.map(s => s.overall)) ?? '–'} detail="Out of 100" />
        <StatTile label="Strong or better" value={scored.filter(s => s.overall! >= 75).length} detail="75 and above" />
        <StatTile label="Need preparation" value={<Link className="hover:underline" to="/admin/readiness/students?show=preparation">{students.filter(needsPreparation).length}</Link>} detail="Below 60, or not ready for their target" />
        <StatTile label="Waiting for review" value={<Link className="hover:underline" to="/admin/readiness/reviews">{data.pending_reviews}</Link>} detail="Projects, experience, resumes" />
      </div>
      <Panel title="Compare groups" subtitle="Averages use only the students who have been evaluated."
             action={(
               <div className="flex flex-wrap gap-2">
                 <select aria-label="Group by" className={select} value={by} onChange={e => setBy(e.target.value as GroupBy)}>
                   <option value="branch">Departments</option><option value="section">Sections</option><option value="year">Years</option>
                 </select>
                 <select aria-label="Measure" className={select} value={metric} onChange={e => setMetric(e.target.value)}>
                   <option value="overall">Overall readiness</option>
                   <optgroup label="Skills">{data.skills.map(s => <option key={s.key} value={`skill:${s.key}`}>{s.label}</option>)}</optgroup>
                   <optgroup label="Companies">{data.companies.map(c => <option key={c.slug} value={`company:${c.slug}`}>{c.name}</option>)}</optgroup>
                 </select>
               </div>
             )}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px]">
            <thead><tr className="border-b border-ink-200"><th className={th}>Group</th><th className={`${th} w-2/5`}>Average</th><th className={th}>Evaluated</th><th className={th}>Need preparation</th></tr></thead>
            <tbody>
              {rows.map(g => (
                <tr key={g.name} className="border-b border-ink-100 last:border-0">
                  <td className={`${td} font-semibold text-ink-950`}>{g.name}</td>
                  <td className={td}><div className="flex items-center gap-3"><span className="w-8 text-right font-semibold tabular">{g.average ?? '–'}</span><Meter value={g.average} label={`${g.name} average`} /></div></td>
                  <td className={`${td} tabular`}>{g.scored} of {g.students}</td>
                  <td className={`${td} tabular`}>{g.needing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Classification" subtitle="Students in each class">
          <ul className="space-y-3">
            {bands.map(b => (
              <li key={b.label} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 text-sm">
                <span className="text-ink-800">{b.label}</span><Meter value={b.count} max={students.length} label={b.label} tone={b.label === 'Not enough data' ? 'bg-ink-300' : undefined} />
                <span className="text-right font-semibold tabular">{b.count}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Skills, weakest first" subtitle="Average of evaluated students">
          <ul className="space-y-3">
            {skills.map(s => (
              <li key={s.key} className="grid grid-cols-[1fr_5rem_2rem] items-center gap-3 text-sm">
                <span className="text-ink-800">{s.label}<span className="block text-xs text-ink-600 tabular">{s.known} evaluated</span></span>
                <Meter value={s.average} label={s.label} /><span className="text-right font-semibold tabular">{s.average ?? '–'}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Companies" subtitle="Students with every needed skill evaluated">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-ink-200 text-left text-xs text-ink-600"><th className="py-1.5 font-semibold">Company</th><th className="py-1.5 text-right font-semibold">Evaluated</th><th className="py-1.5 text-right font-semibold">Meet all</th><th className="py-1.5 text-right font-semibold">Average</th></tr></thead>
            <tbody>
              {companies.map(c => (
                <tr key={c.slug} className="border-b border-ink-100 last:border-0"><td className="py-2 text-ink-900">{c.name}</td><td className="py-2 text-right tabular">{c.judged}</td><td className="py-2 text-right font-semibold tabular">{c.ready}</td><td className="py-2 text-right tabular">{c.average ?? '–'}</td></tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}

export default function Institution() {
  const client = useQueryClient();
  const query = useClass();
  const recalculate = useMutation({ mutationFn: readinessApi.recalculate, onSuccess: () => client.invalidateQueries({ queryKey: ADMIN_KEY }) });
  return (
    <Shell title="Placement readiness" intro={query.data?.last_calculated ? `Scores last calculated ${fmtDate(query.data.last_calculated)}. A student's own score also updates when they open their page.` : undefined}
           action={<button type="button" className="btn-primary disabled:opacity-60" disabled={recalculate.isPending} onClick={() => recalculate.mutate()}>{recalculate.isPending ? 'Recalculating…' : 'Recalculate everyone'}</button>}>
      {recalculate.error && <ErrorNote error={recalculate.error} />}
      {query.data ? (query.data.students.length ? <Dashboard data={query.data} /> : <Empty>No student accounts yet.</Empty>)
        : query.error ? <ErrorNote error={query.error} /> : <Loading />}
    </Shell>
  );
}
