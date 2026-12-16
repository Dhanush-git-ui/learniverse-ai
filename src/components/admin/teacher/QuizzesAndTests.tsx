/** Quiz accuracy for every topic, and results for every test the class has taken. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { teacherApi } from '@/utils/teacherApi';
import type { TestSummary } from '@/types/teacher';
import { TeacherShell, useCohortFilters } from './TeacherShell';
import { Empty, ErrorNote, Loading, Meter, Panel, fmtDate, fmtPct, scoreTone, td, th } from './ui';

function Distribution({ test }: { test: TestSummary }) {
  const max = Math.max(1, ...test.distribution.map(b => b.students));
  return (
    <div className="flex h-12 items-end gap-[2px]" aria-label={`Score spread for ${test.title}`}>
      {test.distribution.map(b => (
        <div key={b.range} className="flex h-full flex-1 flex-col justify-end" title={`${b.range}%: ${b.students} students`}>
          <div className="rounded-t-[3px] bg-blue-600" style={{ height: `${(b.students / max) * 100}%`, minHeight: b.students ? 3 : 0 }} />
        </div>
      ))}
    </div>
  );
}

export default function QuizzesAndTests() {
  const [filters] = useCohortFilters();
  const [track, setTrack] = useState<'all' | 'dsa' | 'placement'>('all');
  const { data, error, isLoading } = useQuery({ queryKey: ['teacher', 'quizzes', filters], queryFn: () => teacherApi.quizzes(filters) });
  const topics = (data?.topics ?? []).filter(t => track === 'all' || t.track === track);

  return (
    <TeacherShell title="Quizzes & tests" intro="Topic quiz accuracy for the class, and how each scheduled test went.">
      {error ? <ErrorNote error={error} /> : isLoading || !data ? <Loading /> : (
        <>
          <Panel title="Topic quizzes" subtitle="Practice questions answered inside each topic guide"
                 action={(
                   <div className="inline-flex rounded-md border border-ink-200 bg-white p-0.5" role="group" aria-label="Track">
                     {([['all', 'All 18'], ['dsa', 'DSA'], ['placement', 'Aptitude & CS']] as const).map(([value, label]) => (
                       <button key={value} type="button" aria-pressed={track === value} onClick={() => setTrack(value)}
                               className="rounded px-3 py-1.5 text-sm font-medium text-ink-700 aria-pressed:bg-blue-700 aria-pressed:text-white">{label}</button>
                     ))}
                   </div>
                 )}>
            <div className="-mx-4 -my-4 overflow-x-auto">
              <table className="w-full min-w-[820px]">
                <thead className="border-b border-ink-200 bg-ink-50"><tr>
                  <th className={th}>Topic</th><th className={th}>Started</th><th className={th}>Practised</th><th className={th}>Accuracy</th>
                  <th className={th}>Struggling</th><th className={th}>Answers</th><th className={th}>Sec / question</th><th className={th}>Hints</th>
                </tr></thead>
                <tbody className="divide-y divide-ink-100">
                  {topics.map(t => (
                    <tr key={t.slug}>
                      <td className={td}><span className="font-medium text-ink-950">{t.title}</span>
                        <span className="block text-xs text-ink-500">{t.track === 'dsa' ? 'DSA' : 'Aptitude & CS'} · {t.study_minutes} min read</span></td>
                      <td className={`${td} tabular`}>{t.students_started}</td>
                      <td className={`${td} tabular`}>{t.students_practised}</td>
                      <td className={`${td} w-44`}>
                        <span className={`tabular font-semibold ${scoreTone(t.accuracy)}`}>{fmtPct(t.accuracy)}</span>
                        <Meter value={t.accuracy} label={`${t.title} accuracy`} tone={t.accuracy !== null && t.accuracy < 50 ? 'bg-redpen-600' : 'bg-blue-700'} />
                      </td>
                      <td className={`${td} tabular ${t.students_struggling ? 'font-semibold text-redpen-700' : ''}`}>{t.students_struggling}</td>
                      <td className={`${td} tabular`}>{t.answered.toLocaleString('en-IN')}</td>
                      <td className={`${td} tabular`}>{t.avg_seconds_per_question ?? '–'}</td>
                      <td className={`${td} tabular`}>{fmtPct(t.hint_rate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Tests" subtitle={`Scheduled and weekly tests. Pass mark ${data.pass_mark}%.`}>
            {data.tests.length === 0 ? <Empty>No test results for this group yet.</Empty> : (
              <div className="-mx-4 -my-4 overflow-x-auto">
                <table className="w-full min-w-[920px]">
                  <thead className="border-b border-ink-200 bg-ink-50"><tr>
                    <th className={th}>Test</th><th className={th}>Taken</th><th className={th}>Average</th><th className={th}>Median</th>
                    <th className={th}>Pass rate</th><th className={th}>Score spread</th><th className={th}>Proctor flags</th><th className={th}><span className="sr-only">Monitor</span></th>
                  </tr></thead>
                  <tbody className="divide-y divide-ink-100">
                    {data.tests.map(t => (
                      <tr key={t.test_id}>
                        <td className={td}><span className="font-medium text-ink-950">{t.title}</span>
                          <span className="block text-xs text-ink-500">Last submission {fmtDate(t.last_at)}</span></td>
                        <td className={`${td} tabular`}>{t.taken}</td>
                        <td className={`${td} tabular font-semibold ${scoreTone(t.avg_pct, 60, data.pass_mark)}`}>{fmtPct(t.avg_pct, 1)}</td>
                        <td className={`${td} tabular`}>{fmtPct(t.median_pct, 1)}</td>
                        <td className={`${td} tabular ${scoreTone(t.pass_rate, 75, 50)}`}>{fmtPct(t.pass_rate)}</td>
                        <td className={`${td} w-40`}><Distribution test={t} />
                          <span className="mt-0.5 flex justify-between text-[10px] text-ink-500"><span>0%</span><span>100%</span></span></td>
                        <td className={`${td} tabular`}>{t.violations}{t.disqualified ? <span className="block text-xs text-redpen-700">{t.disqualified} disqualified</span> : null}</td>
                        <td className={`${td} text-right`}>
                          <Link to={`/assessment?admin=true&monitorTestId=${encodeURIComponent(t.test_id)}`}
                                className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline">
                            <Activity className="h-3.5 w-3.5" />Results
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </TeacherShell>
  );
}
