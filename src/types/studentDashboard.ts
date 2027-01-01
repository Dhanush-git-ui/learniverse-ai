export type StudentProfile = {
  name?: string;
  student_name?: string;
  email?: string;
  roll_number?: string;
  rollNumber?: string;
  branch?: string;
  branch_name?: string;
  batch?: string;
  currentStudyYear?: string;
  role?: string;
  is_admin?: boolean;
};

export type Score = {
  total_marks: number;
  max_marks: number;
  percentage: number;
};

export type Placement = Score & {
  placement_tier: string;
  readiness_band: string;
  target_recruiters: string[];
  proctoring_clearance: 'PASSED' | 'FLAGGED' | 'DISQUALIFIED';
  violations_count: number;
  submitted_at?: string;
  role?: string;
  branch?: string;
  session_id?: string;
  status?: string;
  total_questions?: number;
  attempted?: number;
  correct_count?: number;
  wrong_count?: number;
  unanswered_count?: number;
};

export type TopicPerformance = {
  topic_slug: string;
  accuracy_pct: number;
  questions_attempted: number;
  correct_count?: number;
  last_attempted?: string;
};

export type WeakTopic = {
  topic_slug: string;
  accuracy_pct: number;
  questions_attempted?: number;
};

export type RecentTopic = {
  topic_slug: string;
  topic_name?: string;
  tab?: string;
  duration_seconds?: number;
  started_at?: string;
};

export type RecentCodingSubmission = {
  id?: number;
  problem_id: string;
  problem_title?: string;
  topic_slug?: string;
  language?: string;
  code?: string | null;
  verdict: string;
  completion_type?: string;
  executed_at?: string;
  passed?: number;
  total?: number;
  ts?: string;
  runtime_ms?: number;
};

export type RecentMcqAttempt = {
  topic_slug: string;
  question_id?: string;
  is_correct: boolean;
  selected_answer?: string;
  correct_answer?: string;
  question_text?: string;
  explanation?: string;
  ts?: string;
};

export type Top100Summary = {
  solved_total: number;
  verified_solved_total?: number;
  practice_examples_passed_total?: number;
  self_reported_total?: number;
  attempted_total: number;
  easy_solved: number;
  medium_solved: number;
  hard_solved: number;
};

export type DashboardAnalytics = {
  empty?: boolean;
  placement?: Placement | null;
  topics_viewed?: number;
  total_study_seconds?: number;
  last_active_at?: string | null;
  streak_days?: number;
  mcq_accuracy_pct?: number;
  mcq_topics_attempted?: number;
  mcq_attempts?: number;
  mcq_by_topic?: TopicPerformance[];
  weak_topics?: WeakTopic[];
  coding_solved?: number;
  coding_submissions?: number;
  verified_coding_solved?: number;
  practice_examples_passed_total?: number;
  top100_solved?: number;
  top100_summary?: Top100Summary;
  recent_submissions?: RecentCodingSubmission[];
  recent_mcq_attempts?: RecentMcqAttempt[];
  recent_topics_visited?: RecentTopic[];
  ai_recommendations?: string[];
  chat_messages_count?: number;
  ai_tutor_sessions?: number;
  code_review_count?: number;
};

export type PortfolioSummary = {
  roll_number?: string;
  student_name?: string;
  branch?: string;
  role?: string;
  assessment_score?: number | null;
  max_marks?: number | null;
  percentage?: number | null;
  assessment_status?: string | null;
  topics_attempted?: number;
  problems_solved?: number;
  total_submissions?: number;
  placement_tier?: string;
  tier_band?: string;
  strongest_topic?: string | null;
  weakest_topic?: string | null;
  verified_at?: string | null;
  external_link?: string;
};

export type LegacyStudentDashboard = Score & {
  test_status?: string;
  student_name?: string;
  branch?: string;
  submitted_at?: string;
  analytics?: DashboardAnalytics;
};

/** GET /api/analytics/readiness. Mirrors backend/modules/analytics/readiness.py. */
export type ReadinessComponent = {
  key: string;
  label: string;
  /** All three are null when the part is left out of the index. */
  score: number | null;
  points: number | null;
  max_points: number | null;
  detail: string;
};

export type ReadinessIndex = {
  index: number;
  band: 'ready' | 'nearly' | 'building' | 'starting';
  band_label: string;
  tests_pending: boolean;
  components: ReadinessComponent[];
  next_steps: { key: string; title: string; path: string; up_to_points: number }[];
};
