/** Types for the AI interview pages. Mirrors backend/modules/interview/routes.py. */

export type InterviewType = 'technical' | 'hr' | 'resume' | 'company';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type SessionStatus = 'active' | 'ended' | 'reported';

export interface InterviewerTurn {
  role: 'interviewer';
  say: string;
  kind: 'question' | 'followup' | 'coding_task' | 'closing';
  ask_for_code: boolean;
  coding_problem: string;
  topic: string;
  done: boolean;
  at: string;
}

export interface CandidateTurn {
  role: 'candidate';
  text: string;
  code?: string;
  language?: string;
  code_output?: string;
  at: string;
}

export type Turn = InterviewerTurn | CandidateTurn;

export interface ReportDimension { name: string; score: number; comment: string }
export interface QuestionMark { name: string; score: number; out_of: number }
export interface ReportQuestion {
  question: string;
  answer_summary: string;
  score: number;
  feedback: string;
  model_answer: string;
  /** Marks from the fixed guide. Reports made before the guide do not have them. */
  marks?: QuestionMark[];
  /** The student's own words that support the marks. */
  quote?: string;
  topic?: string;
  category?: string;
  /** The latest second try at this question. It never changes the interview's score. */
  retry?: { tries: number; answer: string; score: number; marks: QuestionMark[]; feedback: string };
}
export interface SpeakingFeedback {
  answers: number;
  words_per_minute: number;
  fillers: { word: string; count: number }[];
  short_answers: number;
  long_answers: number;
  tips: string[];
}

export interface InterviewReport {
  overall_score: number;
  verdict: 'Strong hire' | 'Hire' | 'Borderline' | 'Not yet';
  /** Set when planned questions that were never reached count as 0. */
  scoring_note?: string;
  summary: string;
  dimensions: ReportDimension[];
  strengths: string[];
  improvements: string[];
  questions: ReportQuestion[];
  next_steps: string[];
  /** Then and now, out of 10. Practice only. */
  progress?: { name: string; before: number; now: number }[];
  /** Null when too little was spoken to judge. */
  speaking?: SpeakingFeedback | null;
}

export interface InterviewSession {
  session_id: string;
  type: InterviewType;
  company: string;
  role: string;
  difficulty: Difficulty;
  question_count: number;
  round_id: string | null;
  status: SessionStatus;
  transcript: Turn[];
  turn: number;
  report: InterviewReport | null;
  overall_score: number | null;
  started_at: string;
  deadline_at: string;
  finished_at: string | null;
  server_time: string;
  seconds_left: number;
  awaiting_code: boolean;
  coding_problem: string;
  has_resume: boolean;
  focus_losses: number;
  candidate_name?: string;
  roll_number?: string;
  candidate_email?: string;
}

export interface SessionSummary {
  session_id: string;
  type: InterviewType;
  company: string;
  role: string;
  difficulty: Difficulty;
  status: SessionStatus;
  overall_score: number | null;
  started_at: string;
  round_title: string | null;
}

export interface InterviewRound {
  round_id: string;
  title: string;
  type: InterviewType;
  company: string;
  role: string;
  difficulty: Difficulty;
  question_count: number;
  minutes: number;
  starts_at: string;
  ends_at: string;
  state: 'upcoming' | 'open' | 'closed';
  my_session_id?: string | null;
  my_status?: SessionStatus | null;
  taken?: number;
  reported?: number;
  average_score?: number | null;
}

export interface RoundResult {
  session_id: string;
  candidate_name: string;
  roll_number: string;
  candidate_email: string;
  status: SessionStatus;
  overall_score: number | null;
  verdict: string | null;
  questions_answered: number;
  focus_losses: number;
  started_at: string;
  finished_at: string | null;
}

export const INTERVIEW_TYPES: { id: InterviewType; title: string; blurb: string }[] = [
  { id: 'technical', title: 'Technical', blurb: 'DSA and CS fundamentals, plus one coding task you solve in the editor.' },
  { id: 'hr', title: 'HR and behavioural', blurb: 'Tell me about yourself, strengths, conflict and pressure questions, scored on STAR.' },
  { id: 'resume', title: 'Resume based', blurb: 'Upload your resume. The interviewer digs into your projects and skills.' },
  { id: 'company', title: 'Company specific', blurb: 'The usual pattern of TCS, Infosys, Amazon and others, technical and HR mixed.' },
];

export const COMPANIES = ['TCS', 'Infosys', 'Wipro', 'Accenture', 'Cognizant', 'Capgemini', 'Deloitte', 'Zoho',
  'Amazon', 'Microsoft', 'Google', 'Startup'];

export const TYPE_LABEL: Record<InterviewType, string> = {
  technical: 'Technical', hr: 'HR', resume: 'Resume', company: 'Company',
};
