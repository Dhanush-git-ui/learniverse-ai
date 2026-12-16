/** Class overview: headline numbers, 30-day activity, weakest topics and who needs attention. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { teacherApi } from '@/utils/teacherApi';
import type { ActivityDay } from '@/types/teacher';
import { TeacherShell, useCohortFilters } from './TeacherShell';
import {
  Empty, ErrorNote, Loading, Meter, Panel, RiskBadge, StatTile, fmtNum, fmtPct, fmtWhen, scoreTone, td, th,
} from './ui';

function ActivityChart({ days }: { days: ActivityDay[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(d => d.active_students));
  const shown = hover === null ? null : days[hover];
  const label = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return (
    <div>
      <div className="mb-3 h-10 text-sm text-ink-700" aria-live="polite">
        {shown ? (
          <><span className="font-semibold text-ink-950">{label(shown.day)}</span>: {shown.active_students} active students,{' '}
            {shown.quiz_answers} quiz answers, {shown.code_runs} code runs, {shown.tutor_messages} tutor questions</>
        ) : (
          <span className="text-ink-500">Hover a day to see what the class did.</span>
        )}
      </div>
      <div className="flex h-40 items-end gap-[2px] border-b border-ink-200" onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => (
          <button key={d.day} type="button" aria-label={`${label(d.day)}: ${d.active_students} active students`}
                  className="group relative flex h-full flex-1 items-end focus:outline-none"
                  onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)}>
            <span className={`block w-full rounded-t-[4px] transition-colors ${hover === i ? 'bg-blue-800' : 'bg-blue-600'}`}
                  style={{ height: `${Math.max(d.active_students ? 3 : 0, (d.active_students / max) * 100)}%` }} />
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-ink-500 tabular">
        <span>{days[0] ? label(days[0].day) : ''}</span><span>Active students per day (IST)</span>
        <span>{days.length ? label(days[days.length - 1].day) : ''}</span>
      </div>
    </div>
  );
}

export default function ClassOverview() {
  const [filters, , query] = useCohortFilters();
  const { data, error, isLoading } = useQuery({
    queryKey: ['teacher', 'overview', filters], queryFn: () => teacherApi.overview(filters),
  });
  const k = data?.kpis;

  return (
    <TeacherShell title="Class overview" intro="How your students are doing across topics, coding practice, quizzes, tests and interviews.">
      {error ? <ErrorNote error={error} /> : isLoading || !data || !k ? <Loading /> : k.students === 0 ? (
        <Empty>No students match this filter yet. Students appear here after they sign in for the first time.</Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="Students" value={fmtNum(k.students)}
                      detail={<>{k.active_7d} active in the last 7 days ({fmtPct(k.students ? (100 * k.active_7d) / k.students : null)})</>} />
            <StatTile label="Top-100 solved" value={fmtNum(k.avg_top100_solved, 1)} detail={`Average per student, out of ${k.top100_total}`} />
            <StatTile label="Quiz accuracy" value={fmtPct(k.quiz_accuracy)} tone={scoreTone(k.quiz_accuracy)}
                      detail={`${fmtNum(k.quiz_answers)} answers so far`} />
            <StatTile label="Average test score" value={fmtPct(k.avg_test_pct)} tone={scoreTone(k.avg_test_pct, 60, 40)}
                      detail={`${fmtNum(k.tests_taken)} tests taken`} />
            <StatTile label="Topics covered" value={fmtNum(k.avg_topics_covered, 1)} detail={`Average per student, out of ${k.topics_total}`} />
            <StatTile label="Interviews" value={fmtNum(k.interviews_taken)} detail="AI mock interviews taken" />
            <StatTile label="Need attention" value={fmtNum(k.needs_attention)} tone={k.needs_attention ? 'text-redpen-700' : 'text-ink-950'}
                      detail="Inactive for 2+ weeks, failing tests or very low accuracy" />
            <StatTile label="To watch" value={fmtNum(k.watch)} tone={k.watch ? 'text-mark-700' : 'text-ink-950'}
                      detail="Slowing down or below 50% on quizzes" />
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <Panel title="Activity, last 30 days" className="lg:col-span-3">
              <ActivityChart days={data.activity} />
            </Panel>
            <Panel title="Weakest topics" subtitle="Lowest class quiz accuracy" className="lg:col-span-2"
                   action={<Link to={`/admin/students/quizzes${query}`} className="text-sm font-medium text-blue-700 hover:underline">All topics</Link>}>
              {data.weakest_topics.length === 0 ? <Empty>Not enough quiz answers yet.</Empty> : (
                <ul className="space-y-4">
                  {data.weakest_topics.map(t => (
                    <li key={t.slug}>
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-medium text-ink-950">{t.title}</span>
                        <span className={`font-semibold tabular ${scoreTone(t.accuracy)}`}>{fmtPct(t.accuracy)}</span>
                      </div>
                      <Meter value={t.accuracy} label={`${t.title} accuracy`} tone={t.accuracy !== null && t.accuracy < 50 ? 'bg-redpen-600' : 'bg-mark-500'} />
                      <p className="mt-1 text-xs text-ink-600">{t.students_struggling} struggling · {t.students_practised} practised · {t.answered} answers</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <Panel title="Needs attention" subtitle="Students to follow up with, most urgent first" className="lg:col-span-3"
                   action={<Link to={`/admin/students/roster${query}${query ? '&' : '?'}risk=attention`} className="text-sm font-medium text-blue-700 hover:underline">See everyone</Link>}>
              {data.needs_attention.length === 0 ? <Empty>Everyone is on track.</Empty> : (
                <div className="-mx-5 -my-5 overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-b border-ink-100 bg-ink-50/60"><tr>
                      <th className={th}>Student</th><th className={th}>Why</th><th className={th}>Last active</th><th className={th}><span className="sr-only">Open</span></th>
                    </tr></thead>
                    <tbody className="divide-y divide-ink-100">
                      {data.needs_attention.map(s => (
                        <tr key={s.user_id} className="hover:bg-blue-50/40">
                          <td className={td}>
                            <Link to={`/admin/students/report/${encodeURIComponent(s.roll_number)}`} className="font-medium text-ink-950 hover:text-blue-700 hover:underline">{s.name || s.roll_number}</Link>
                            <span className="block text-xs text-ink-600 tabular">{s.roll_number}{s.branch ? ` · ${s.branch}` : ''}</span>
                          </td>
                          <td className={td}><RiskBadge level={s.risk.level} /><span className="mt-1 block text-xs text-ink-600">{s.risk.reasons.join(' · ')}</span></td>
                          <td className={`${td} whitespace-nowrap`}>{fmtWhen(s.last_active_at)}</td>
                          <td className={`${td} text-right`}>
                            <Link aria-label={`Open report for ${s.roll_number}`} to={`/admin/students/report/${encodeURIComponent(s.roll_number)}`} className="text-blue-700"><ArrowRight className="h-4 w-4" /></Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
            <div className="space-y-6 lg:col-span-2">
              <Panel title="Top-100 by difficulty" subtitle="Solved out of attempted, whole class">
                {data.top100_by_difficulty.length === 0 ? <Empty>No Top-100 attempts yet.</Empty> : (
                  <ul className="space-y-3">
                    {['Easy', 'Medium', 'Hard'].map(name => data.top100_by_difficulty.find(d => d.name === name)).filter(Boolean).map(d => (
                      <li key={d!.name}>
                        <div className="flex justify-between text-sm"><span className="font-medium">{d!.name}</span>
                          <span className="tabular text-ink-700">{d!.solves} / {d!.attempts} ({fmtPct(d!.attempts ? (100 * d!.solves) / d!.attempts : null)})</span></div>
                        <Meter value={d!.solves} max={d!.attempts} label={`${d!.name} solve rate`} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Panel title="Leading the class" subtitle="Most Top-100 problems solved">
                <ol className="space-y-2.5">
                  {data.top_students.map((s, i) => (
                    <li key={s.user_id} className="flex items-center gap-3 text-sm">
                      <span className="w-5 text-right font-mono text-xs text-ink-500">{i + 1}</span>
                      <Link to={`/admin/students/report/${encodeURIComponent(s.roll_number)}`} className="flex-1 truncate font-medium text-ink-950 hover:text-blue-700 hover:underline">
                        {s.name || s.roll_number}
                      </Link>
                      <span className="tabular text-ink-700">{s.top100_solved} solved</span>
                    </li>
                  ))}
                </ol>
              </Panel>
            </div>
          </div>
        </>
      )}
    </TeacherShell>
  );
}
