/** Types shared by the student exam page, its hooks and its components. */
import type { WeeklyResult } from '@/utils/weeklyTests';

export type CodingSubmissions = Record<string, {
  code?: string;
  language?: string;
}>;
export type GradedCoding = Record<string, { code: string; language: string }>;

export interface AssessmentDraft {
  answers: Record<string, string>;
  coding_submissions: CodingSubmissions;
}

export interface AssessmentResult {
  assessment_status: 'completed' | 'disqualified' | 'auto_submitted';
  violation_count: number;
  score: Record<string, number>;
  report: Record<string, unknown>[];
  /** Weekly and practice tests: marks per week and topics to revise. */
  weekly_assessment?: boolean;
  weeks?: WeeklyResult['weeks'];
  revise_topics?: WeeklyResult['revise_topics'];
}

export interface ActiveAttempt {
  has_active_session: true;
  attempt_id: string;
  test_id: string;
  deadline_at: string;
  server_time: string;
  questions: Question[];
  student_name?: string;
  roll_number: string;
  role: string;
  saved_answers: AssessmentDraft['answers'];
  saved_coding_submissions: CodingSubmissions;
  graded_coding?: GradedCoding;
  draft_revision: number;
  violation_count: number;
  sections?: { name: string; opens_in: number; closes_in: number }[];
}

export interface Question {
  id: string;
  category: string;
  section_name?: string;
  topic: string;
  difficulty: string;
  question: string;
  options?: string[];
  marks: number;
  negative_marks?: number;
  penalty?: number;
  all_or_nothing?: boolean;
  tags?: any;
  company_tags?: string[];
  companyTags?: string[];
  examples?: { input: string; output: string; explanation?: string; expected?: string }[];
  correct_option?: string | null;
  case_image?: string;
  diagram_url?: string;
  image_url?: string;
  question_type?: string;
  server_graded?: boolean;
}

export type ExamSection = 'Aptitude' | 'Verbal' | 'Computer_Fundamentals' | 'Coding';
