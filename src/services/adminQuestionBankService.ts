import { authorizedFetch, getAuthHeaders } from '../utils/apiAuth';
import { AdminAssessment, AssessmentSection, QuestionItem } from '../types/adminAssessment';

const BASE = '/api/admin/question-bank';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Paths outside the question bank (such as /api/assessment/...) are given in full.
  const response = await authorizedFetch(path.startsWith('/api/') ? path : `${BASE}${path}`, {
    ...init,
    headers: getAuthHeaders({ 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) }),
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === 'string') {
        detail = body.detail;
      } else if (Array.isArray(body.detail)) {
        detail = body.detail.map((issue: { msg: string }) => issue.msg).join(' ');
      } else if (Array.isArray(body.detail?.invalid_questions)) {
        detail = body.detail.invalid_questions
          .map((issue: { id: string; reason: string }) => `${issue.id}: ${issue.reason}`)
          .join(' ');
      } else if (Array.isArray(body.detail?.rows)) {
        detail = body.detail.rows
          .map((row: { row_number: number; sheet?: string; errors: string[] }) =>
            `${row.sheet ? `${row.sheet} sheet, row` : 'Row'} ${row.row_number}: ${row.errors.join(' ')}`)
          .join(' ');
      }
    } catch {
      // Keep the status-based message when the backend does not return JSON.
    }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}

export type WorkbookTestCase = { stdin: string; expected: string };

export type WorkbookQuestion = {
  row_number: number;
  /** The worksheet the row came from, in a workbook with one sheet per question type. */
  sheet?: string;
  question: string;
  options: string[];
  correct_option: string;
  section?: string;
  /** MCQ (default), Fill in the blank, SQL, Coding or Written. */
  type?: string;
  /** Blank: accepted answers separated by |. SQL: reference query. Coding: reference solution. Written: model answer. */
  answer?: string;
  keywords?: string;
  schema_sql?: string;
  input_format?: string;
  output_format?: string;
  constraints?: string;
  tests?: WorkbookTestCase[];
  marks?: string;
};

export type WorkbookPreviewRow = WorkbookQuestion & { errors: string[]; import_errors?: string[] };
export type StudentCohort = {
  academic_year: string;
  department: string;
  section: string;
  student_count: number;
};

export type DraftSchedule = {
  description: string;
  academic_year: string;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  groups: Pick<StudentCohort, 'department' | 'section'>[];
};

/** Schedule for a question-bank draft: cohorts, or an open registration link instead. */
export type BankDraftSchedule = DraftSchedule & {
  open_registration?: boolean;
  negative_marks?: string;
};

export type ScheduledTestDraft = DraftSchedule & {
  open_registration?: boolean;
  request_id: string;
  title: string;
  duration_minutes: number;
  marks_per_question: string;
  negative_marks?: string;
  coding_marks_per_question?: number;
  section_minutes?: Record<string, number>;
  questions: WorkbookQuestion[];
};

export type CreatedScheduledTest = {
  id: string; title: string; question_count: number; assigned_count: number; open_registration?: boolean;
};

export async function downloadQuestionTemplate(): Promise<void> {
  const response = await authorizedFetch(`${BASE}/custom-tests/template`, { headers: getAuthHeaders() });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Sign in as an administrator to download the Excel template.');
  }
  if (!response.ok) {
    throw new Error(`Could not download the Excel template (${response.status}). Please retry.`);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = 'learniverse-question-template.xlsx';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const previewQuestionWorkbook = (file: File) =>
  request<{ rows: WorkbookPreviewRow[]; coding_questions?: number }>(`/custom-tests/preview?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });

export const listScheduledTestCohorts = () => request<{ groups: StudentCohort[] }>('/custom-tests/audiences');

export const createScheduledTest = (draft: ScheduledTestDraft) => request<CreatedScheduledTest>('/custom-tests', {
  method: 'POST',
  body: JSON.stringify(draft),
});

export interface QuestionBankFilters {
  search?: string;
  category?: string;
  topic?: string;
  difficulty?: string;
  questionType?: string;
  company?: string;
  role?: string;
  status?: string;
  page?: number;
  pageSize?: number;
  sample?: boolean;
  excludeIds?: string[];
  mine?: boolean;
}

export interface QuestionBankPage {
  items: QuestionItem[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface QuestionBankFacets {
  categories: Array<{ value: string }>;
  topics: Array<{ value: string }>;
  question_types: Array<{ value: string }>;
  companies: Array<{ value: string; name: string }>;
  roles: Array<{ value: string; name: string }>;
}

export async function getAdminQuestionPage(filters: QuestionBankFilters): Promise<QuestionBankPage> {
  const params = new URLSearchParams();
  const values: Record<string, string | number | undefined> = {
    search: filters.search,
    category: filters.category,
    topic: filters.topic,
    difficulty: filters.difficulty,
    question_type: filters.questionType,
    company: filters.company,
    role: filters.role,
    status: filters.status,
    page: filters.page,
    page_size: filters.pageSize,
    sample: filters.sample ? 'true' : undefined,
    mine: filters.mine ? 'true' : undefined,
  };
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value));
  });
  filters.excludeIds?.forEach(id => params.append('exclude_ids', id));
  const result = await request<Omit<QuestionBankPage, 'items'> & { items: Array<Record<string, unknown>> }>(`/questions?${params.toString()}`);
  return {
    ...result,
    items: result.items.map((row) => ({
      id: String(row.id),
      prompt: String(row.question || ''),
      topic: String(row.topic || 'General'),
      subTopic: String(row.subtopic || row.topic || 'General'),
      difficulty: (String(row.difficulty || 'Medium').replace(/^./, c => c.toUpperCase()) as QuestionItem['difficulty']),
      tags: Array.isArray(row.tags) ? row.tags.join(', ') : String(row.tags || ''),
      options: Array.isArray(row.options) ? row.options.map(String) : [],
      correctAnswer: row.correct_option ? String(row.correct_option) : undefined,
      explanation: row.explanation ? String(row.explanation) : undefined,
      optionExplanations: Array.isArray(row.option_explanations) ? row.option_explanations.map(String) : undefined,
      questionType: String(row.question_type || 'mcq'),
      company: Array.isArray(row.companies) ? row.companies.join(', ') : undefined,
      role: Array.isArray(row.roles) ? row.roles.join(', ') : undefined,
      provenance: row.provenance ? String(row.provenance) : undefined,
      source: row.source ? String(row.source) : undefined,
      verificationStatus: row.verification_status ? String(row.verification_status) : undefined,
      structuralStatus: row.structural_status ? String(row.structural_status) : undefined,
      answerStatus: row.answer_status ? String(row.answer_status) : undefined,
      sourceStatus: row.source_status ? String(row.source_status) : undefined,
      expertReviewStatus: row.expert_review_status ? String(row.expert_review_status) : undefined,
      verificationEvidence: row.verification_evidence ? String(row.verification_evidence) : undefined,
      reviewStatus: String(row.review_status || 'Pending Review') as QuestionItem['reviewStatus'],
      library: 'Learniverse Question Bank',
      inputFormat: row.input_format ? String(row.input_format) : undefined,
      outputFormat: row.output_format ? String(row.output_format) : undefined,
      constraints: row.constraints_text ? String(row.constraints_text) : undefined,
      sampleExplanation: row.sample_explanation ? String(row.sample_explanation) : undefined,
      examples: Array.isArray(row.examples) ? row.examples : undefined,
      testCases: Array.isArray(row.test_cases) ? row.test_cases : undefined,
      referenceSolution: row.reference_solution ? String(row.reference_solution) : undefined,
      timeComplexity: row.time_complexity ? String(row.time_complexity) : undefined,
      spaceComplexity: row.space_complexity ? String(row.space_complexity) : undefined,
      supportedLanguages: Array.isArray(row.supported_languages) ? row.supported_languages.map(String) : undefined,
    })) as QuestionBankPage['items'],
  };
}

export const getQuestionBankFacets = () => request<QuestionBankFacets>('/facets');

export const createQuestion = (question: {
  question: string;
  topic: string;
  subtopic?: string;
  tags?: string[];
  difficulty: QuestionItem['difficulty'];
  options: string[];
  correct_option: string;
  explanation: string;
}) => request<{ id: string; status: 'Pending Review'; question: string }>('/questions', {
  method: 'POST',
  body: JSON.stringify(question),
});

export const reviewQuestion = (questionId: string, status: string, note: string, evidence?: string, correctOption?: string) =>
  request<{ question_id: string; review_status: string }>(`/questions/${encodeURIComponent(questionId)}/review`, {
    method: 'PATCH',
    body: JSON.stringify(status === 'Approved'
      ? {
          status,
          note,
          structural_status: 'Structurally Validated',
          answer_status: 'Answer Verified',
          expert_review_status: 'Expert Reviewed',
          evidence,
          ...(correctOption ? { correct_option: correctOption } : {}),
        }
      : { status, note }),
  });

/** Ticked questions, or every pending question matching the bank filters. */
export type BulkApproveSelection =
  | { question_ids: string[] }
  | { filters: { search: string; category: string; topic: string; difficulty: string; company: string; mine: boolean } };

export type BulkSkipReason = 'missing_answer_key' | 'missing_test_cases' | 'incomplete' | 'unsupported_type' | 'not_pending';
export type BulkSkipped = Partial<Record<BulkSkipReason, number>>;

/** Count what a bulk approval would approve and leave pending, without changing anything. */
export const previewBulkApprove = (selection: BulkApproveSelection) =>
  request<{ approvable: number; skipped: BulkSkipped }>('/questions/bulk-approve/preview', {
    method: 'POST', body: JSON.stringify(selection),
  });

/** Approve the selection; refused when the count no longer matches the one the admin confirmed. */
export const bulkApproveQuestions = (selection: BulkApproveSelection, evidence: string, expectedCount: number) =>
  request<{ approved: number; skipped: BulkSkipped }>('/questions/bulk-approve', {
    method: 'POST', body: JSON.stringify({ ...selection, evidence, expected_count: expectedCount }),
  });

export interface CompanyPatternSectionSummary {
  key: string;
  name: string;
  type: AssessmentSection['type'];
  question_type: string;
  target_count: number;
  count_label: string;
  time_limit: number;
  time_label: string;
  marks_per_question: number;
  rule_summary: string;
  categories: string[];
  approved_available: number;
  pending_available: number;
  company_tagged_total: number;
  company_tagged_approved: number;
  supports_online_delivery: boolean;
}

export interface CompanyPatternSummary {
  slug: string;
  company: string;
  title: string;
  exam_name: string;
  duration_summary: string;
  section_timed: boolean;
  notes: string;
  advisory_stages: Array<{ stage: string; detail: string }>;
  total_target_questions: number;
  total_duration_minutes: number;
  estimated_approved_coverage: number;
  sections: CompanyPatternSectionSummary[];
}

export interface CompanyPatternResponse {
  combined_pool: {
    total_questions: number;
    approved_questions: number;
    pending_review_questions: number;
  };
  patterns: CompanyPatternSummary[];
}

export interface SectionAssemblySummary {
  section_name: string;
  section_type: string;
  target_count: number;
  filled_count: number;
  shortage: number;
  approved_pool_count: number;
  pending_pool_count: number;
  company_matched_count: number;
}

export interface CompanyPatternAssembly {
  company_slug: string;
  company: string;
  title: string;
  roleName: string;
  section_timed: boolean;
  sections: AssessmentSection[];
  assembly_summary: SectionAssemblySummary[];
}

export const listCompanyPatterns = () => request<CompanyPatternResponse>('/company-patterns');

export const assembleCompanyPattern = (companySlug: string) =>
  request<CompanyPatternAssembly>(`/company-patterns/${encodeURIComponent(companySlug)}/assemble`, {
    method: 'POST',
  });

export const listTrainerTests = () => request<{ items: AdminAssessment[] }>('/tests');

export const saveTrainerTest = (assessment: AdminAssessment) =>
  request<{ id: string; question_count: number; revision: number }>(`/tests/${encodeURIComponent(assessment.id)}`, {
    method: 'PUT',
    body: JSON.stringify(assessment),
  });

export interface CandidatePreviewQuestion {
  id: string;
  section_name: string;
  question: string;
  question_type: string;
  topic?: string;
  difficulty?: string;
  marks: number;
  options: string[];
  examples?: Array<{ input?: unknown; output?: unknown; expected?: unknown }>;
}

export const previewTrainerTest = (assessment: AdminAssessment, signal: AbortSignal) =>
  request<{ questions: CandidatePreviewQuestion[] }>('/tests/candidate-preview', {
    method: 'POST', body: JSON.stringify(assessment), signal,
  });

export const publishTrainerDraft = (draftId: string, schedule: BankDraftSchedule) =>
  request<CreatedScheduledTest>(`/tests/${encodeURIComponent(draftId)}/publish`, {
    method: 'POST',
    body: JSON.stringify(schedule),
  });

export const deleteTrainerTest = (testId: string) =>
  request<{ deleted: boolean }>(`/tests/${encodeURIComponent(testId)}`, { method: 'DELETE' });

export const archiveTrainerTest = (testId: string) =>
  request<{ id: string; status: 'Archived' }>(`/tests/${encodeURIComponent(testId)}/archive`, { method: 'PATCH' });

export const saveQuestionCollection = (name: string, questionIds: string[], description = '') =>
  request<{ collection_id: string; question_count: number }>('/collections', {
    method: 'POST',
    body: JSON.stringify({ name, description, question_ids: questionIds }),
  });

export const listQuestionCollections = () =>
  request<{ items: Array<{ collection_id: string; name: string; description: string; question_count: number }> }>('/collections');

export type CdcTrainingGroup = {
  name: string;
  track: string;
  /** Study year, 1 to 4; missing when the bank file does not say. */
  year?: number | null;
  question_counts: { mcq: number; coding: number; sql: number };
  pattern: {
    mcq_questions: number; mcq_marks: number; aptitude_questions?: number; aptitude_marks?: number; practical_type: '' | 'Coding' | 'SQL';
    practical_questions: number; practical_marks: number; total_marks: number; minutes: number;
  };
};

export type CdcTrainingTestDraft = {
  request_id: string; group: string; title: string; description?: string;
  scheduled_date: string; start_time: string; end_time: string; roll_numbers: string[];
};

export type CreatedCdcTrainingTest = CreatedScheduledTest & { group: string; total_marks: number; duration_minutes: number };

export const listCdcTrainingGroups = () => request<{ groups: CdcTrainingGroup[] }>('/cdc-training/groups');

export const createCdcTrainingTest = (draft: CdcTrainingTestDraft) => request<CreatedCdcTrainingTest>('/cdc-training/tests', {
  method: 'POST',
  body: JSON.stringify(draft),
});

export type CdcAptitude = {
  name: string;
  track: string;
  bank_questions: number;
  pattern: { topics: string[]; per_topic: number; extra: number; questions: number; total_marks: number; minutes: number };
};

export type CdcBatch = { name: string; year?: number | null; student_count: number };

export type CdcBatchStudent = { roll_number: string; name: string; branch: string };

export type CdcAptitudeTestDraft = Omit<CdcTrainingTestDraft, 'group'> & { batches: string[]; exclude_roll_numbers?: string[] };

export type CreatedCdcAptitudeTest = CreatedCdcTrainingTest & { batches: string[] };

export const getCdcAptitude = () => request<{ aptitude: CdcAptitude; batches: CdcBatch[] }>('/cdc-training/aptitude');

export const getCdcBatchStudents = (name: string) =>
  request<{ name: string; students: CdcBatchStudent[] }>(`/cdc-training/batches/${encodeURIComponent(name)}/students`);

export type CdcClash = { test_id: string; title: string; starts_at: string; ends_at: string; student_count: number; roll_numbers: string[] };

export const checkCdcAptitudeClashes = (draft: Omit<CdcAptitudeTestDraft, 'request_id' | 'title' | 'description'>, ignoreTestId = '') =>
  request<{ clashes: CdcClash[] }>(`/cdc-training/aptitude/clashes${ignoreTestId ? `?ignore_test_id=${encodeURIComponent(ignoreTestId)}` : ''}`,
    { method: 'POST', body: JSON.stringify(draft) });

export type ScheduledAptitudeTest = {
  id: string; title: string; status: string; scheduled_date: string; start_time: string; end_time: string;
  starts_at: string; ends_at: string; batches: string[]; exclude_roll_numbers: string[]; roll_numbers: string[];
  assigned_count: number; attempts: number; editable: boolean; past: boolean;
};

export const listScheduledAptitudeTests = () => request<{ tests: ScheduledAptitudeTest[] }>('/cdc-training/aptitude/tests');

export const editScheduledAptitudeTest = (testId: string, draft: Omit<CdcAptitudeTestDraft, 'request_id' | 'description'>) =>
  request<{ id: string; assigned_count: number; batches: string[] }>(`/cdc-training/aptitude/tests/${encodeURIComponent(testId)}`, {
    method: 'PUT', body: JSON.stringify(draft),
  });

export type CdcReadiness = { checked: number; not_in_roster: string[]; no_attempt_yet: Array<{ roll_number: string; name: string; batch: string }> };

export const checkCdcAptitudeReadiness = (pick: { batches: string[]; roll_numbers: string[]; exclude_roll_numbers?: string[] }) =>
  request<CdcReadiness>('/cdc-training/aptitude/readiness', { method: 'POST', body: JSON.stringify(pick) });

export const createCdcAptitudeTest = (draft: CdcAptitudeTestDraft) => request<CreatedCdcAptitudeTest>('/cdc-training/aptitude/tests', {
  method: 'POST',
  body: JSON.stringify(draft),
});

/** Show each student their marks on a scheduled test, or hide them again. */
export const setScheduledResultsPublished = (testId: string, published: boolean) =>
  request<{ id: string; results_published: boolean }>(`/tests/${encodeURIComponent(testId)}/results`, {
    method: 'POST',
    body: JSON.stringify({ published }),
  });

/**
 * Students to add to a published test, or (before anyone starts) its whole new list. `set` names every
 * student who should be on it, picked one by one; anyone left out is taken off unless they have started.
 */
export type AudienceChange = {
  mode: 'keep' | 'add' | 'replace' | 'set';
  academic_year?: string;
  groups?: Pick<StudentCohort, 'department' | 'section'>[];
  roll_numbers?: string[];
  open_registration?: boolean;
};

export type ScheduleEdit = {
  title: string; description: string; scheduled_date: string; start_time: string; end_time: string;
  shuffle_questions: boolean; shuffle_options: boolean; audience: AudienceChange;
  /** For a test on hold: false releases it to students for the saved window. */
  hold?: boolean;
};

/** Change a published test's name, instructions, window, shuffling or students. */
export const editScheduledTest = (testId: string, edit: ScheduleEdit) =>
  request<{ id: string; title: string; assigned_count: number; attempts: number; open_registration?: boolean;
    added?: string[]; removed?: string[] }>(
    `/tests/${encodeURIComponent(testId)}/schedule`, { method: 'PATCH', body: JSON.stringify(edit) });

export type ScheduledQuestion = {
  id: string;
  section: string;
  question_type: 'mcq' | 'fill_blank' | 'scenario' | 'coding' | 'coding_slot' | string;
  question: string;
  options?: string[];
  correct_option?: string;
  accepted_answers?: string[];
  marks: number;
  penalty?: number;
  explanation?: string;
  topic?: string;
  difficulty?: string;
  section_draw?: number | null;
  editable: boolean;
};

export const getScheduledTestQuestions = (testId: string) =>
  request<{ id: string; title: string; attempts: number; questions: ScheduledQuestion[] }>(
    `/tests/${encodeURIComponent(testId)}/questions`);

export type QuestionEdit = {
  id?: string; section: string; question: string; options?: string[]; correct_option?: string;
  accepted_answers?: string[]; marks: string; explanation?: string;
};

/** Replace a published test's questions; refused once a student has started. */
export const saveScheduledTestQuestions = (testId: string, questions: QuestionEdit[]) =>
  request<{ id: string; question_count: number; total_score: number }>(`/tests/${encodeURIComponent(testId)}/questions`, {
    method: 'PUT', body: JSON.stringify({ questions }),
  });

export type ReconductRequest = {
  request_id: string; title: string; description: string; scheduled_date: string; start_time: string; end_time: string;
  shuffle_questions: boolean; shuffle_options: boolean; same_students: boolean; open_registration: boolean;
  academic_year: string; groups: Pick<StudentCohort, 'department' | 'section'>[]; roll_numbers: string[];
};

/** Run a published test again with the same questions in a new window. */
export const reconductTest = (testId: string, request_: ReconductRequest) =>
  request<CreatedScheduledTest>(`/tests/${encodeURIComponent(testId)}/reconduct`, {
    method: 'POST', body: JSON.stringify(request_),
  });

const testPath = (testId: string, rest = '') => `/tests/${encodeURIComponent(testId)}${rest}`;

/** Start a test now; a closed test reopens. Stays open for `windowMinutes` (default: its duration). */
export const openTestNow = (testId: string, windowMinutes?: number) =>
  request<{ id: string; status: 'Live'; starts_at: string; ends_at: string }>(testPath(testId, '/open'), {
    method: 'POST', body: JSON.stringify(windowMinutes ? { window_minutes: windowMinutes } : {}),
  });

/** Stop a test now. A live test closes; an upcoming one is put on hold. */
export const closeTestNow = (testId: string, endAttempts: boolean) =>
  request<{ id: string; status: 'Completed' | 'On Hold'; ended_attempts: number; still_writing: number }>(
    testPath(testId, '/close'), { method: 'POST', body: JSON.stringify({ end_attempts: endAttempts }) });

/** Bring an archived test back: a draft as a draft, a published test on hold. */
export const restoreTest = (testId: string) =>
  request<{ id: string; status: 'Draft' | 'On Hold' }>(testPath(testId, '/restore'), { method: 'POST' });

/** Copy a published test into a new test that stays on hold until started. */
export const duplicateTest = (testId: string, requestId: string, title: string, sameStudents: boolean) =>
  request<CreatedScheduledTest & { status: 'On Hold' }>(testPath(testId, '/duplicate'), {
    method: 'POST', body: JSON.stringify({ request_id: requestId, title, same_students: sameStudents }),
  });

export type ReviewAction = 'clear' | 'cancel' | 'zero';

/** Decide on an attempt flagged for violations: clear the flag, cancel the attempt or mark it zero. */
export const reviewAttempt = (testId: string, sessionId: string, action: ReviewAction, reason: string) =>
  request<{ session_id: string; review: string; status: string }>(
    testPath(testId, `/attempts/${encodeURIComponent(sessionId)}/review`),
    { method: 'POST', body: JSON.stringify({ action, reason }) });

export type TestStudent = {
  /** The id the test stores the student under (a registration key for link tests). */
  key: string;
  roll_number: string;
  name: string;
  email: string;
  registered: boolean;
  academic_year: string;
  department: string;
  section: string;
  status: 'not_started' | 'in_progress' | 'completed' | 'auto_submitted' | 'disqualified';
  attempts: number;
  total_marks: number | null;
  percentage: number | null;
  started_at: string;
  retake_open: boolean;
};

export const listTestStudents = (testId: string) =>
  request<{ id: string; title: string; status: string; max_marks: number; open_registration: boolean; students: TestStudent[] }>(
    testPath(testId, '/students'));

/** A student of the college roster, for picking students one at a time. */
export type RosterStudent = { roll_number: string; name: string; academic_year: string; department: string; section: string };

/** Every student of one academic year, by class. */
export const listYearStudents = (academicYear: string) =>
  request<{ students: RosterStudent[] }>(`/custom-tests/audiences/students?academic_year=${encodeURIComponent(academicYear)}`);

/** Make a test's students exactly the ones picked. Students who have started cannot be left out. */
export const setTestStudents = (testId: string, rollNumbers: string[]) =>
  request<{ added: string[]; removed: string[]; assigned_count: number }>(testPath(testId, '/students'), {
    method: 'PUT', body: JSON.stringify({ roll_numbers: rollNumbers }),
  });

export const removeTestStudents = (testId: string, keys: string[]) =>
  request<{ removed: string[]; kept_started: string[]; assigned_count: number }>(testPath(testId, '/students/remove'), {
    method: 'POST', body: JSON.stringify({ keys }),
  });

export type StudentEdit = { academic_year: string; department: string; section: string; full_name?: string; email?: string };

export const editTestStudent = (testId: string, key: string, edit: StudentEdit) =>
  request<{ key: string }>(testPath(testId, `/students/${encodeURIComponent(key)}`), {
    method: 'PATCH', body: JSON.stringify(edit),
  });

/** Allow one more attempt to a student who has finished (recorded with the reason). */
export const grantRetake = (testId: string, rollNumber: string, reason: string) =>
  request<{ grant_id: string }>(`/api/assessment/admin/tests/${encodeURIComponent(testId)}/retake-grants`, {
    method: 'POST', body: JSON.stringify({ roll_number: rollNumber, reason }),
  });

export const revokeRetake = (testId: string, key: string) =>
  request<{ revoked: boolean }>(testPath(testId, `/students/${encodeURIComponent(key)}/retake`), { method: 'DELETE' });

export type ActivityItem = { actor: string; action: string; detail: Record<string, unknown>; created_at: string };

export const getTestActivity = (testId: string) =>
  request<{ id: string; items: ActivityItem[] }>(testPath(testId, '/activity'));

/** Give everyone who started, or the listed students, a fresh attempt. Old attempts are kept aside. */
export const restartTest = (testId: string, body: { everyone: boolean; roll_numbers: string[] }) =>
  request<{ id: string; restarted: number; in_progress_closed: number }>(`/tests/${encodeURIComponent(testId)}/restart`, {
    method: 'POST', body: JSON.stringify(body),
  });

export type CollegeSection = { name: string; minutes: number; questions: number; marks: number };
export type CollegeBatchPattern = {
  name: string; papers: string[]; sections: CollegeSection[]; questions: number; total_marks: number; minutes: number;
};
export type CollegeTestSummary = {
  id: string; title: string; batch: string; starts_at: string; ends_at: string; window: string;
  student_count: number; registered: number; past: boolean;
};
export type CollegeStudent = { roll_number: string; name: string };
export type CreatedCollegeTest = {
  id: string; title: string; batch: string; papers: string[]; student_count: number; question_count: number;
  total_marks: number; duration_minutes: number; sections: CollegeSection[];
};

export const getCollegeTests = () =>
  request<{ college: string; batches: CollegeBatchPattern[]; tests: CollegeTestSummary[] }>('/college-tests');

export const createCollegeTest = (draft: {
  request_id: string; batch: string; title: string; scheduled_date: string; start_time: string; end_time: string;
  students: CollegeStudent[];
}) => request<CreatedCollegeTest>('/college-tests', { method: 'POST', body: JSON.stringify(draft) });

export const addCollegeTestStudents = (testId: string, students: CollegeStudent[]) =>
  request<{ added: string[]; student_count: number }>(`/college-tests/${encodeURIComponent(testId)}/students`, {
    method: 'POST', body: JSON.stringify({ students }),
  });
