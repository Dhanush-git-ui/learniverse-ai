import { ArrowRight, BookOpen, ClipboardCheck, Code2, GitBranch, MessageSquare, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  buildFocusAreas,
  findNextRecommendedTopic,
  formatTopicTitle,
  safeNumber,
} from '@/components/dashboard/dashboardHelpers';
import { TOP_100_QUESTION_COUNT } from '@/data/top100Data';
import type { DashboardAnalytics, Placement, Score } from '@/types/studentDashboard';
import type { SessionSummary } from '@/types/interview';

interface RecommendedActionsSectionProps {
  analyticsData: DashboardAnalytics | null;
  placement: Placement | null | undefined;
  diagnostic: Score | null | undefined;
  interviewSessions: SessionSummary[];
}

export function RecommendedActionsSection({
  analyticsData,
  placement,
  diagnostic,
  interviewSessions,
}: RecommendedActionsSectionProps) {
  const focusAreas = buildFocusAreas(analyticsData);
  const topWeak = focusAreas[0] ?? null;
  const nextTopic = findNextRecommendedTopic(analyticsData);
  const lastTopic = analyticsData?.recent_topics_visited?.[0];

  const solvedTotal = safeNumber(analyticsData?.top100_summary?.solved_total ?? analyticsData?.top100_solved, 0);
  const easySolved = safeNumber(analyticsData?.top100_summary?.easy_solved, 0);
  const mediumSolved = safeNumber(analyticsData?.top100_summary?.medium_solved, 0);
  const hardSolved = safeNumber(analyticsData?.top100_summary?.hard_solved, 0);

  const codingAction =
    solvedTotal < 15
      ? {
          badge: 'Foundation coding',
          title: 'Solve 5 Easy coding problems',
          detail: `${solvedTotal} / ${TOP_100_QUESTION_COUNT} solved (${easySolved} Easy). Build implementation speed on arrays, strings, and numbers.`,
          cta: 'Open Easy set',
        }
      : mediumSolved < 10
        ? {
            badge: 'Interview tier',
            title: 'Step up to Medium problems',
            detail: `${mediumSolved} Medium solved out of ${solvedTotal} total. Target recursion, hashing, and two-pointer challenges.`,
            cta: 'Practice Medium',
          }
        : {
            badge: 'Advanced tier',
            title: 'Tackle Hard coding problems',
            detail: `${solvedTotal} / ${TOP_100_QUESTION_COUNT} solved (${hardSolved} Hard). Push edge-case rigor and optimal complexity.`,
            cta: 'Practice Hard',
          };

  const hasDiagnostic = Boolean(placement || diagnostic);
  const reportedInterviews = interviewSessions.filter(s => s.status === 'reported').length;

  const thirdAction = !hasDiagnostic
    ? {
        icon: ClipboardCheck,
        badge: 'Placement benchmark',
        title: 'Take the CDC diagnostic test',
        detail: 'Benchmark aptitude, verbal, CS fundamentals, and coding to unlock your placement tier and PDF report.',
        to: '/assessment',
        cta: 'Open assessment',
      }
    : interviewSessions.length === 0 || reportedInterviews === 0
      ? {
          icon: MessageSquare,
          badge: 'Mock rehearsal',
          title: 'Complete an AI Mock Interview',
          detail: 'Rehearse Technical, HR STAR, Resume, or Company rounds with structured scoring and model answers.',
          to: '/interview',
          cta: 'Start mock interview',
        }
      : {
          icon: Sparkles,
          badge: 'AI Tutor',
          title: `Practice Socratic mode on ${lastTopic ? formatTopicTitle(lastTopic.topic_slug) : nextTopic.title}`,
          detail:
            analyticsData?.ai_recommendations?.[0] ||
            'Test your conceptual reasoning in Teacher or Peer Debate mode before your next round.',
          to: `/topics/${encodeURIComponent(lastTopic?.topic_slug || nextTopic.slug)}`,
          cta: 'Open chapter',
        };

  const ThirdIcon = thirdAction.icon;

  return (
    <section
      id="learning-roadmap"
      tabIndex={-1}
      aria-labelledby="learning-roadmap-heading"
      className="scroll-mt-20 rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="learning-roadmap-heading" className="font-heading text-xl font-semibold text-ink-950">
            Recommended actions &amp; gap remediation
          </h2>
          <p className="text-xs text-ink-600 mt-0.5">
            Prioritized next steps across prerequisite gaps, coding progression, and placement readiness
          </p>
        </div>
        <Link to="/topics" className="ink-link text-xs font-semibold">
          Browse full syllabus
        </Link>
      </div>

      <div className="mt-4 grid gap-3.5 md:grid-cols-3">
        {/* 1. Gap Remediation or Curriculum Next */}
        {topWeak ? (
          <div className="flex flex-col justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 p-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded border border-mark-200 bg-mark-50 px-2 py-0.5 text-[11px] font-semibold text-mark-800">
                  <GitBranch className="w-3 h-3" aria-hidden="true" />
                  <span>Gap remediation</span>
                </span>
                <span className="font-mono text-xs font-semibold text-ink-700 tabular">
                  {topWeak.accuracy_pct}% ({topWeak.questions_attempted} Qs)
                </span>
              </div>
              <p className="font-heading text-base font-semibold capitalize text-ink-950">
                Close gap in {topWeak.title}
              </p>
              <p className="text-xs text-ink-700 leading-relaxed">
                {topWeak.prerequisites.length > 0
                  ? `Review prerequisite${topWeak.prerequisites.length > 1 ? 's' : ''}: ${topWeak.prerequisites.map(p => p.title).join(', ')} before retaking quizzes.`
                  : 'Revisit core notes and peer explanations, then retake the chapter quiz.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-blue-200/70">
              <Link
                to={`/topics/${encodeURIComponent(topWeak.topic_slug)}`}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-800 hover:text-blue-950"
              >
                <span>Open {topWeak.title}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
              {topWeak.prerequisites[0] && (
                <Link
                  to={`/topics/${encodeURIComponent(topWeak.prerequisites[0].slug)}`}
                  className="ink-link text-xs font-semibold"
                >
                  Prereq: {topWeak.prerequisites[0].title}
                </Link>
              )}
            </div>
          </div>
        ) : (
          <Link
            to={`/topics/${encodeURIComponent(nextTopic.slug)}`}
            className="group flex flex-col justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/60 p-4 hover:border-blue-500 hover:bg-blue-50 transition-colors"
          >
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                <BookOpen className="w-3 h-3" aria-hidden="true" />
                <span>Next chapter</span>
              </span>
              <p className="font-heading text-base font-semibold text-ink-950">
                Study {nextTopic.title}
              </p>
              <p className="text-xs text-ink-600 leading-relaxed">{nextTopic.reason}</p>
            </div>
            <div className="flex items-center justify-between text-xs font-semibold text-blue-800 pt-2 border-t border-blue-200/70">
              <span>Start chapter</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </div>
          </Link>
        )}

        {/* 2. Coding Progression */}
        <Link
          to="/top-100-codes"
          className="group flex flex-col justify-between gap-3 rounded-lg border border-ink-200 bg-paper-deep p-4 hover:border-blue-400 hover:bg-blue-50/40 transition-colors"
        >
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1 rounded border border-ink-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink-700">
              <Code2 className="w-3 h-3 text-blue-700" aria-hidden="true" />
              <span>{codingAction.badge}</span>
            </span>
            <p className="font-heading text-base font-semibold text-ink-950">{codingAction.title}</p>
            <p className="text-xs text-ink-600 leading-relaxed tabular">{codingAction.detail}</p>
          </div>
          <div className="flex items-center justify-between text-xs font-semibold text-blue-800 pt-2 border-t border-ink-200">
            <span>{codingAction.cta}</span>
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </div>
        </Link>

        {/* 3. Placement / Mock Interview / AI Tutor */}
        <Link
          to={thirdAction.to}
          className="group flex flex-col justify-between gap-3 rounded-lg border border-ink-200 bg-paper-deep p-4 hover:border-blue-400 hover:bg-blue-50/40 transition-colors"
        >
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1 rounded border border-ink-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink-700">
              <ThirdIcon className="w-3 h-3 text-blue-700" aria-hidden="true" />
              <span>{thirdAction.badge}</span>
            </span>
            <p className="font-heading text-base font-semibold text-ink-950">{thirdAction.title}</p>
            <p className="text-xs text-ink-600 leading-relaxed">{thirdAction.detail}</p>
          </div>
          <div className="flex items-center justify-between text-xs font-semibold text-blue-800 pt-2 border-t border-ink-200">
            <span>{thirdAction.cta}</span>
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </div>
        </Link>
      </div>
    </section>
  );
}
