import { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Code2,
  MessageSquare,
  Target,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatIstDateTime, formatTopicTitle, safeNumber } from '@/components/dashboard/dashboardHelpers';
import { TYPE_LABEL, type SessionSummary } from '@/types/interview';
import type { DashboardAnalytics } from '@/types/studentDashboard';

type ActivityTab = 'coding' | 'mcq' | 'topics' | 'interviews';

interface ActivityLogSectionProps {
  analyticsData: DashboardAnalytics;
  interviewSessions: SessionSummary[];
}

export function ActivityLogSection({ analyticsData, interviewSessions }: ActivityLogSectionProps) {
  const [activityTab, setActivityTab] = useState<ActivityTab>('coding');
  const [expandedMcqId, setExpandedMcqId] = useState<number | null>(null);

  const submissions = analyticsData.recent_submissions ?? [];
  const mcqs = analyticsData.recent_mcq_attempts ?? [];
  const topics = analyticsData.recent_topics_visited ?? [];
  const interviews = Array.isArray(interviewSessions) ? interviewSessions : [];

  const tabButtonClass = (active: boolean) =>
    `px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
      active ? 'bg-white text-blue-800 shadow-2xs' : 'hover:text-ink-950'
    }`;

  return (
    <section
      aria-labelledby="activity-log-heading"
      className="bg-white rounded-xl border border-ink-200 shadow-2xs overflow-hidden"
    >
      <div className="p-5 sm:p-6 border-b border-ink-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg border border-ink-200 bg-paper-deep text-ink-700 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 id="activity-log-heading" className="font-heading text-base font-semibold text-ink-950 leading-snug">
              Practice activity &amp; evidence log
            </h2>
            <p className="text-xs text-ink-600 mt-0.5">
              Recorded code submissions, quiz attempts, topic study sessions, and mock interviews
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center p-1 bg-paper-deep rounded-lg border border-ink-200 text-xs font-semibold text-ink-600">
          <button
            type="button"
            onClick={() => setActivityTab('coding')}
            className={tabButtonClass(activityTab === 'coding')}
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Coding ({submissions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityTab('mcq')}
            className={tabButtonClass(activityTab === 'mcq')}
          >
            <Target className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Quizzes ({mcqs.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityTab('topics')}
            className={tabButtonClass(activityTab === 'topics')}
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Topics ({topics.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityTab('interviews')}
            className={tabButtonClass(activityTab === 'interviews')}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Interviews ({interviews.length})</span>
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {activityTab === 'coding' && (
          <div>
            {submissions.length ? (
              <div className="divide-y divide-ink-200">
                {submissions.map((sub, idx) => {
                  const verdict = sub.verdict?.toLowerCase();
                  const completed = verdict === 'accepted' || verdict === 'examples_passed';
                  const practiceProblem = sub.topic_slug === 'top-100-codes';
                  const problemUrl = practiceProblem
                    ? `/top-100-codes?problem=${encodeURIComponent(sub.problem_id)}`
                    : sub.topic_slug
                      ? `/topics/${encodeURIComponent(sub.topic_slug)}`
                      : '/top-100-codes';
                  const label =
                    sub.completion_type === 'legacy_completion'
                      ? 'Previously recorded'
                      : verdict === 'examples_passed'
                        ? 'Completed'
                        : verdict === 'examples_failed'
                          ? 'Attempted'
                          : sub.verdict || 'Recorded';
                  const timestamp = formatIstDateTime(sub.executed_at || sub.ts);

                  return (
                    <article key={sub.id ?? idx} className="py-3.5 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                              completed
                                ? 'bg-tick-50 text-tick-700 border border-tick-200'
                                : 'bg-redpen-50 text-redpen-700 border border-redpen-200'
                            }`}
                          >
                            {completed ? (
                              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-4 h-4" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-ink-950 truncate">
                                {sub.problem_title || `Problem #${sub.problem_id}`}
                              </span>
                              {sub.language && (
                                <span className="rounded border border-ink-200 bg-paper-deep px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-ink-700">
                                  {sub.language}
                                </span>
                              )}
                              {sub.topic_slug && (
                                <span className="rounded border border-blue-200 bg-blue-50/70 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-blue-800">
                                  {practiceProblem ? 'Coding practice' : formatTopicTitle(sub.topic_slug)}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-ink-600 flex flex-wrap items-center gap-2 mt-0.5 tabular">
                              <span>
                                {practiceProblem || sub.completion_type === 'practice_examples' ? 'Examples' : 'Tests'} passed{' '}
                                {safeNumber(sub.passed)} / {safeNumber(sub.total)}
                              </span>
                              {Boolean(sub.runtime_ms) && <span>· {sub.runtime_ms}ms runtime</span>}
                              {timestamp && <span>· {timestamp}</span>}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${
                              completed
                                ? 'bg-tick-50 text-tick-800 border-tick-200'
                                : 'bg-redpen-50 text-redpen-800 border-redpen-200'
                            }`}
                          >
                            {label}
                          </span>
                          <Link to={problemUrl} className="ink-link text-xs font-semibold inline-flex items-center gap-0.5">
                            <span>Open question</span>
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>

                      {sub.code && (
                        <details className="mt-2.5 ml-11">
                          <summary className="cursor-pointer text-xs font-semibold text-blue-700 hover:text-blue-800">
                            {completed ? 'View saved solution' : 'View submitted code'}
                            {sub.language && ` (${sub.language})`}
                          </summary>
                          <pre className="code-editor mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg p-3.5 text-xs">
                            {sub.code}
                          </pre>
                        </details>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8 text-ink-600 space-y-2">
                <Code2 className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                <p className="text-sm font-semibold text-ink-900">No coding submissions recorded yet.</p>
                <p className="text-xs text-ink-600">
                  Run code in Coding practice or topic sandboxes to build your submission record.
                </p>
                <Link to="/top-100-codes" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                  <span>Start coding</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        )}

        {activityTab === 'mcq' && (
          <div>
            {mcqs.length ? (
              <div className="space-y-3">
                {mcqs.map((mcq, idx) => {
                  const isExpanded = expandedMcqId === idx;
                  const timestamp = formatIstDateTime(mcq.ts);
                  return (
                    <div key={idx} className="rounded-lg border border-ink-200 p-4 bg-white">
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 capitalize">
                              {mcq.topic_slug?.replace(/-/g, ' ') || 'Quiz'}
                            </span>
                            <span
                              className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                                mcq.is_correct
                                  ? 'bg-tick-50 text-tick-800 border-tick-200'
                                  : 'bg-redpen-50 text-redpen-800 border-redpen-200'
                              }`}
                            >
                              {mcq.is_correct ? 'Correct Answer' : 'Incorrect'}
                            </span>
                            {timestamp && <span className="text-xs text-ink-500 tabular">{timestamp}</span>}
                          </div>

                          <p className="text-sm font-semibold text-ink-950 leading-snug">
                            {mcq.question_text || (mcq.question_id ? `Question ${mcq.question_id}` : 'Quiz question')}
                          </p>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs">
                            <div
                              className={`p-2.5 rounded-md border flex items-center gap-2 ${
                                mcq.is_correct
                                  ? 'bg-tick-50 border-tick-200 text-tick-800'
                                  : 'bg-redpen-50 border-redpen-200 text-redpen-800'
                              }`}
                            >
                              <span className="font-semibold">Your Choice:</span>
                              <span className="truncate">{mcq.selected_answer || 'None'}</span>
                            </div>

                            {!mcq.is_correct && mcq.correct_answer && (
                              <div className="p-2.5 rounded-md border bg-tick-50 border-tick-200 text-tick-800 flex items-center gap-2">
                                <span className="font-semibold">Correct Solution:</span>
                                <span className="truncate">{mcq.correct_answer}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {mcq.explanation && (
                          <button
                            type="button"
                            onClick={() => setExpandedMcqId(isExpanded ? null : idx)}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? 'Hide explanation' : 'View explanation'}
                            className="text-ink-500 hover:text-blue-700 p-1.5 rounded-md hover:bg-blue-50 transition-colors shrink-0"
                            title={isExpanded ? 'Hide Analysis' : 'View Explanation'}
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>

                      {isExpanded && mcq.explanation && (
                        <div className="mt-3 pt-3 border-t border-ink-200 text-xs text-ink-700 bg-paper-deep p-3 rounded-md leading-relaxed">
                          <strong className="text-ink-950 font-semibold block mb-1">Concept explanation:</strong>
                          {mcq.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8 text-ink-600 space-y-2">
                <Target className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                <p className="text-sm font-semibold text-ink-900">No quiz attempts recorded yet.</p>
                <p className="text-xs text-ink-600">
                  Take topic quizzes to view your selected answers and explanations here.
                </p>
                <Link to="/topics" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                  <span>Explore quizzes</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        )}

        {activityTab === 'topics' && (
          <div>
            {topics.length ? (
              <div className="divide-y divide-ink-200">
                {topics.map((top, idx) => {
                  const timestamp = formatIstDateTime(top.started_at);
                  const secs = safeNumber(top.duration_seconds, 0);
                  return (
                    <div key={idx} className="py-3.5 flex items-center justify-between gap-4 first:pt-0 last:pb-0">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-md border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                          <BookOpen className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-ink-950 capitalize truncate">
                              {top.topic_name || top.topic_slug.replace(/-/g, ' ')}
                            </span>
                            <span className="rounded border border-ink-200 bg-paper-deep px-1.5 py-0.5 text-[10px] font-semibold capitalize text-ink-700">
                              {top.tab || 'Overview'}
                            </span>
                          </div>
                          <div className="text-xs text-ink-600 flex flex-wrap items-center gap-2 mt-0.5 tabular">
                            <span>
                              Tab: <strong className="text-ink-800 capitalize">{top.tab || 'Overview'}</strong>
                            </span>
                            {secs > 0 ? (
                              <span>
                                · {Math.floor(secs / 60)}m {secs % 60}s study time
                              </span>
                            ) : null}
                            {timestamp && <span>· {timestamp}</span>}
                          </div>
                        </div>
                      </div>

                      <Link
                        to={`/topics/${encodeURIComponent(top.topic_slug)}`}
                        className="ink-link text-xs font-semibold flex items-center gap-0.5 shrink-0"
                      >
                        <span>Resume</span>
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8 text-ink-600 space-y-2">
                <BookOpen className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                <p className="text-sm font-semibold text-ink-900">No topic sessions recorded yet.</p>
                <p className="text-xs text-ink-600">Topics you study appear here with session durations.</p>
                <Link to="/topics" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                  <span>Browse curriculum</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        )}

        {activityTab === 'interviews' && (
          <div>
            {interviews.length ? (
              <div className="divide-y divide-ink-200">
                {interviews.map(session => {
                  const timestamp = formatIstDateTime(session.started_at);
                  const hasScore = typeof session.overall_score === 'number';
                  return (
                    <article
                      key={session.session_id}
                      className="py-3.5 flex flex-wrap items-center justify-between gap-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-md border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                          <MessageSquare className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-ink-950 truncate">
                              {session.round_title || session.role || 'Mock interview'}
                              {session.company ? ` · ${session.company}` : ''}
                            </span>
                            <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                              {TYPE_LABEL[session.type] ?? session.type}
                            </span>
                            <span className="rounded border border-ink-200 bg-paper-deep px-1.5 py-0.5 text-[10px] font-semibold capitalize text-ink-700">
                              {session.difficulty}
                            </span>
                          </div>
                          <div className="text-xs text-ink-600 flex flex-wrap items-center gap-2 mt-0.5 tabular">
                            <span className="capitalize">
                              Status: <strong className="text-ink-800">{session.status}</strong>
                            </span>
                            {timestamp && <span>· {timestamp}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        {hasScore && (
                          <span className="rounded-md border border-tick-200 bg-tick-50 px-2 py-0.5 text-xs font-semibold text-tick-800 tabular">
                            {session.overall_score}/100
                          </span>
                        )}
                        <Link
                          to={`/interview?session=${encodeURIComponent(session.session_id)}`}
                          className="ink-link text-xs font-semibold inline-flex items-center gap-0.5"
                        >
                          <span>{session.status === 'reported' ? 'Open report' : 'Resume'}</span>
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8 text-ink-600 space-y-2">
                <MessageSquare className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                <p className="text-sm font-semibold text-ink-900">No mock interviews recorded yet.</p>
                <p className="text-xs text-ink-600">
                  Complete a Technical, HR, Resume, or Company mock interview to see transcripts and scores here.
                </p>
                <Link to="/interview" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                  <span>Start mock interview</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
