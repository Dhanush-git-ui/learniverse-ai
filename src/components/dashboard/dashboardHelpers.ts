import type { PublishedAssessment } from '@/utils/scheduledAssessment';
import { BUILDS_ON, SYLLABUS_ORDER } from '@/data/syllabus';
import { TOP_100_QUESTIONS, type Top100Question } from '@/data/top100Data';
import { getDSATopics } from '@/services/TopicService';
import type { DashboardAnalytics, Placement, ReadinessIndex, Score, TopicPerformance } from '@/types/studentDashboard';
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

export const TOPIC_FOUNDATION_CUES: Record<string, string> = {
  'complexity-analysis': 'Big-O growth & space-time trade-offs',
  'searching-algorithms': 'Sorted invariants & index midpoints',
  'sorting-algorithms': 'Partitioning, merging & recursion',
  'hash-tables': 'Hash functions, load factor & collisions',
  'linked-lists': 'Node pointers & in-place traversal',
  'stack-queue': 'LIFO stacks & FIFO queues',
  'binary-trees': 'Recursion, traversals & BST ordering',
  'graph-algorithms': 'BFS queues, DFS recursion & shortest paths',
  'greedy-algorithms': 'Sorting order & locally optimal choices',
  'dynamic-programming': 'Recursion, overlapping subproblems & memoization',
};

export interface SyllabusChapterStatus {
  slug: string;
  title: string;
  status: 'mastered' | 'developing' | 'focus' | 'visited' | 'unstarted';
  accuracyPct: number | null;
}

export function buildSyllabusOverview(analytics: DashboardAnalytics | null): SyllabusChapterStatus[] {
  const mcqMap = new Map(
    (analytics?.mcq_by_topic ?? []).map(item => [item.topic_slug, item]),
  );
  const visitedSet = new Set(
    (analytics?.recent_topics_visited ?? []).map(item => item.topic_slug),
  );

  return SYLLABUS_ORDER.map(slug => {
    const perf = mcqMap.get(slug);
    const acc = perf ? safeNumber(perf.accuracy_pct, 0) : null;
    const attempts = perf ? safeNumber(perf.questions_attempted, 0) : 0;

    let status: SyllabusChapterStatus['status'] = 'unstarted';
    if (perf && attempts >= 3 && acc !== null) {
      status = acc >= 80 ? 'mastered' : acc >= 60 ? 'developing' : 'focus';
    } else if (visitedSet.has(slug) || attempts > 0) {
      status = 'visited';
    }

    return {
      slug,
      title: formatTopicTitle(slug),
      status,
      accuracyPct: acc,
    };
  });
}

export function pickRecommendedProblem(analytics: DashboardAnalytics | null): Top100Question {
  const solvedTotal = safeNumber(
    analytics?.top100_summary?.solved_total ?? analytics?.top100_solved,
    0,
  );
  const mediumSolved = safeNumber(analytics?.top100_summary?.medium_solved, 0);
  const targetDifficulty: Top100Question['difficulty'] =
    solvedTotal < 15 ? 'Easy' : mediumSolved < 10 ? 'Medium' : 'Hard';

  const completedIds = new Set(
    (analytics?.recent_submissions ?? [])
      .filter(s => {
        const v = (s.verdict || '').toLowerCase();
        return v === 'accepted' || v === 'examples_passed';
      })
      .map(s => String(s.problem_id)),
  );

  return (
    TOP_100_QUESTIONS.find(q => q.difficulty === targetDifficulty && !completedIds.has(String(q.id))) ??
    TOP_100_QUESTIONS.find(q => !completedIds.has(String(q.id))) ??
    TOP_100_QUESTIONS[0]
  );
}

export function summarizeCodingEfficiency(analytics: DashboardAnalytics | null): {
  solveRateLabel: string;
  languages: string[];
  verifiedReceipts: number;
  practiceReceipts: number;
} {
  const solved = safeNumber(analytics?.top100_summary?.solved_total ?? analytics?.top100_solved, 0);
  const attempted = safeNumber(analytics?.top100_summary?.attempted_total, 0);
  const solveRateLabel = attempted > 0 ? `${safePercent(solved, attempted)}%` : '—';

  const submissions = analytics?.recent_submissions ?? [];
  const languages = Array.from(
    new Set(
      submissions
        .map(s => (s.language || '').trim().toUpperCase())
        .filter(Boolean),
    ),
  ).slice(0, 4);

  let verifiedReceipts = 0;
  let practiceReceipts = 0;
  for (const sub of submissions) {
    if (sub.completion_type === 'verified_completion') verifiedReceipts += 1;
    else if (sub.completion_type === 'practice_examples' || (sub.verdict || '').toLowerCase() === 'examples_passed') {
      practiceReceipts += 1;
    }
  }

  return {
    solveRateLabel,
    languages,
    verifiedReceipts,
    practiceReceipts,
  };
}

export function getPrerequisitesForTopic(slug: string): { slug: string; title: string; cue: string }[] {
  const prereqs = BUILDS_ON[slug] ?? [];
  return prereqs.map(prereqSlug => ({
    slug: prereqSlug,
    title: formatTopicTitle(prereqSlug),
    cue: TOPIC_FOUNDATION_CUES[prereqSlug] ?? 'Core prerequisite chapter',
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
  cue: string;
  prerequisites: { slug: string; title: string; cue: string }[];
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
      cue: TOPIC_FOUNDATION_CUES[item.topic_slug] ?? '',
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

export const READINESS_TONE: Record<ReadinessIndex['band'], ReadinessSummary['tone']> = {
  ready: 'emerald',
  nearly: 'blue',
  building: 'amber',
  starting: 'neutral',
};

/** The header pill, from the same index the readiness card shows. */
export function summarizeReadinessIndex(data: ReadinessIndex): ReadinessSummary {
  return {
    scoreLabel: `${data.index} / 100`,
    statusLabel: data.band_label,
    tone: READINESS_TONE[data.band],
    detail: 'Placement readiness index, explained below',
  };
}

export interface CompanyPatternTrack {
  slug: string;
  company: string;
  examName: string;
  summary: string;
  focusAreas: string[];
  keywords: string[];
}

export const COMPANY_PATTERN_TRACKS: CompanyPatternTrack[] = [
  {
    slug: 'tcs',
    company: 'TCS',
    examName: 'TCS NQT',
    summary: '4 sections · 68 Qs (Verbal, Numerical, Reasoning, Coding)',
    focusAreas: ['Aptitude', 'Verbal', 'Coding'],
    keywords: ['tcs', 'nqt'],
  },
  {
    slug: 'infosys',
    company: 'Infosys',
    examName: 'Infosys',
    summary: '4 timed sections · 90 min (Reasoning, Quant, Verbal, Pseudocode)',
    focusAreas: ['Reasoning', 'Pseudocode', 'Verbal'],
    keywords: ['infosys', 'infytq'],
  },
  {
    slug: 'wipro',
    company: 'Wipro',
    examName: 'Wipro NLTH',
    summary: '5 timed sections · ~128 min (Quant, Logical, Verbal, Essay, Coding)',
    focusAreas: ['Aptitude', 'Essay', 'Coding'],
    keywords: ['wipro', 'nlth'],
  },
  {
    slug: 'cognizant',
    company: 'Cognizant',
    examName: 'CTS GenC',
    summary: '3 stages (Communication, Aptitude & Cognitive, Technical Coding)',
    focusAreas: ['Communication', 'Cognitive', 'Coding'],
    keywords: ['cognizant', 'cts', 'genc'],
  },
  {
    slug: 'deloitte',
    company: 'Deloitte',
    examName: 'Deloitte NLA',
    summary: '4 sections · 67 Qs (English, Aptitude, Technical, Coding)',
    focusAreas: ['Aptitude', 'CS Core', 'Coding'],
    keywords: ['deloitte', 'nla'],
  },
  {
    slug: 'hcltech',
    company: 'HCLTech',
    examName: 'HCLTech OA',
    summary: '5 sections · 62 Qs (Quant, Logical, Verbal, CS Core, Coding)',
    focusAreas: ['Aptitude', 'CS Core', 'Coding'],
    keywords: ['hcl', 'hcltech'],
  },
  {
    slug: 'birlasoft',
    company: 'Birlasoft',
    examName: 'Birlasoft OA',
    summary: '4 sections · 52 Qs (Quant, English, Technical, Coding)',
    focusAreas: ['Quant', 'Technical', 'Coding'],
    keywords: ['birlasoft'],
  },
  {
    slug: 'jman-group',
    company: 'JMAN Group',
    examName: 'JMAN Group',
    summary: '4 sections · 28 Qs (Aptitude, Technical MCQs, DSA Coding, SQL)',
    focusAreas: ['DSA Coding', 'SQL', 'Technical'],
    keywords: ['jman'],
  },
];

export function readLocalCurrentStreak(): number | null {
  try {
    const raw = window.localStorage.getItem('learniverse_streak');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const val = Number(parsed?.current_streak);
    return Number.isFinite(val) && val > 0 ? val : null;
  } catch {
    return null;
  }
}

export function computeCompanyTrackAlignment(
  track: CompanyPatternTrack,
  placement: Placement | null | undefined,
  analytics: DashboardAnalytics | null,
  publishedTests: PublishedAssessment[],
): {
  status: string;
  tone: 'emerald' | 'blue' | 'amber' | 'neutral';
  matchingTest?: PublishedAssessment;
} {
  const matchingTest = publishedTests.find(test => {
    const haystack = `${test.title} ${test.role_name} ${test.description ?? ''}`.toLowerCase();
    return track.keywords.some(kw => haystack.includes(kw));
  });

  if (matchingTest) {
    return {
      status: matchingTest.submitted ? 'Drive attempted' : 'Scheduled test',
      tone: matchingTest.submitted ? 'emerald' : 'blue',
      matchingTest,
    };
  }

  if (placement) {
    const pct = safeNumber(placement.percentage, 0);
    if (pct >= 75) return { status: 'Strong fit', tone: 'emerald' };
    if (pct >= 55) return { status: 'On track', tone: 'blue' };
    return { status: 'Needs prep', tone: 'amber' };
  }

  const solved = safeNumber(analytics?.top100_summary?.solved_total ?? analytics?.top100_solved, 0);
  const mcqAcc = safeNumber(analytics?.mcq_accuracy_pct, 0);
  const mcqAttempts = safeNumber(analytics?.mcq_attempts, 0);

  if (solved >= 20 && mcqAttempts >= 5 && mcqAcc >= 70) {
    return { status: 'Practice ready', tone: 'blue' };
  }
  if (solved > 0 || mcqAttempts > 0) {
    return { status: 'Building base', tone: 'neutral' };
  }
  return { status: 'Benchmark pending', tone: 'neutral' };
}

