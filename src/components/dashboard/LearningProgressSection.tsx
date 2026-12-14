import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Code2,
  GitBranch,
  MessageSquare,
  Target,
  Trophy,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Progress } from '@/components/ui/progress';
import { InterviewSnapshotCard } from '@/components/dashboard/InterviewSnapshotCard';
import {
  TOTAL_DSA_TOPICS,
  buildFocusAreas,
  buildSyllabusOverview,
  formatIstDate,
  formatStudyDuration,
  formatTopicTitle,
  pickRecommendedProblem,
  safeNumber,
  safePercent,
  summarizeCodingEfficiency,
} from '@/components/dashboard/dashboardHelpers';
import { TOP_100_DIFFICULTY_COUNTS, TOP_100_QUESTION_COUNT } from '@/data/top100Data';
import type { DashboardAnalytics } from '@/types/studentDashboard';
import type { SessionSummary } from '@/types/interview';

interface LearningProgressSectionProps {
  analyticsData: DashboardAnalytics | null;
  analyticsLoading: boolean;
  analyticsError: boolean;
  onRetryAnalytics: () => void;
  interviewSessions: SessionSummary[];
  interviewDailyLimit: number;
  interviewLoading: boolean;
}

export function LearningProgressSection({
  analyticsData,
  analyticsLoading,
  analyticsError,
  onRetryAnalytics,
  interviewSessions,
  interviewDailyLimit,
  interviewLoading,
}: LearningProgressSectionProps) {
  const mcqByTopic = analyticsData?.mcq_by_topic ?? [];
  const strongTopics = mcqByTopic.filter(
    t => safeNumber(t.accuracy_pct) >= 80 && safeNumber(t.questions_attempted) >= 3,
  );
  const developingTopics = mcqByTopic.filter(
    t => safeNumber(t.accuracy_pct) >= 60 && safeNumber(t.accuracy_pct) < 80 && safeNumber(t.questions_attempted) >= 3,
  );
  const focusAreas = buildFocusAreas(analyticsData);

  const mcqAttempts = analyticsData?.mcq_attempts;
  const mcqTopicsAttempted = safeNumber(analyticsData?.mcq_topics_attempted, 0);
  const hasMcqHistory = Boolean(mcqAttempts ?? mcqTopicsAttempted);
  const mcqAccuracy = hasMcqHistory ? safeNumber(analyticsData?.mcq_accuracy_pct, 0) : 0;

  const practiceExamplesPassed = safeNumber(analyticsData?.practice_examples_passed_total, 0);
  const verifiedCodingSolved = safeNumber(analyticsData?.verified_coding_solved, 0);
  const totalSubmissions = safeNumber(
    analyticsData?.coding_submissions ?? analyticsData?.recent_submissions?.length,
    0,
  );

  const top100Solved = safeNumber(
    analyticsData?.top100_summary?.solved_total ?? analyticsData?.top100_solved,
    0,
  );
  const top100Attempted = safeNumber(analyticsData?.top100_summary?.attempted_total, 0);
  const easySolved = safeNumber(analyticsData?.top100_summary?.easy_solved, 0);
  const mediumSolved = safeNumber(analyticsData?.top100_summary?.medium_solved, 0);
  const hardSolved = safeNumber(analyticsData?.top100_summary?.hard_solved, 0);
  const top100Pct = safePercent(top100Solved, TOP_100_QUESTION_COUNT);

  const topicsViewed = safeNumber(analyticsData?.topics_viewed, 0);
  const topicsPct = safePercent(topicsViewed, TOTAL_DSA_TOPICS);
  const streakDays = safeNumber(analyticsData?.streak_days, 0);
  const studyDurationLabel = formatStudyDuration(analyticsData?.total_study_seconds);
  const lastActiveLabel = formatIstDate(analyticsData?.last_active_at);

  const recentTopics = analyticsData?.recent_topics_visited ?? [];
  const tutorVisits = recentTopics.filter(t => t.tab === 'socratic' || t.tab === 'chat').length;
  const codingTabVisits = recentTopics.filter(t => t.tab === 'coding').length;
  const chatMessagesCount = analyticsData?.chat_messages_count;
  const aiTutorSessions = analyticsData?.ai_tutor_sessions;
  const codeReviewCount = analyticsData?.code_review_count;
  const missedMcqTopics = Array.from(
    new Set(
      (analyticsData?.recent_mcq_attempts ?? [])
        .filter(m => !m.is_correct && m.topic_slug)
        .map(m => m.topic_slug),
    ),
  ).slice(0, 3);
  const masteryPct = safePercent(strongTopics.length, TOTAL_DSA_TOPICS);
  const syllabusOverview = buildSyllabusOverview(analyticsData);
  const codingEfficiency = summarizeCodingEfficiency(analyticsData);
  const recommendedProblem = pickRecommendedProblem(analyticsData);

  const tutorEngagementLabel =
    chatMessagesCount != null
      ? `${safeNumber(chatMessagesCount)} AI tutor messages`
      : aiTutorSessions != null
        ? `${safeNumber(aiTutorSessions)} AI tutor sessions`
        : tutorVisits > 0
          ? `${tutorVisits} AI tutor ${tutorVisits === 1 ? 'visit' : 'visits'}`
          : `${recentTopics.length} study ${recentTopics.length === 1 ? 'session' : 'sessions'}`;

  return (
    <>
      <section aria-labelledby="learning-progress-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="learning-progress-heading" className="font-heading text-2xl font-semibold text-ink-950">
            Learning progress
          </h2>
          {analyticsData && !analyticsError && (
            <p className="text-sm text-ink-600 tabular">
              {topicsViewed} topics explored · {streakDays} active days in the last 30 days
              {lastActiveLabel ? ` · Last active ${lastActiveLabel}` : ''}
            </p>
          )}
        </div>

        {analyticsLoading && <p role="status" className="text-sm text-ink-600">Loading learning progress…</p>}

        {analyticsError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-mark-200 bg-mark-100 px-4 py-3 text-sm text-mark-800"
          >
            <p className="font-medium">Couldn’t load your learning progress.</p>
            <button
              type="button"
              className="font-semibold underline hover:text-ink-950"
              onClick={onRetryAnalytics}
            >
              Retry progress
            </button>
          </div>
        )}

        {analyticsData && !analyticsError && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* 1. MCQ Accuracy */}
            <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg border border-tick-200 bg-tick-50 text-tick-700 flex items-center justify-center shrink-0">
                    <Target className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                      {mcqAccuracy}%
                    </div>
                    <div className="font-sans text-xs font-medium text-ink-600">MCQ Accuracy</div>
                  </div>
                </div>
                <span className="rounded-md border border-tick-200 bg-tick-50 px-2 py-0.5 text-xs font-semibold text-tick-800 shrink-0 tabular">
                  {mcqAttempts != null
                    ? `${safeNumber(mcqAttempts)} attempts`
                    : `${mcqTopicsAttempted} quiz topics`}
                </span>
              </div>
              <div className="mt-4 space-y-2.5">
                <Progress
                  value={Math.min(100, Math.max(0, mcqAccuracy))}
                  className="h-2 bg-ink-100 rounded-full [&>div]:bg-tick-700"
                />
                <div className="flex items-center justify-between gap-2 text-xs text-ink-600 tabular">
                  <span>{mcqTopicsAttempted} topics quizzed</span>
                  <Link to="/topics" className="ink-link font-semibold whitespace-nowrap">
                    Take quiz
                  </Link>
                </div>
              </div>
            </div>

            {/* 2. Coding Practice Completed */}
            <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Code2 className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                      {practiceExamplesPassed}
                    </div>
                    <div className="font-sans text-xs font-medium text-ink-600">Coding practice completed</div>
                  </div>
                </div>
                <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800 shrink-0">
                  Examples passed
                </span>
              </div>
              <div className="mt-4 space-y-1 text-xs">
                <div className="text-ink-600 tabular">
                  {verifiedCodingSolved} verified assessment solutions
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-500 tabular">{totalSubmissions} recorded submissions</span>
                  <Link to="/top-100-codes" className="ink-link font-semibold whitespace-nowrap">
                    View practice
                  </Link>
                </div>
              </div>
            </div>

            {/* 3. Coding Catalog Progress (X / 175) */}
            <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Trophy className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                      {top100Solved}{' '}
                      <span className="font-sans text-sm font-medium text-ink-500">/ {TOP_100_QUESTION_COUNT}</span>
                    </div>
                    <div className="font-sans text-xs font-medium text-ink-600">Coding practice</div>
                  </div>
                </div>
                <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800 shrink-0 tabular">
                  {top100Pct}%
                </span>
              </div>
              <div className="mt-4 space-y-2.5">
                <Progress
                  value={top100Pct}
                  className="h-2 bg-ink-100 rounded-full [&>div]:bg-blue-700"
                />
                <div className="flex items-center justify-between gap-2 text-xs text-ink-600 tabular">
                  <span>Attempted: <strong className="text-ink-900">{top100Attempted}</strong></span>
                  <span className="font-mono text-[11px] text-ink-700">
                    E {easySolved} · M {mediumSolved} · H {hardSolved}
                  </span>
                </div>
              </div>
            </div>

            {/* 4. DSA Topics & AI Tutor */}
            <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <BookOpen className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                      {topicsViewed}{' '}
                      <span className="font-sans text-sm font-medium text-ink-500">/ {TOTAL_DSA_TOPICS}</span>
                    </div>
                    <div className="font-sans text-xs font-medium text-ink-600">DSA topic coverage</div>
                  </div>
                </div>
                <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800 shrink-0 tabular">
                  {topicsPct}%
                </span>
              </div>
              <div className="mt-4 space-y-2.5">
                <Progress
                  value={topicsPct}
                  className="h-2 bg-ink-100 rounded-full [&>div]:bg-blue-700"
                />
                <div className="flex items-center justify-between gap-2 text-xs text-ink-600 tabular">
                  <span className="inline-flex items-center gap-1 truncate">
                    <MessageSquare className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
                    <span className="truncate">{tutorEngagementLabel}</span>
                  </span>
                  <span className="font-mono text-[11px] text-ink-700 shrink-0">{studyDurationLabel}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Coding breakdown + AI Mock Interviews */}
      <div className="grid gap-6 lg:grid-cols-2">
        {analyticsData && !analyticsError && (
          <section className="bg-white rounded-xl border border-ink-200 p-5 sm:p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Trophy className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-heading text-base font-semibold text-ink-950 leading-snug">
                      Coding practice by difficulty
                    </h2>
                    <p className="text-xs text-ink-600 mt-0.5">
                      Curated placement &amp; technical interview problems
                    </p>
                  </div>
                </div>
                <Link to="/top-100-codes" className="ink-link text-xs font-semibold inline-flex items-center gap-1 shrink-0">
                  <span>Practice now</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-5 items-center">
                <div className="sm:col-span-1 sm:border-r sm:border-ink-200 sm:pr-4">
                  <div className="font-display text-3xl font-semibold text-ink-950 tabular">
                    {top100Solved}
                    <span className="font-sans text-sm font-medium text-ink-500"> / {TOP_100_QUESTION_COUNT}</span>
                  </div>
                  <div className="text-xs font-medium text-ink-600 mt-1">Total solved</div>
                  <div className="mt-2 space-y-0.5 text-xs text-ink-600 tabular">
                    <div>Attempted: <strong className="text-ink-950">{top100Attempted}</strong></div>
                    <div>Efficiency: <strong className="text-ink-950">{codingEfficiency.solveRateLabel}</strong></div>
                    {analyticsData?.top100_summary?.practice_examples_passed_total != null && (
                      <div>Examples passed: <strong className="text-ink-950">{analyticsData.top100_summary.practice_examples_passed_total}</strong></div>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-3 space-y-3">
                  {[
                    {
                      label: 'Easy problems',
                      solved: easySolved,
                      total: TOP_100_DIFFICULTY_COUNTS.Easy,
                      text: 'text-tick-800',
                      bar: '[&>div]:bg-tick-700',
                    },
                    {
                      label: 'Medium problems',
                      solved: mediumSolved,
                      total: TOP_100_DIFFICULTY_COUNTS.Medium,
                      text: 'text-blue-800',
                      bar: '[&>div]:bg-blue-700',
                    },
                    {
                      label: 'Hard problems',
                      solved: hardSolved,
                      total: TOP_100_DIFFICULTY_COUNTS.Hard,
                      text: 'text-redpen-800',
                      bar: '[&>div]:bg-redpen-700',
                    },
                  ].map(tier => (
                    <div key={tier.label} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span className={tier.text}>{tier.label}</span>
                        <span className="text-ink-600 font-mono tabular">
                          {tier.solved} solved <span className="text-ink-400">/ {tier.total}</span>
                        </span>
                      </div>
                      <Progress
                        value={safePercent(tier.solved, tier.total)}
                        className={`h-2 bg-ink-100 rounded-full ${tier.bar}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 pt-3.5 border-t border-ink-100 space-y-2.5">
              {(codingEfficiency.languages.length > 0 || codingEfficiency.practiceReceipts > 0 || codingEfficiency.verifiedReceipts > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-ink-600 font-medium">Receipts &amp; languages:</span>
                  {codingEfficiency.languages.map(lang => (
                    <span
                      key={lang}
                      className="rounded border border-ink-200 bg-paper-deep px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-800"
                    >
                      {lang}
                    </span>
                  ))}
                  {codingEfficiency.verifiedReceipts > 0 && (
                    <span className="rounded border border-tick-200 bg-tick-50 px-2 py-0.5 text-[11px] font-semibold text-tick-800 tabular">
                      {codingEfficiency.verifiedReceipts} verified
                    </span>
                  )}
                  {codingEfficiency.practiceReceipts > 0 && (
                    <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 tabular">
                      {codingEfficiency.practiceReceipts} example-passed
                    </span>
                  )}
                </div>
              )}

              <Link
                to={`/top-100-codes?problem=${encodeURIComponent(String(recommendedProblem.id))}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 text-xs hover:border-blue-400 hover:bg-blue-50 transition-colors"
              >
                <span className="text-ink-800 font-medium truncate">
                  <strong className="text-blue-800">Quick launch:</strong> #{recommendedProblem.id} {recommendedProblem.title}{' '}
                  <span className="text-ink-600">({recommendedProblem.difficulty} · {recommendedProblem.category})</span>
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-blue-800 shrink-0">
                  <span>Solve</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>
            </div>
          </section>
        )}

        <div className={analyticsData && !analyticsError ? '' : 'lg:col-span-2'}>
          <InterviewSnapshotCard
            sessions={interviewSessions}
            dailyLimit={interviewDailyLimit}
            loading={interviewLoading}
          />
        </div>
      </div>

      {/* Topic Strengths & Prerequisite Weakness Insights */}
      {analyticsData && !analyticsError && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section
            aria-labelledby="mastery-heading"
            className="space-y-3 rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 id="mastery-heading" className="font-heading text-base font-semibold text-ink-950">
                  Strongest topics &amp; mastery
                </h2>
                <p className="text-xs text-ink-600 mt-0.5 tabular">
                  {strongTopics.length} / {TOTAL_DSA_TOPICS} chapters mastered (80%+ across 3+ quiz attempts)
                </p>
              </div>
              <Link to="/topics" className="ink-link text-xs font-semibold shrink-0">
                All chapters
              </Link>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-ink-600 tabular">
                <span>Topic mastery progress</span>
                <span className="font-mono font-semibold text-ink-800">{masteryPct}%</span>
              </div>
              <Progress value={masteryPct} className="h-2 bg-ink-100 rounded-full [&>div]:bg-tick-700" />
            </div>

            {strongTopics.length ? (
              <ul className="flex flex-wrap gap-2 pt-1">
                {strongTopics.map(topic => (
                  <li key={topic.topic_slug}>
                    <Link
                      to={`/topics/${encodeURIComponent(topic.topic_slug)}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-tick-200 bg-tick-50 px-3 py-1.5 text-sm font-medium capitalize text-tick-800 hover:bg-tick-100 transition-colors tabular"
                    >
                      <span>{formatTopicTitle(topic.topic_slug)}</span>
                      <span>· {topic.accuracy_pct}%</span>
                      <span className="text-xs text-tick-700/80">({topic.questions_attempted})</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed border-ink-200 bg-paper-deep px-4 py-3 text-sm text-ink-600 leading-relaxed">
                Topics appear here once you reach 80% accuracy across at least three quiz attempts.
              </p>
            )}

            {developingTopics.length > 0 && (
              <div className="pt-2 border-t border-ink-100 space-y-2">
                <p className="text-xs font-semibold text-ink-700">Building momentum (60%–79%)</p>
                <div className="flex flex-wrap gap-2">
                  {developingTopics.map(topic => (
                    <Link
                      key={topic.topic_slug}
                      to={`/topics/${encodeURIComponent(topic.topic_slug)}`}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs font-medium capitalize text-blue-800 hover:bg-blue-100/70 transition-colors tabular"
                    >
                      <span>{formatTopicTitle(topic.topic_slug)}</span>
                      <span>· {topic.accuracy_pct}%</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-ink-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-ink-800">DSA syllabus overview</p>
                <span className="text-[11px] text-ink-500 tabular">{topicsViewed} / {TOTAL_DSA_TOPICS} explored</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {syllabusOverview.map(chapter => {
                  const chipStyle =
                    chapter.status === 'mastered'
                      ? 'border-tick-200 bg-tick-50 text-tick-800'
                      : chapter.status === 'developing'
                        ? 'border-blue-200 bg-blue-50 text-blue-800'
                        : chapter.status === 'focus'
                          ? 'border-mark-200 bg-mark-50 text-mark-800'
                          : chapter.status === 'visited'
                            ? 'border-ink-300 bg-white text-ink-800'
                            : 'border-ink-200 bg-paper-deep text-ink-600';
                  return (
                    <Link
                      key={chapter.slug}
                      to={`/topics/${encodeURIComponent(chapter.slug)}`}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium hover:border-blue-400 transition-colors ${chipStyle}`}
                    >
                      <span>{chapter.title}</span>
                      {chapter.accuracyPct !== null && (
                        <span className="font-mono text-[10px] opacity-80">{chapter.accuracyPct}%</span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-ink-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-ink-800">AI Tutor, RAG &amp; Code Review activity</p>
                <Link to="/topics" className="ink-link text-xs font-semibold">
                  Open AI Tutor
                </Link>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs tabular">
                <div className="rounded-md border border-ink-200 bg-paper-deep px-2.5 py-2">
                  <div className="text-[11px] text-ink-500">Chat / RAG</div>
                  <div className="font-semibold text-ink-950 mt-0.5">
                    {chatMessagesCount != null
                      ? `${safeNumber(chatMessagesCount)} msgs`
                      : aiTutorSessions != null
                        ? `${safeNumber(aiTutorSessions)} sessions`
                        : `${tutorVisits} visits`}
                  </div>
                </div>
                <div className="rounded-md border border-ink-200 bg-paper-deep px-2.5 py-2">
                  <div className="text-[11px] text-ink-500">Tutor modes</div>
                  <div className="font-semibold text-ink-950 mt-0.5 truncate" title="Chat, Socratic, Peer Debate">
                    Socratic · Debate
                  </div>
                </div>
                <div className="rounded-md border border-ink-200 bg-paper-deep px-2.5 py-2">
                  <div className="text-[11px] text-ink-500">Code review</div>
                  <div className="font-semibold text-ink-950 mt-0.5">
                    {codeReviewCount != null
                      ? `${safeNumber(codeReviewCount)} reviews`
                      : `${totalSubmissions || codingTabVisits} logged`}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section
            aria-labelledby="focus-gaps-heading"
            className="space-y-3 rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 id="focus-gaps-heading" className="font-heading text-base font-semibold text-ink-950">
                  Focus areas &amp; prerequisite gaps
                </h2>
                <p className="text-xs text-ink-600 mt-0.5">
                  Weaker chapters paired with the foundational prerequisites they build on
                </p>
              </div>
              <GitBranch className="w-4 h-4 text-ink-500 shrink-0" aria-hidden="true" />
            </div>

            {focusAreas.length > 0 ? (
              <ul className="space-y-2.5 pt-1">
                {focusAreas.slice(0, 4).map(area => (
                  <li
                    key={area.topic_slug}
                    className="rounded-lg border border-mark-200 bg-mark-50/50 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-mark-700 shrink-0" aria-hidden="true" />
                        <span className="font-heading text-sm font-semibold text-ink-950 capitalize truncate">
                          {area.title}
                        </span>
                        <span className="rounded border border-mark-200 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-mark-800 tabular">
                          {area.accuracy_pct}% ({area.questions_attempted} Qs)
                        </span>
                      </div>
                      <Link
                        to={`/topics/${encodeURIComponent(area.topic_slug)}`}
                        className="ink-link text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                      >
                        <span>Review {area.topic_slug.replace(/-/g, ' ')}</span>
                        <ArrowRight className="w-3 h-3" aria-hidden="true" />
                      </Link>
                    </div>

                    {area.prerequisites.length > 0 ? (
                      <div className="space-y-1 text-xs text-ink-700">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-ink-600">Builds on:</span>
                          {area.prerequisites.map(prereq => (
                            <Link
                              key={prereq.slug}
                              to={`/topics/${encodeURIComponent(prereq.slug)}`}
                              title={prereq.cue}
                              className="inline-flex items-center rounded border border-ink-200 bg-white px-2 py-0.5 font-medium text-blue-800 hover:border-blue-400 hover:bg-blue-50 transition-colors"
                            >
                              {prereq.title}
                            </Link>
                          ))}
                        </div>
                        {area.cue && (
                          <p className="text-[11px] text-ink-600">Key concepts: {area.cue}</p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-ink-600">
                        {area.cue ? `Foundational concepts (${area.cue}) — ` : 'Foundational chapter — '}
                        use the Socratic AI Tutor to strengthen fundamentals.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-lg border border-dashed border-ink-200 bg-paper-deep px-4 py-3.5 space-y-2">
                <p className="text-sm text-ink-700 leading-relaxed">
                  No weak quiz chapters flagged yet. Chapters below 60% accuracy appear here with prerequisite links.
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-ink-500 font-medium">Recommended starting point:</span>
                  <Link
                    to="/topics/complexity-analysis"
                    className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:bg-blue-50 transition-colors"
                  >
                    <span>Complexity Analysis</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )}

            {missedMcqTopics.length > 0 && (
              <div className="pt-2 border-t border-ink-100 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-medium text-ink-600">Recent missed quizzes:</span>
                {missedMcqTopics.map(slug => (
                  <Link
                    key={slug}
                    to={`/topics/${encodeURIComponent(slug)}`}
                    className="rounded border border-redpen-200 bg-redpen-50 px-2 py-0.5 font-medium capitalize text-redpen-800 hover:bg-redpen-100 transition-colors"
                  >
                    {formatTopicTitle(slug)}
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
