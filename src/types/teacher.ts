/** Shapes returned by /api/analytics/admin/teacher (backend/modules/analytics/teacher.py). */

export type RiskLevel = 'high' | 'watch' | 'ok';
export type TopicStatus = 'not_started' | 'viewed' | 'practising' | 'weak' | 'strong';

export interface TopicInfo {
  slug: string;
  title: string;
  track: 'dsa' | 'placement';
}

export interface CohortFilters {
  branch: string;
  year: string;
  section: string;
}

export interface FilterOptions {
  branches: string[];
  years: string[];
  sections: string[];
  topics: TopicInfo[];
  pass_mark: number;
}

export interface StudentRow {
  user_id: string;
  roll_number: string;
  name: string;
  email: string;
  branch: string;
  year: string;
  section: string;
  top100_solved: number;
  top100_attempted: number;
  topics_covered: number;
  topics_total: number;
  quiz_answered: number;
  quiz_accuracy: number | null;
  tests_taken: number;
  avg_test_pct: number | null;
  interviews_taken: number;
  avg_interview_score: number | null;
  tutor_messages: number;
  study_minutes: number;
  last_active_at: string | null;
  joined_at?: string | null;
  risk: { level: RiskLevel; reasons: string[] };
}

export interface TopicSummary extends TopicInfo {
  students_started: number;
  students_practised: number;
  students_struggling: number;
  answered: number;
  accuracy: number | null;
  avg_seconds_per_question: number | null;
  hint_rate: number | null;
  study_minutes: number;
}

export interface ActivityDay {
  day: string;
  active_students: number;
  quiz_answers: number;
  code_runs: number;
  tutor_messages: number;
}

export interface Overview {
  kpis: {
    students: number;
    active_7d: number;
    avg_top100_solved: number | null;
    top100_total: number;
    avg_topics_covered: number | null;
    topics_total: number;
    quiz_accuracy: number | null;
    quiz_answers: number;
    avg_test_pct: number | null;
    tests_taken: number;
    interviews_taken: number;
    needs_attention: number;
    watch: number;
  };
  activity: ActivityDay[];
  weakest_topics: TopicSummary[];
  needs_attention: StudentRow[];
  top_students: StudentRow[];
  coverage_histogram: { topics: number; students: number }[];
  top100_by_difficulty: { name: string; solves: number; attempts: number }[];
}

export interface Top100Problem {
  problem_id: string;
  title: string;
  difficulty: string;
  category: string;
  attempted_students: number;
  solved_students: number;
  total_attempts: number;
  solve_rate: number | null;
  reach: number | null;
}

export interface Top100Group {
  name: string;
  problems: number;
  attempts: number;
  solves: number;
  solve_rate: number | null;
}

export interface Top100Insights {
  cohort_size: number;
  problems: Top100Problem[];
  by_difficulty: Top100Group[];
  by_category: Top100Group[];
  hardest: Top100Problem[];
  untouched: number;
}

export interface Top100ProblemDetail {
  problem: { problem_id: string; title: string; difficulty: string; category: string };
  students: {
    roll_number: string;
    name: string;
    branch: string;
    status: string;
    attempts: number;
    best_verdict: string;
    last_ts: string | null;
    languages: string;
  }[];
}

export interface TestSummary {
  test_id: string;
  title: string;
  taken: number;
  avg_pct: number;
  median_pct: number;
  best_pct: number;
  pass_rate: number | null;
  violations: number;
  disqualified: number;
  distribution: { range: string; students: number }[];
  last_at: string | null;
}

export interface QuizInsights {
  topics: TopicSummary[];
  tests: TestSummary[];
  pass_mark: number;
}

export interface ReportTopic extends TopicInfo {
  answered: number;
  correct: number;
  accuracy: number | null;
  study_minutes: number;
  last_at: string | null;
  status: TopicStatus;
}

export interface ReportProblem {
  problem_id: string;
  title: string;
  difficulty: string;
  category: string;
  attempts: number;
  best_verdict: string;
  last_ts: string | null;
}

export interface ReportTest {
  session_id: string;
  test_id: string;
  title: string;
  status: string;
  percentage: number;
  total_marks: number;
  attempted: number;
  correct: number;
  wrong: number;
  unanswered: number;
  total_questions: number;
  time_taken_s: number;
  tab_switches: number;
  fullscreen_exits: number;
  copy_attempts: number;
  started_at: string | null;
  ended_at: string | null;
  passed: boolean | null;
  sections: { name: string; questions: number; attempted: number; correct: number; marks: number; percentage: number }[];
}

export interface ReportInterview {
  session_id: string;
  type: string;
  company: string;
  role: string;
  difficulty: string;
  status: string;
  overall_score: number | null;
  verdict: string | null;
  focus_losses: number;
  round_title: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface StudentReport {
  student: StudentRow;
  topics: ReportTopic[];
  top100: {
    solved: number;
    attempted: number;
    total: number;
    by_difficulty: { name: string; total: number; solved: number; attempted: number }[];
    by_category: { name: string; total: number; solved: number; attempted: number }[];
    solved_problems: ReportProblem[];
    unsolved_problems: ReportProblem[];
  };
  quizzes: { topic: string; question_id: string; is_correct: boolean; time_taken_s: number; hint_used: boolean; ts: string | null }[];
  tests: ReportTest[];
  test_topics: { topic: string; questions: number; correct: number; accuracy: number | null }[];
  tutor: {
    messages: number;
    by_mode: Record<string, number>;
    by_topic: { topic: string; messages: number }[];
    recent_questions: { topic: string; mode: string; content: string; ts: string | null }[];
  };
  interviews: ReportInterview[];
  weakest_topics: { topic: string; source: 'Quizzes' | 'Tests'; accuracy: number | null; answered: number }[];
  pass_mark: number;
}

/** Coding history and similarity flags from the older /api/analytics/admin/student/{roll} endpoint. */
export interface CodingHistoryItem {
  problem_id: string;
  problem_title: string;
  language: string;
  verdict: string;
  passed: number;
  total: number;
  plagiarism_score?: number;
  plagiarism_flag?: boolean;
  plagiarism_warning?: string;
  ts: string | null;
}
