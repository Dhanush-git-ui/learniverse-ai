/** One student's full report: topics, Top-100, quizzes, tests, interviews, tutor use and code similarity. */
import { Fragment, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronRight, Printer, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { teacherApi } from '@/utils/teacherApi';
import type { ReportTopic, StudentReport as Report } from '@/types/teacher';
import { TeacherShell, useCohortFilters } from './TeacherShell';
import {
  Empty, ErrorNote, Loading, Meter, Panel, RiskBadge, StatTile, TopicStatusBadge, fmtDate, fmtPct, fmtWhen, scoreTone, td, th,
} from './ui';

const MODE_LABEL: Record<string, string> = { socratic: 'Socratic', teacher: 'Teacher', peer: 'Peer debate' };
const TYPE_LABEL: Record<string, string> = { technical: 'Technical', hr: 'HR', resume: 'Resume', company: 'Company' };

function TopicGrid({ topics, track }: { topics: ReportTopic[]; track: 'dsa' | 'placement' }) {
  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold text-ink-700">{track === 'dsa' ? 'Data structures & algorithms' : 'Aptitude & CS fundamentals'}</h3>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {topics.filter(t => t.track === track).map(t => (
          <li key={t.slug} className={`rounded-lg border px-4 py-3 ${t.status === 'not_started' ? 'border-dashed border-ink-200' : 'border-ink-200'}`}>
            <div className="flex items-start justify-between gap-2">
              <span className="text-sm font-medium text-ink-950">{t.title}</span>
              <TopicStatusBadge status={t.status} />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-xs text-ink-600">
              <span>{t.answered ? `${t.correct}/${t.answered} correct` : 'No quiz answers'}{t.study_minutes ? ` · ${t.study_minutes} min read` : ''}</span>
              <span className={`text-sm font-semibold tabular ${scoreTone(t.accuracy)}`}>{fmtPct(t.accuracy)}</span>
            </div>
            <div className="mt-1.5"><Meter value={t.accuracy} label={`${t.title} accuracy`}
                   tone={t.status === 'weak' ? 'bg-redpen-600' : t.status === 'strong' ? 'bg-tick-600' : 'bg-blue-700'} /></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CodingPanel({ roll }: { roll: string }) {
  const { data, error, isLoading } = useQuery({ queryKey: ['teacher', 'coding', roll], queryFn: () => teacherApi.coding(roll) });
  const flagged = (data ?? []).filter(c => c.plagiarism_flag).length;
  return (
    <Panel title="Recent code" subtitle={flagged ? `${flagged} submission${flagged > 1 ? 's' : ''} look very similar to another student's` : 'Last 30 runs and submissions, with similarity to other students'}>
      {error ? <ErrorNote error={error} /> : isLoading ? <Loading label="Loading code history…" /> : !data?.length ? <Empty>No code submitted yet.</Empty> : (
        <div className="-mx-4 -my-4 max-h-[420px] overflow-auto">
          <table className="w-full min-w-[640px]">
            <thead className="sticky top-0 border-b border-ink-200 bg-ink-50"><tr>
              <th className={th}>Problem</th><th className={th}>Language</th><th className={th}>Result</th><th className={th}>Similarity</th><th className={th}>When</th>
            </tr></thead>
            <tbody className="divide-y divide-ink-100">
              {data.map((c, i) => (
                <tr key={`${c.problem_id}-${i}`}>
                  <td className={td}>{c.problem_title || c.problem_id}</td>
                  <td className={td}>{c.language}</td>
                  <td className={`${td} tabular`}>{c.total ? `${c.passed}/${c.total}` : c.verdict}</td>
                  <td className={td}>
                    {c.plagiarism_flag ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-redpen-700" title={c.plagiarism_warning}>
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />{c.plagiarism_score}% match
                      </span>
                    ) : <span className="tabular text-ink-600">{c.plagiarism_score ? `${c.plagiarism_score}%` : '–'}</span>}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{fmtDate(c.ts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function ReportBody({ report }: { report: Report }) {
  const s = report.student;
  const [openTest, setOpenTest] = useState<string | null>(null);
  const modes = Object.entries(report.tutor.by_mode);
  return (
    <>
      <section className="rounded-xl border border-ink-200 bg-white px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-3xl font-semibold tracking-[-0.02em] text-ink-950">{s.name || s.roll_number}</h2>
              <RiskBadge level={s.risk.level} />
            </div>
            <p className="mt-1 text-sm text-ink-600 tabular">
              {[s.roll_number, s.branch, s.year, s.section && `Section ${s.section}`, s.email].filter(Boolean).join(' · ')}
            </p>
            <p className="mt-1 text-sm text-ink-600">Last active {fmtWhen(s.last_active_at).toLowerCase()} · joined {fmtDate(s.joined_at ?? null)}</p>
          </div>
          <Button variant="outline" onClick={() => window.print()} className="print:hidden"><Printer className="mr-1.5 h-4 w-4" />Print report</Button>
        </div>
        {s.risk.reasons.length > 0 && (
          <ul className="mt-4 flex flex-wrap gap-2">
            {s.risk.reasons.map(r => <li key={r} className="rounded-md bg-redpen-50 px-2.5 py-1 text-xs font-medium text-redpen-800">{r}</li>)}
          </ul>
        )}
      </section>

      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Top-100" value={s.top100_solved} detail={`solved of ${report.top100.total} · ${s.top100_attempted} tried`} />
        <StatTile label="Topics" value={s.topics_covered} detail={`covered of ${s.topics_total}`} />
        <StatTile label="Quiz accuracy" value={fmtPct(s.quiz_accuracy)} tone={scoreTone(s.quiz_accuracy)} detail={`${s.quiz_answered} answers`} />
        <StatTile label="Tests" value={fmtPct(s.avg_test_pct)} tone={scoreTone(s.avg_test_pct, 60, report.pass_mark)} detail={`average of ${s.tests_taken}`} />
        <StatTile label="Interviews" value={s.interviews_taken} detail={s.avg_interview_score !== null ? `average score ${s.avg_interview_score}` : 'none scored yet'} />
        <StatTile label="Tutor" value={s.tutor_messages} detail={`questions · ${s.study_minutes} min reading`} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Panel title="Weakest areas" subtitle="Below 60% in quizzes or tests">
          {report.weakest_topics.length === 0 ? <Empty>No weak spots yet, or not enough answers to tell.</Empty> : (
            <ul className="space-y-3.5">
              {report.weakest_topics.map(w => (
                <li key={`${w.source}-${w.topic}`}>
                  <div className="flex justify-between text-sm"><span className="font-medium text-ink-950">{w.topic}</span>
                    <span className={`font-semibold tabular ${scoreTone(w.accuracy)}`}>{fmtPct(w.accuracy)}</span></div>
                  <Meter value={w.accuracy} label={`${w.topic} accuracy`} tone="bg-redpen-600" />
                  <p className="mt-0.5 text-xs text-ink-500">{w.source} · {w.answered} questions</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Top-100 progress" subtitle={`${report.top100.solved} of ${report.top100.total} solved`} className="lg:col-span-2">
          <div className="grid items-start gap-4 md:grid-cols-2">
            <ul className="space-y-3">
              {report.top100.by_difficulty.map(g => (
                <li key={g.name}>
                  <div className="flex justify-between text-sm"><span className="font-medium">{g.name}</span>
                    <span className="tabular text-ink-700">{g.solved} / {g.total}</span></div>
                  <Meter value={g.solved} max={g.total} label={`${g.name} solved`} />
                </li>
              ))}
            </ul>
            <ul className="space-y-2">
              {report.top100.by_category.map(g => (
                <li key={g.name} className="flex items-center gap-3 text-sm">
                  <span className="w-36 truncate text-ink-800">{g.name}</span>
                  <span className="flex-1"><Meter value={g.solved} max={g.total} label={`${g.name} solved`} /></span>
                  <span className="w-12 text-right tabular text-ink-700">{g.solved}/{g.total}</span>
                </li>
              ))}
            </ul>
          </div>
          {report.top100.unsolved_problems.length > 0 && (
            <div className="mt-5 border-t border-ink-100 pt-4">
              <h3 className="text-sm font-semibold text-ink-800">Stuck on</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {report.top100.unsolved_problems.slice(0, 12).map(p => (
                  <li key={p.problem_id} className="rounded-md border border-mark-200 bg-mark-50 px-2.5 py-1 text-xs text-ink-800">
                    #{p.problem_id} {p.title} <span className="text-ink-500">· {p.attempts} runs</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Topic coverage" subtitle={`${s.topics_covered} of ${s.topics_total} topics opened or practised`}>
        <div className="space-y-4">
          <TopicGrid topics={report.topics} track="dsa" />
          <TopicGrid topics={report.topics} track="placement" />
        </div>
      </Panel>

      <Panel title="Tests" subtitle={`Pass mark ${report.pass_mark}%. Click a test for its sections.`}>
        {report.tests.length === 0 ? <Empty>No tests taken yet.</Empty> : (
          <div className="-mx-4 -my-4 overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-ink-200 bg-ink-50"><tr>
                <th className={th}>Test</th><th className={th}>Score</th><th className={th}>Correct</th><th className={th}>Time</th>
                <th className={th}>Tab switches</th><th className={th}>Fullscreen exits</th><th className={th}>Submitted</th>
              </tr></thead>
              <tbody className="divide-y divide-ink-100">
                {report.tests.map(t => (
                  <Fragment key={t.session_id}>
                    <tr className="cursor-pointer hover:bg-blue-50/40" onClick={() => setOpenTest(openTest === t.session_id ? null : t.session_id)}>
                      <td className={td}>
                        <span className="inline-flex items-center gap-1 font-medium text-ink-950">
                          {t.sections.length > 0 && (openTest === t.session_id ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />)}
                          {t.title}
                        </span>
                        <span className="block text-xs text-ink-500">{t.status === 'started' ? 'In progress' : t.status.replace('_', ' ')}</span>
                      </td>
                      <td className={`${td} tabular font-semibold ${t.passed === null ? 'text-ink-500' : t.passed ? 'text-tick-700' : 'text-redpen-700'}`}>
                        {t.status === 'started' ? '–' : fmtPct(t.percentage, 1)}{t.passed !== null && <span className="block text-xs font-normal">{t.passed ? 'Passed' : 'Below pass mark'}</span>}
                      </td>
                      <td className={`${td} tabular`}>{t.correct} / {t.total_questions}<span className="block text-xs text-ink-500">{t.wrong} wrong · {t.unanswered} blank</span></td>
                      <td className={`${td} tabular`}>{t.time_taken_s ? `${Math.round(t.time_taken_s / 60)} min` : '–'}</td>
                      <td className={`${td} tabular ${t.tab_switches > 2 ? 'font-semibold text-redpen-700' : ''}`}>{t.tab_switches}</td>
                      <td className={`${td} tabular ${t.fullscreen_exits > 2 ? 'font-semibold text-redpen-700' : ''}`}>{t.fullscreen_exits}</td>
                      <td className={`${td} whitespace-nowrap`}>{fmtDate(t.ended_at ?? t.started_at)}</td>
                    </tr>
                    {openTest === t.session_id && t.sections.length > 0 && (
                      <tr className="bg-ink-50/60">
                        <td colSpan={7} className="px-6 py-3">
                          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            {t.sections.map(sec => (
                              <li key={sec.name} className="rounded-md border border-ink-200 bg-white px-3 py-2">
                                <div className="flex justify-between text-sm"><span className="font-medium">{sec.name}</span>
                                  <span className={`tabular font-semibold ${scoreTone(sec.percentage, 60, 40)}`}>{fmtPct(sec.percentage)}</span></div>
                                <p className="text-xs text-ink-600">{sec.correct}/{sec.questions} correct · {sec.attempted} attempted</p>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {report.test_topics.length > 0 && (
          <div className="mt-8 border-t border-ink-100 pt-4">
            <h3 className="text-sm font-semibold text-ink-800">Test accuracy by topic</h3>
            <ul className="mt-3 grid gap-x-8 gap-y-2 md:grid-cols-2">
              {report.test_topics.map(t => (
                <li key={t.topic} className="flex items-center gap-3 text-sm">
                  <span className="w-40 truncate">{t.topic}</span>
                  <span className="flex-1"><Meter value={t.accuracy} label={`${t.topic} test accuracy`} /></span>
                  <span className={`w-20 text-right tabular ${scoreTone(t.accuracy)}`}>{t.correct}/{t.questions}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="AI interviews" subtitle="Mock interviews and scheduled rounds">
          {report.interviews.length === 0 ? <Empty>No interviews yet.</Empty> : (
            <ul className="divide-y divide-ink-100">
              {report.interviews.map(iv => (
                <li key={iv.session_id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink-950">{iv.round_title || `${TYPE_LABEL[iv.type] ?? iv.type} interview`}{iv.company ? ` · ${iv.company}` : ''}</p>
                    <p className="text-xs text-ink-600">{fmtDate(iv.started_at)} · {iv.difficulty}{iv.verdict ? ` · ${iv.verdict}` : ''}
                      {iv.focus_losses > 2 && <span className="text-redpen-700"> · left the page {iv.focus_losses} times</span>}</p>
                  </div>
                  <span className={`text-lg font-semibold tabular ${scoreTone(iv.overall_score, 70, 50)}`}>{iv.overall_score ?? (iv.status === 'active' ? 'Live' : '–')}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="AI tutor" subtitle={`${report.tutor.messages} questions asked`}>
          {report.tutor.messages === 0 ? <Empty>Has not used the tutor yet.</Empty> : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {modes.map(([mode, n]) => (
                  <span key={mode} className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">{MODE_LABEL[mode] ?? mode}: {n}</span>
                ))}
              </div>
              <ul className="space-y-1.5">
                {report.tutor.by_topic.slice(0, 6).map(t => (
                  <li key={t.topic} className="flex items-center gap-3 text-sm">
                    <span className="w-40 truncate">{t.topic}</span>
                    <span className="flex-1"><Meter value={t.messages} max={report.tutor.by_topic[0]?.messages || 1} label={`${t.topic} tutor questions`} /></span>
                    <span className="w-8 text-right tabular text-ink-700">{t.messages}</span>
                  </li>
                ))}
              </ul>
              {report.tutor.recent_questions.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-600">Recent questions</h3>
                  <ul className="mt-2 space-y-2">
                    {report.tutor.recent_questions.slice(0, 6).map((q, i) => (
                      <li key={i} className="rounded-md bg-ink-50 px-3 py-2 text-sm text-ink-800">
                        “{q.content}”<span className="mt-0.5 block text-xs text-ink-500">{q.topic} · {MODE_LABEL[q.mode] ?? q.mode} · {fmtDate(q.ts)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <CodingPanel roll={s.roll_number} />
        <Panel title="Recent quiz answers" subtitle="Last 40 topic practice questions">
          {report.quizzes.length === 0 ? <Empty>No quiz answers yet.</Empty> : (
            <div className="-mx-4 -my-4 max-h-[420px] overflow-auto">
              <table className="w-full">
                <thead className="sticky top-0 border-b border-ink-200 bg-ink-50"><tr>
                  <th className={th}>Topic</th><th className={th}>Result</th><th className={th}>Time</th><th className={th}>When</th>
                </tr></thead>
                <tbody className="divide-y divide-ink-100">
                  {report.quizzes.map((q, i) => (
                    <tr key={`${q.question_id}-${i}`}>
                      <td className={td}>{q.topic}</td>
                      <td className={`${td} font-medium ${q.is_correct ? 'text-tick-700' : 'text-redpen-700'}`}>
                        {q.is_correct ? 'Correct' : 'Wrong'}{q.hint_used && <span className="font-normal text-ink-500"> · hint</span>}
                      </td>
                      <td className={`${td} tabular`}>{q.time_taken_s}s</td>
                      <td className={`${td} whitespace-nowrap`}>{fmtDate(q.ts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

export default function StudentReport() {
  const { roll = '' } = useParams();
  const [, , query] = useCohortFilters();
  const { data, error, isLoading } = useQuery({ queryKey: ['teacher', 'report', roll], queryFn: () => teacherApi.report(roll), enabled: Boolean(roll) });
  return (
    <TeacherShell title="Student report" eyebrow={`Teacher view · ${roll.toUpperCase()}`} showFilters={false}
                  intro={<Link to={`/admin/students/roster${query}`} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline print:hidden">
                    <ArrowLeft className="h-4 w-4" />All students</Link>}>
      {error ? <ErrorNote error={error} /> : isLoading || !data ? <Loading label="Loading report…" /> : <ReportBody report={data} />}
    </TeacherShell>
  );
}
