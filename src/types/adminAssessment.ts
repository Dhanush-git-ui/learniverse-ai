export type SectionType = 
  | 'MCQ' 
  | 'Coding' 
  | 'SQL' 
  | 'Written'
  | 'Textual' 
  | 'Web Coding' 
  | 'Fill in the Blank' 
  | 'Audio' 
  | 'Communication';

export interface QuestionBreakdownItem {
  id: string;
  topic: string;
  subTopic: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  tags: string;
  count: number;
}

export interface AssessmentSection {
  id: string;
  name: string;
  type: SectionType;
  timeLimit: number; // in minutes
  useSectionTimer?: boolean;
  targetQuestionsCount?: number;
  /** Topic and difficulty mix a role template asks for; Auto-fill draws from the bank to match it. */
  targetBreakdown?: QuestionBreakdownItem[];
  questionsCount: number;
  score: number;
  marksPerQuestion?: number;
  questionBreakdown: QuestionBreakdownItem[];
  selectedQuestionIds?: string[];
  ruleSummary?: string;
  categories?: string[];
}

export interface AdminAssessment {
  id: string;
  title: string;
  roleName?: string;
  publishedOn: string;
  startTime: string;
  endTime: string;
  totalScore: number;
  totalTime: number; // in minutes
  /** 'On Hold': published but hidden from students until an admin starts it. */
  status: 'Published' | 'In Progress' | 'Draft' | 'Completed' | 'Upcoming' | 'Archived' | 'On Hold';
  sections: AssessmentSection[];
  createdBy?: string;
  scheduledUpload?: boolean;
  scheduled?: boolean;
  assignedCount?: number;
  openRegistration?: boolean;
  sourceDraftId?: string;
  scheduledStartsAt?: string;
  scheduledEndsAt?: string;
  /** False when another admin made the test; every admin can still manage it. */
  createdByMe?: boolean;
  /** Students who have started a scheduled test (attempts are never changed by edits). */
  attemptCount?: number;
  description?: string;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  /** The test this one re-runs. */
  reconductOf?: string;
  /** The test this one was copied from. */
  duplicateOf?: string;
  cdcTrainingGroup?: string;
  /** Training batches an aptitude test from the CDC Training page was scheduled for. */
  cdcAptitudeBatches?: string[];
  /** A draft's save count: sent back on save so one admin cannot overwrite another's newer save. */
  revision?: number;
}

export interface RoleTemplate {
  id: string;
  title: string;
  sectionsCount: number;
  experience: string;
  description?: string;
  sections: AssessmentSection[];
}

export interface QuestionItem {
  id: string;
  prompt: string;
  topic: string;
  subTopic: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  tags: string;
  options?: string[];
  correctAnswer?: string;
  explanation?: string;
  optionExplanations?: string[];
  questionType?: string;
  company?: string | null;
  role?: string | null;
  provenance?: string;
  source?: string;
  verificationStatus?: string;
  structuralStatus?: string;
  answerStatus?: string;
  sourceStatus?: string;
  expertReviewStatus?: string;
  verificationEvidence?: string;
  reviewStatus?: 'Draft' | 'Pending Review' | 'Approved' | 'Rejected';
  inputFormat?: string;
  outputFormat?: string;
  constraints?: string;
  sampleExplanation?: string;
  examples?: unknown[];
  testCases?: unknown[];
  referenceSolution?: string;
  timeComplexity?: string;
  spaceComplexity?: string;
  supportedLanguages?: string[];
  library?: 'Learniverse Question Bank' | 'My Questions';
  createdAt?: string;
}
