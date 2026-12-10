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
};

type TopicPerformance = {
  topic_slug: string;
  accuracy_pct: number;
  questions_attempted: number;
};

export type RecentTopic = {
  topic_slug: string;
  topic_name?: string;
  tab?: string;
  duration_seconds?: number;
  started_at?: string;
};

export type DashboardAnalytics = {
  empty?: boolean;
  placement?: Placement | null;
  topics_viewed?: number;
  streak_days?: number;
  mcq_accuracy_pct?: number;
  mcq_topics_attempted?: number;
  mcq_attempts?: number;
  mcq_by_topic?: TopicPerformance[];
  coding_solved?: number;
  verified_coding_solved?: number;
  practice_examples_passed_total?: number;
  top100_solved?: number;
  top100_summary?: {
    solved_total: number;
    verified_solved_total?: number;
    practice_examples_passed_total?: number;
    self_reported_total?: number;
    attempted_total: number;
    easy_solved: number;
    medium_solved: number;
    hard_solved: number;
  };
  recent_submissions?: {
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
  }[];
  recent_mcq_attempts?: {
    topic_slug: string;
    question_id?: string;
    is_correct: boolean;
    selected_answer?: string;
    correct_answer?: string;
    question_text?: string;
    explanation?: string;
    ts?: string;
  }[];
  recent_topics_visited?: RecentTopic[];
};

export type LegacyStudentDashboard = Score & {
  test_status?: string;
  student_name?: string;
  branch?: string;
  submitted_at?: string;
  analytics?: DashboardAnalytics;
};
