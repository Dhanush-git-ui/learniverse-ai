import { BUILDS_ON, SYLLABUS_ORDER } from '@/data/syllabus';
import { getDSATopics } from '@/services/TopicService';
import type { DashboardAnalytics, Placement, Score, TopicPerformance } from '@/types/studentDashboard';
import type { SessionSummary } from '@/types/interview';

export const DSA_TOPICS = getDSATopics();
export const TOTAL_DSA_TOPICS = DSA_TOPICS.length;

const TOPIC_TITLE_MAP: Record<string, string> = Object.fromEntries(
  DSA_TOPICS.map(topic => [topic.slug, topic.title]),
);

const istDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
});

const istDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function safeNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function safePercent(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((numerator / denominator) * 100)));
}

export function formatTopicTitle(slug: string): string {
  if (!slug) return 'Topic';
  return TOPIC_TITLE_MAP[slug] ?? slug.replace(/-/g, ' ');
}

export function getPrerequisitesForTopic(slug: string): { slug: string; title: string }[] {
  const prereqs = BUILDS_ON[slug] ?? [];
  return prereqs.map(prereqSlug => ({
    slug: prereqSlug,
    title: formatTopicTitle(prereqSlug),
  }));
}

export function formatIstDate(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return istDateFormatter.format(ts);
}

export function formatIstDateTime(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return `${istDateTimeFormatter.format(ts)} IST`;
}

export function formatStudyDuration(seconds?: number): string {
  const total = Math.max(0, Math.floor(safeNumber(seconds, 0)));
  if (total === 0) return '0m';
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export interface FocusTopicItem {
  topic_slug: string;
  title: string;
  accuracy_pct: number;
  questions_attempted: number;
  prerequisites: { slug: string; title: string }[];
}

export function buildFocusAreas(analytics: DashboardAnalytics | null): FocusTopicItem[] {
  if (!analytics) return [];
  const bySlug = new Map<string, TopicPerformance>();

  for (const item of analytics.mcq_by_topic ?? []) {
    if (!item?.topic_slug) continue;
    const acc = safeNumber(item.accuracy_pct, 0);
    const attempted = safeNumber(item.questions_attempted, 0);
    if (acc < 60 && attempted >= 3) {
      bySlug.set(item.topic_slug, {
        topic_slug: item.topic_slug,
        accuracy_pct: acc,
        questions_attempted: attempted,
      });
    }
  }

  for (const weak of analytics.weak_topics ?? []) {
    if (!weak?.topic_slug) continue;
    if (!bySlug.has(weak.topic_slug)) {
      bySlug.set(weak.topic_slug, {
        topic_slug: weak.topic_slug,
        accuracy_pct: safeNumber(weak.accuracy_pct, 0),
        questions_attempted: safeNumber(weak.questions_attempted, 3),
      });
    }
  }

  return Array.from(bySlug.values())
    .sort((a, b) => a.accuracy_pct - b.accuracy_pct)
    .map(item => ({
      topic_slug: item.topic_slug,
      title: formatTopicTitle(item.topic_slug),
      accuracy_pct: item.accuracy_pct,
      questions_attempted: item.questions_attempted,
      prerequisites: getPrerequisitesForTopic(item.topic_slug),
    }));
}

export function findNextRecommendedTopic(analytics: DashboardAnalytics | null): {
  slug: string;
  title: string;
  reason: string;
} {
  const visitedSlugs = new Set((analytics?.recent_topics_visited ?? []).map(t => t.topic_slug));
  const attemptedSlugs = new Set((analytics?.mcq_by_topic ?? []).map(t => t.topic_slug));

  for (const slug of SYLLABUS_ORDER) {
    if (!visitedSlugs.has(slug) && !attemptedSlugs.has(slug)) {
      return {
        slug,
        title: formatTopicTitle(slug),
        reason: 'Next unvisited chapter in curriculum sequence',
      };
    }
  }

  const firstTopic = SYLLABUS_ORDER[0] ?? 'complexity-analysis';
  return {
    slug: firstTopic,
    title: formatTopicTitle(firstTopic),
    reason: 'Core foundations and complexity review',
  };
}

export interface ReadinessSummary {
  scoreLabel: string;
  statusLabel: string;
  tone: 'emerald' | 'blue' | 'amber' | 'neutral';
  detail: string;
}

export function computeReadinessSummary(
  placement: Placement | null | undefined,
  diagnostic: Score | null | undefined,
  analytics: DashboardAnalytics | null,
  interviews: SessionSummary[],
): ReadinessSummary {
  if (placement) {
    const pct = safeNumber(placement.percentage, 0);
    if (placement.proctoring_clearance === 'DISQUALIFIED') {
      return {
        scoreLabel: `${pct}%`,
        statusLabel: 'Review Required',
        tone: 'amber',
        detail: placement.placement_tier || 'Proctoring review required',
      };
    }
    return {
      scoreLabel: `${pct}%`,
      statusLabel: placement.placement_tier,
      tone: pct >= 65 ? 'emerald' : pct >= 45 ? 'blue' : 'amber',
      detail: placement.readiness_band || 'Diagnostic verified',
    };
  }

  if (diagnostic) {
    const pct = safeNumber(diagnostic.percentage, 0);
    return {
      scoreLabel: `${pct}%`,
      statusLabel: 'Diagnostic recorded',
      tone: pct >= 65 ? 'emerald' : 'blue',
      detail: `${diagnostic.total_marks} / ${diagnostic.max_marks} marks`,
    };
  }

  const solved = safeNumber(analytics?.top100_summary?.solved_total ?? analytics?.top100_solved, 0);
  const topics = safeNumber(analytics?.topics_viewed, 0);
  const reportedInterviews = interviews.filter(s => s.status === 'reported').length;

  if (solved > 0 || topics > 0 || reportedInterviews > 0) {
    return {
      scoreLabel: 'In progress',
      statusLabel: 'Practice track active',
      tone: 'blue',
      detail: 'Take the CDC diagnostic to unlock your placement band',
    };
  }

  return {
    scoreLabel: 'Getting started',
    statusLabel: 'Not benchmarked',
    tone: 'neutral',
    detail: 'Complete topics, coding problems, or the diagnostic test',
  };
}
