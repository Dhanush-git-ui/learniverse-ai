/** Shapes returned by /api/readiness (backend/modules/readiness). A null score means "not evaluated", never zero. */

export type Level = 'above' | 'close' | 'below' | 'not_evaluated';
export type CheckedBy = 'server' | 'practice' | 'ai' | 'staff';

export interface SkillSource { kind: string; label: string; score: number; detail: string; checked_by: CheckedBy }

export interface SkillScore {
  key: string;
  label: string;
  score: number | null;
  sources: SkillSource[];
  weak_topics: { topic: string; accuracy: number; questions: number }[];
  pending: number;
}

export interface Parameter { key: string; label: string; weight: number; skills: string[]; score: number | null }

export interface NextStep { skill: string; label: string; title: string; why: string; path: string; weak_topics: string[] }

export interface Criterion {
  skill: string;
  label: string;
  required: number;
  weight: number;
  score: number | null;
  gap: number | null;
  level: Level;
}

export interface Eligibility { min_cgpa: number | null; max_backlogs: number | null; branches: string[]; notes: string }

export interface CompanyReadiness {
  slug: string;
  name: string;
  type: 'service' | 'product';
  verified: boolean;
  source: string;
  process: string;
  links: string[];
  eligibility: Eligibility;
  score: number | null;
  status: string;
  complete: boolean;
  missing: string[];
  meets_all: boolean;
  criteria: Criterion[];
  change: number | null;
  steps: NextStep[];
}

export interface ReadinessView {
  overall: { score: number | null; classification: string | null; coverage: number; parameters: Parameter[] };
  change: { since: string; previous: number; points: number; settings_changed: boolean } | null;
  skills: SkillScore[];
  companies: CompanyReadiness[];
  target: string | null;
  next_steps: NextStep[];
  settings_version: number;
  calculated_at: string;
}

export interface HistoryPoint {
  day: string;
  version: number;
  overall: number | null;
  coverage: number;
  skills: Record<string, number | null>;
  companies: Record<string, number | null>;
}

export interface ReadinessHistory {
  points: HistoryPoint[];
  tests: { test_id: string; title: string; percentage: number; ended_at: string }[];
  unreleased_tests: number;
}

export interface InterviewSummary {
  criteria: { key: string; label: string; ai: number | null; staff: number | null }[];
  ai_count: number;
  staff_count: number;
  staff_notes: { notes: string; created_at: string }[];
}

export type EvidenceKind = 'project' | 'experience' | 'resume';
export type EvidenceStatus = 'pending' | 'verified' | 'rejected';

export interface EvidenceItem {
  evidence_id: string;
  kind: EvidenceKind;
  title: string;
  description: string;
  link: string;
  status: EvidenceStatus;
  score: number | null;
  feedback: string;
  created_at: string;
}

export interface EvidenceInput { kind: EvidenceKind; title: string; description: string; link: string }

export interface ReviewItem extends EvidenceItem { student_key: string; name: string; roll_number: string; branch: string }

export interface ClassStudent {
  key: string;
  roll_number: string;
  name: string;
  branch: string;
  year: string;
  section: string;
  overall: number | null;
  classification: string | null;
  coverage: number;
  skills: Record<string, number | null>;
  companies: Record<string, { score: number | null; status: string; complete: boolean; meets_all: boolean }>;
  target: string | null;
  current_settings: boolean;
  calculated_on: string | null;
}

export interface ClassReadiness {
  students: ClassStudent[];
  pending_reviews: number;
  settings_version: number;
  last_calculated: string | null;
  skills: { key: string; label: string }[];
  companies: { slug: string; name: string }[];
  classes: string[];
}

export interface AdminStudentReadiness {
  student: { key: string; roll_number: string; name: string; branch: string; year: string; section: string };
  view: ReadinessView;
  history: ReadinessHistory;
  evidence: EvidenceItem[];
  interviews: InterviewSummary;
}

export interface CompanySettings {
  slug: string;
  name: string;
  type: 'service' | 'product';
  active: boolean;
  verified: boolean;
  source: string;
  process: string;
  links: string[];
  benchmarks: Record<string, { required: number; weight: number }>;
  eligibility: Eligibility;
}

export interface ReadinessSettings { weights: Record<string, number>; companies: CompanySettings[] }

export interface SettingsResponse {
  version_id: number;
  settings: ReadinessSettings;
  versions: { version_id: number; note: string; created_by: string; created_at: string }[];
  parameters: { key: string; label: string }[];
  benchmark_skills: { key: string; label: string }[];
}
