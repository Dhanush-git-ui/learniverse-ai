import { authorizedFetch, clearAuthSession, getAuthHeaders, getAuthToken, hasAuthSession, logoutAuthSession } from '@/utils/apiAuth';
import { linkCandidate } from '@/utils/linkCandidate';
import { examRuleLines } from '@/utils/examRules';
import { confirmDiscardAssessmentDraft } from '@/utils/adminAssessment';
import React, { useState, useEffect, useRef } from 'react';
import { ShieldAlert, Monitor, Video, Maximize2, CheckCircle2, XCircle, ChevronLeft, ChevronRight, Bookmark, RotateCcw, AlertTriangle, Send, Play, Upload, Star, Sparkles, X, Building2, Users, Calendar, Clock, Plus, Search, RefreshCw, FileText, Check, Lock, Unlock, Eye, ArrowRight, ExternalLink, Download, Filter, Code2, MessageSquare, Award, Trophy, Radio, Activity, BarChart2, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Editor from '@monaco-editor/react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { runAndEvaluate } from '@/services/codeExecutionService';
import { PieChart, Pie, Cell, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar } from 'recharts';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import AdminAssessmentHub from './AdminAssessmentHub';
import { TOP_100_QUESTION_COUNT } from '@/data/top100Data';
import {
  getProctorToken, hasExtendedDisplay, lockAssessmentTab, readProctorEvents, storeProctorEvents,
  type ProctorEvent,
} from '@/utils/assessmentProctoring';
import {
  assessmentClockOffset, assessmentCountdown, formatAssessmentSchedule, publishedStatus,
  PublishedAssessment, useAssessmentClock,
} from '@/utils/scheduledAssessment';

type AdminSync = { status: 'Connecting' | 'Live' | 'Polling' | 'Stale'; updatedAt?: number };
const initialAdminSync: AdminSync = { status: 'Connecting' };

function hasAdminSession() {
  try {
    if (!hasAuthSession()) return false;
    const user = JSON.parse(localStorage.getItem('learniverse_student') || localStorage.getItem('learniverse_user') || '{}');
    return user.is_admin === true || user.role === 'admin';
  } catch {
    return false;
  }
}

const examFullscreenOptions: FullscreenOptions & { keyboardLock: 'browser' } = {
  navigationUI: 'hide',
  keyboardLock: 'browser',
};

type CodingSubmissions = Record<string, {
  code?: string;
  language?: string;
}>;
type GradedCoding = Record<string, { code: string; language: string }>;

interface AssessmentDraft {
  answers: Record<string, string>;
  coding_submissions: CodingSubmissions;
}

interface AssessmentResult {
  assessment_status: 'completed' | 'disqualified' | 'auto_submitted';
  violation_count: number;
  score: Record<string, number>;
  report: Record<string, unknown>[];
}

interface ActiveAttempt {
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

function readAttemptStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeAttemptStorage(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The server remains the source of truth when browser storage is unavailable.
  }
}

interface Question {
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

// ─── Chart auto-generation helpers ────────────────────────────────────────────

type ChartType = 'pie' | 'bar' | 'line' | null;

const PIE_COLORS = ['#4553C8', '#36794D', '#E7B923', '#D2432B', '#4553C8', '#8b5cf6', '#D2432B'];

/** Detect if a question text describes a chart, and what kind */
const detectChartType = (text: string): ChartType => {
  const lower = text.toLowerCase();
  if (/pie\s*chart|donut\s*chart|pie\s*graph/.test(lower)) return 'pie';
  if (/bar\s*(chart|graph)|histogram|column\s*chart/.test(lower)) return 'bar';
  if (/line\s*(chart|graph)|trend\s*(chart|graph)|time\s*series/.test(lower)) return 'line';
  return null;
};

interface ChartDataPoint { name: string; value: number; }

/** Attempt to extract { name, value } data points from a question string.
 *  Looks for patterns like "Category: 30%", "Category - 45", "Category = 12", etc.
 */
const extractChartData = (text: string): ChartDataPoint[] => {
  const results: ChartDataPoint[] = [];
  // Pattern 1: "Label: 35%" or "Label: 35"
  const pattern1 = /([A-Za-z][A-Za-z\s]{0,25}?)[\s:–\-=]+(\d+(?:\.\d+)?)\s*%?/g;
  let m: RegExpExecArray | null;
  while ((m = pattern1.exec(text)) !== null) {
    const name = m[1].trim();
    const value = parseFloat(m[2]);
    if (name.length > 1 && value > 0 && !results.find(r => r.name === name)) {
      results.push({ name, value });
    }
  }
  // Deduplicate and cap at 8 entries
  return results.slice(0, 8);
};

interface AutoChartProps { questionText: string; }

const AutoChart = ({ questionText }: AutoChartProps) => {
  const chartType = detectChartType(questionText);
  const data = extractChartData(questionText);
  if (!chartType || data.length < 2) return null;

  return (
    <div className="my-4 bg-slate-950 border border-slate-800 rounded-2xl p-4">
      <p className="text-[9px] uppercase tracking-wider text-slate-500 font-mono mb-3">Auto-generated chart</p>
      <ResponsiveContainer width="100%" height={220}>
        {chartType === 'pie' ? (
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
              {data.map((_, idx) => <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />)}
            </Pie>
            <Tooltip />
          </PieChart>
        ) : chartType === 'bar' ? (
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#2A2823" />
            <XAxis dataKey="name" tick={{ fill: '#8F8778', fontSize: 11 }} />
            <YAxis tick={{ fill: '#8F8778', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#1B1A17', border: '1px solid #2A2823', borderRadius: 8 }} />
            <Bar dataKey="value" fill="#4553C8" radius={[4, 4, 0, 0]} />
          </BarChart>
        ) : (
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#2A2823" />
            <XAxis dataKey="name" tick={{ fill: '#8F8778', fontSize: 11 }} />
            <YAxis tick={{ fill: '#8F8778', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#1B1A17', border: '1px solid #2A2823', borderRadius: 8 }} />
            <Line type="monotone" dataKey="value" stroke="#36794D" strokeWidth={2} dot={{ fill: '#36794D' }} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
};

// ─── Pictorial / case-based question image renderer ───────────────────────────

interface QuestionImageProps {
  question: Question & { case_image?: string; diagram_url?: string; image_url?: string; question_type?: string; };
}
const QuestionImage = ({ question }: QuestionImageProps) => {
  const imgUrl = question.case_image || question.diagram_url || question.image_url;
  const isCaseBased = question.question_type === 'case_based' ||
    /\bcase\b.*\bfollowing\b|\brefer.*\bfigure\b|\bdiagram\b|\bshown.*\bbelow\b/i.test(question.question);

  if (imgUrl) {
    return (
      <div className="my-3 rounded-2xl overflow-hidden border border-slate-700 bg-slate-950 text-center">
        <img src={imgUrl} alt="Question diagram" className="max-h-64 mx-auto object-contain p-2" />
      </div>
    );
  }
  if (isCaseBased) {
    return (
      <div className="my-3 rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 p-4 text-center text-slate-500 text-xs font-mono">
        Refer to the diagram / case data described in the question text above.
      </div>
    );
  }
  return null;
};

// ─── Local score calculator (enables instant result page) ─────────────────────

const computeLocalScore = (
  qs: Question[],
  answersMap: Record<string, string>,
  codingSubmissionsMap: Record<string, { passed_cases: number; total_cases: number }>,
): { aptitude: number; verbal: number; comp_fundamentals: number; coding: number; total: number; percentage: number } => {
  let aptitude = 0, verbal = 0, comp_fundamentals = 0, coding = 0;
  let totalMarks = 0;
  let maxPossibleMarks = 0;

  qs.forEach(q => {
    const qMarks = q.marks || 1;
    maxPossibleMarks += qMarks;

    if (q.category === 'Coding') {
      const sub = codingSubmissionsMap[q.id];
      if (sub && sub.passed_cases === sub.total_cases && sub.total_cases > 0) {
        coding += qMarks;
        totalMarks += qMarks;
      }
    } else if (q.category === 'Real-World Scenarios' || q.question_type === 'scenario') {
      const userAns = (answersMap[q.id] || '').trim();
      const wordCount = userAns.split(/\s+/).filter(Boolean).length;
      if (wordCount >= 25) {
        totalMarks += qMarks;
      } else if (wordCount > 0) {
        totalMarks += Math.round(qMarks * 0.5);
      }
    } else {
      const userAns = answersMap[q.id] || '';
      const correctOpt = (q as any).correct_option || '';
      if (userAns && userAns === correctOpt) {
        if (q.category === 'Aptitude') aptitude++;
        else if (q.category === 'Verbal') verbal++;
        else if (q.category === 'Computer_Fundamentals') comp_fundamentals++;
        totalMarks += qMarks;
      }
    }
  });

  const percentage = maxPossibleMarks > 0 ? Math.min(100, Math.round((totalMarks / maxPossibleMarks) * 100)) : 0;
  return { aptitude, verbal, comp_fundamentals, coding, total: totalMarks, percentage };
};

// ─── Coding submit state per question ─────────────────────────────────────────

// Helper to dynamically extract parameter names from the first example input
const getParamsFromExample = (inputStr: string): string[] => {
  if (!inputStr) return ['nums'];
  const matches = Array.from(inputStr.matchAll(/(\w+)\s*=/g));
  if (matches.length > 0) {
    return matches.map(m => m[1]);
  }
  return ['nums'];
};

// Helper to generate default templates
const getDefaultCodeTemplate = (q: Question, lang: string): string => {
  if (q.server_graded) {
    return `${lang === 'python' ? '#' : '//'} Read from standard input and print your answer.\n`;
  }
  const params = getParamsFromExample(q.examples?.[0]?.input || '');
  const paramStr = params.join(', ');
  const title = q.topic || 'Solution';

  if (lang === 'python') {
    return `# Solution for ${title}\ndef solve(${paramStr}):\n    # Write your solution here\n    pass`;
  } else if (lang === 'cpp') {
    const cppParams = params.map(param => {
      if (param.toLowerCase().includes('target') || param === 'k' || param === 'val') return `int ${param}`;
      if (param.toLowerCase().includes('head')) return `ListNode* ${param}`;
      return `vector<int>& ${param}`;
    }).join(', ');
    const cppReturnType = title.toLowerCase().includes('cycle') ? 'bool' : title.toLowerCase().includes('sum') ? 'int' : 'vector<int>';
    return `// Solution for ${title}\n#include <iostream>\n#include <vector>\nusing namespace std;\n\n${cppReturnType} solve(${cppParams}) {\n    // Write your solution here\n    return ${params[0] || 'nums'};\n}`;
  } else if (lang === 'java') {
    const javaParams = params.map(param => {
      if (param.toLowerCase().includes('target') || param === 'k' || param === 'val') return `int ${param}`;
      if (param.toLowerCase().includes('head')) return `ListNode ${param}`;
      return `int[] ${param}`;
    }).join(', ');
    const javaReturnType = title.toLowerCase().includes('cycle') ? 'boolean' : title.toLowerCase().includes('sum') ? 'int' : 'int[]';
    return `// Solution for ${title}\nimport java.util.*;\nclass Solution {\n    public ${javaReturnType} solve(${javaParams}) {\n        // Write your solution here\n        return ${params[0] || 'nums'};\n    }\n}`;
  } else {
    return `// Solution for ${title}\nfunction solve(${paramStr}) {\n    // Write your solution here\n    return ${params[0] || 'nums'};\n}`;
  }
};

export default function PlacementAssessment() {
  const trainerTestId = new URLSearchParams(window.location.search).get('trainerTestId');
  const isUploadedAssessment = Boolean(trainerTestId?.startsWith('scheduled-'));
  const [guest] = useState(() => linkCandidate(trainerTestId));
  const [publishedTest, setPublishedTest] = useState<PublishedAssessment | null>(null);
  const [publishedClockOffset, setPublishedClockOffset] = useState(0);
  const publishedNow = useAssessmentClock(Boolean(publishedTest?.starts_at), publishedClockOffset);
  const scheduledStatus = publishedTest ? publishedStatus(publishedTest, publishedNow) : null;
  const monitorLinkId = new URLSearchParams(window.location.search).get('monitorTestId');
  const [step, setStep] = useState<'landing' | 'instructions' | 'system_check' | 'camera_check' | 'fullscreen_gate' | 'test' | 'score'>('landing');
  const [violations, setViolations] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [proctorMessage, setProctorMessage] = useState('');
  const [resumingExam, setResumingExam] = useState(false);
  const pausedRef = useRef(false);
  const focusInterruptionRef = useRef(false);
  const cameraInterruptedRef = useRef(false);
  const noCameraRef = useRef(false);
  const [noCamera, setNoCamera] = useState(false);
  const [cameraFailed, setCameraFailed] = useState(false);
  const displayInterruptedRef = useRef(false);
  const proctorTokenRef = useRef('');
  const releaseTabLockRef = useRef<(() => void) | null>(null);
  const pendingProctorEventsRef = useRef<ProctorEvent[]>([]);
  const sendingProctorEventsRef = useRef<Promise<boolean> | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [activeTestId, setActiveTestId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  // Test State
  const [activeSection, setActiveSection] = useState<'Aptitude' | 'Verbal' | 'Computer_Fundamentals' | 'Coding'>('Aptitude');
  const [currentIdx, setCurrentIdx] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, string>>({}); // { question_id: option_or_code }
  const [markedForReview, setMarkedForReview] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [timeLeft, setTimeLeft] = useState(0);
  const [deadlineMs, setDeadlineMs] = useState<number | null>(null);
  const timeExpired = deadlineMs !== null && timeLeft === 0;
  // Tests with a timer on each section: only the section whose time is running can be opened.
  const [sectionClock, setSectionClock] = useState<{ name: string; closesAt: number }[]>([]);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [sectionLeft, setSectionLeft] = useState(0);
  const openSection = sectionClock[sectionIndex]?.name;
  const beforeLastSection = sectionIndex < sectionClock.length - 1;
  const [draftMessage, setDraftMessage] = useState('Changes will be saved during the exam.');
  const [assessmentStatus, setAssessmentStatus] = useState<AssessmentResult['assessment_status'] | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [showSubmitModal, setShowSubmitModal] = useState<boolean>(false);
  // Finishing a timed section early (only when every question in it is answered).
  const [showFinishSection, setShowFinishSection] = useState(false);
  const [finishingSection, setFinishingSection] = useState(false);
  const [finishSectionError, setFinishSectionError] = useState('');
  const [timeSpent, setTimeSpent] = useState<Record<string, number>>({});
  
  // Coding Editor state
  const [selectedLang, setSelectedLang] = useState<string>('python');
  const [compilationResult, setCompilationResult] = useState<any>(null);
  const [runningCode, setRunningCode] = useState<boolean>(false);
  const [submittingCode, setSubmittingCode] = useState<boolean>(false);
  const [codingSubmissions, setCodingSubmissions] = useState<CodingSubmissions>({});
  const [gradedCoding, setGradedCoding] = useState<GradedCoding>({});
  
  // Final Results
  const [resultsData, setResultsData] = useState<any>(null);
  const [model, setModel] = useState<any>(null);
  const [reportData, setReportData] = useState<any[]>([]);
  const [proctorWarning, setProctorWarning] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  useEffect(() => () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    releaseTabLockRef.current?.();
  }, []);

  // [FIX] Restore camera stream to newly mounted video element when step transitions
  useEffect(() => {
    if (streamRef.current && videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [step]);

  // Candidate Registration State & Validation
  const [assignedRole, setAssignedRole] = useState<string | null>(null);

  const [studentName, setStudentName] = useState<string>('');
  const [studentNameError, setStudentNameError] = useState<string | null>(null);
  const [rollNumber, setRollNumber] = useState<string>('');
  const [rollNumberError, setRollNumberError] = useState<string | null>(null);
  const [branch, setBranch] = useState<string>('CSE');
  const [isCandidateVerified, setIsCandidateVerified] = useState<boolean>(false);
  const [showCandidateLogin, setShowCandidateLogin] = useState(false);
  const candidateLookupRef = useRef<AbortController | null>(null);
  useEffect(() => () => candidateLookupRef.current?.abort(), []);

  // Candidate Assessment Feedback Form State
  const [showFeedbackModal, setShowFeedbackModal] = useState<boolean>(false);
  const [feedbackRating, setFeedbackRating] = useState<number>(0);
  const [feedbackHoverRating, setFeedbackHoverRating] = useState<number>(0);
  const [feedbackComments, setFeedbackComments] = useState<string>('');
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState<boolean>(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState<boolean>(false);

  const handleFeedbackSubmit = async () => {
    if (feedbackRating === 0) return;
    setIsSubmittingFeedback(true);
    try {
      await authorizedFetch('/api/assessment/feedback', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          attempt_id: attemptId || 'session_local',
          roll_number: rollNumber || 'CANDIDATE',
          student_name: studentName || 'Candidate',
          rating: feedbackRating,
          comments: feedbackComments.trim()
        })
      });
    } catch (_) {
      // Graceful fallback
    } finally {
      setIsSubmittingFeedback(false);
      setFeedbackSubmitted(true);
      try {
        localStorage.setItem(`assessment_feedback_${attemptId || rollNumber}`, JSON.stringify({
          rating: feedbackRating,
          comments: feedbackComments.trim(),
          date: new Date().toISOString()
        }));
      } catch (_) {
        // Feedback is already submitted; local persistence is best-effort.
      }
    }
  };


    // Derived state: Extract unique categories dynamically from loaded questions
  const availableCategories = Array.from(new Set(questions.map(q => q.category))).filter(Boolean);
  const activeCat = openSection || (availableCategories.includes(activeSection as any) ? activeSection : (availableCategories[0] || 'DevOps'));
  const activeQs = questions.filter(q => q.category === activeCat);
  const currentQuestion = activeQs[currentIdx] || activeQs[0] || questions[0];
  const codingReceipt = currentQuestion ? gradedCoding[currentQuestion.id] : undefined;
  const hasGradedCoding = questions.some(question => question.server_graded);
  const answeredCount = questions.filter(question => question.server_graded
    ? Boolean(gradedCoding[question.id])
    : Boolean(answers[question.id]?.trim())
  ).length;
  const aptitudeQs = questions.filter(q => q.category === 'Aptitude');
  const verbalQs = questions.filter(q => q.category === 'Verbal');
  const compQs = questions.filter(q => q.category === 'Computer_Fundamentals');



  // Extract company badges from question metadata
  const getQuestionCompanyTags = (q?: Question): string[] => {
    if (!q) return ["TCS", "Infosys", "Wipro"];
    const list: string[] = [];
    const knownCompanies = ["TCS", "Infosys", "Wipro", "Accenture", "Capgemini", "Cognizant", "HCL", "Deloitte", "IBM", "Tech Mahindra", "Genpact", "Amazon"];

    const addIfValid = (val: any) => {
      if (!val) return;
      if (Array.isArray(val)) {
        val.forEach((item: any) => {
          if (typeof item === 'string' && knownCompanies.includes(item) && !list.includes(item)) {
            list.push(item);
          }
        });
      } else if (typeof val === 'string') {
        if (knownCompanies.includes(val) && !list.includes(val)) {
          list.push(val);
        } else {
          try {
            addIfValid(JSON.parse(val));
          } catch (_) {
            // Ignore malformed legacy company tags and continue with other values.
          }
        }
      }
    };

    addIfValid(q.company_tags);
    addIfValid(q.companyTags);
    addIfValid(q.tags);

    if (list.length === 0) {
      const defaults = ["TCS", "Infosys", "Wipro"];
      const hash = q.id ? (q.id.charCodeAt(0) + (q.id.charCodeAt(q.id.length - 1) || 0)) % defaults.length : 0;
      return [defaults[hash], defaults[(hash + 1) % defaults.length]];
    }
    return list;
  };

  // Helper to render inline code backticks `code` nicely
  const renderFormattedInline = (text: string) => {
    if (!text) return null;
    const parts = text.split(/(`[^`]+`)/g);
    return parts.map((part, i) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code key={i} className="bg-slate-900 text-blue-300 font-mono text-xs px-1.5 py-0.5 rounded-md border border-slate-800 font-semibold mx-0.5 shadow-sm">
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });
  };

  // Render structured sections for coding problem statements (Problem Statement, Constraints, Input/Output Format)
  const renderCodingProblemStatement = (rawText: string) => {
    if (!rawText) return null;

    if (rawText.includes('###')) {
      const sections: { title: string; content: string }[] = [];
      const parts = rawText.split(/(###\s*[^\n#]+)/g);
      
      let currentTitle = "Problem Statement";
      let currentContent = "";

      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim();
        if (!p) continue;
        if (p.startsWith('###')) {
          if (currentContent.trim()) {
            sections.push({ title: currentTitle, content: currentContent.trim() });
          }
          currentTitle = p.replace(/^###\s*/, '').trim();
          currentContent = "";
        } else {
          currentContent += (currentContent ? "\n" : "") + p;
        }
      }
      if (currentContent.trim()) {
        sections.push({ title: currentTitle, content: currentContent.trim() });
      }

      return (
        <div className="space-y-4">
          {sections.map((sec, idx) => {
            const lowerTitle = sec.title.toLowerCase();

            if (lowerTitle.includes("constraint")) {
              const lines = sec.content.split('\n').map(l => l.trim()).filter(Boolean);
              return (
                <div key={idx} className="bg-amber-950/20 border border-amber-500/30 rounded-2xl p-4 space-y-2">
                  <div className="flex items-center gap-2 text-amber-400 font-mono font-bold text-xs uppercase tracking-wider">
                    <ShieldAlert className="w-4 h-4 text-amber-400" />
                    <span>Constraints</span>
                  </div>
                  <ul className="space-y-1.5 font-mono text-xs text-amber-200/90 pl-1">
                    {lines.map((line, lIdx) => (
                      <li key={lIdx} className="flex items-start gap-2">
                        <span className="text-amber-400 select-none">•</span>
                        <span>{renderFormattedInline(line.replace(/^-\s*/, ''))}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            }

            if (lowerTitle.includes("input format")) {
              return (
                <div key={idx} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-400 font-mono font-bold text-xs uppercase tracking-wider">
                    <span>Input Format</span>
                  </div>
                  <div className="text-slate-300 text-xs leading-relaxed font-sans">
                    {renderFormattedInline(sec.content)}
                  </div>
                </div>
              );
            }

            if (lowerTitle.includes("output format")) {
              return (
                <div key={idx} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center gap-2 text-emerald-400 font-mono font-bold text-xs uppercase tracking-wider">
                    <span>Output Format</span>
                  </div>
                  <div className="text-slate-300 text-xs leading-relaxed font-sans">
                    {renderFormattedInline(sec.content)}
                  </div>
                </div>
              );
            }

            return (
              <div key={idx} className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
                <h3 className="font-extrabold text-base md:text-lg text-white flex items-center gap-2">
                  {sec.title}
                </h3>
                <div className="text-slate-200 text-sm md:text-base leading-relaxed space-y-2 font-sans select-text">
                  {sec.content.split('\n\n').map((para, pIdx) => (
                    <p key={pIdx}>{renderFormattedInline(para)}</p>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    return (
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
        <div className="text-slate-200 text-sm md:text-base leading-relaxed font-sans select-text">
          {renderFormattedInline(rawText)}
        </div>
      </div>
    );
  };

  // Render formatted code blocks inside question stems (e.g. CS Fundamentals output prediction)
  const renderQuestionStem = (stemText: string) => {
    if (!stemText) return null;
    
    let formattedText = stemText;
    
    // Auto-convert inline code snippets or code blocks enclosed in single backticks
    if (!formattedText.includes('```')) {
      const codePatterns = [
        /`+(void\s+[\s\S]+?)`+/i,
        /`+(int\s+[\s\S]+?)`+/i,
        /`+(def\s+[\s\S]+?)`+/i,
        /`+(class\s+[\s\S]+?)`+/i,
        /`+([\s\S]*?(?:computeLPS|printf|cout|System\.out|struct|#include)[\s\S]*?)`+/i
      ];
      for (const pat of codePatterns) {
        if (pat.test(formattedText)) {
          formattedText = formattedText.replace(pat, (_match, codeContent) => {
            const prettyCode = codeContent
              .replace(/;\s*/g, ';\n')
              .replace(/\{\s*/g, '{\n  ')
              .replace(/\}\s*/g, '\n}\n');
            return `\n\`\`\`cpp\n${prettyCode.trim()}\n\`\`\`\n`;
          });
          break;
        }
      }
    }

    if (formattedText.includes('```')) {
      const parts = formattedText.split(/(```[\s\S]*?```)/g);
      return (
        <div className="space-y-3">
          {parts.map((part, idx) => {
            if (part.startsWith('```')) {
              const lines = part.replace(/^```[a-zA-Z]*\n?/, '').replace(/```$/, '').trim();
              return (
                <div key={idx} className="my-3">
                  <div className="flex items-center justify-between bg-slate-900 border-t border-x border-slate-800 px-4 py-1.5 rounded-t-xl text-[11px] font-mono font-bold text-slate-400">
                    <span>CODE SNIPPET</span>
                    <span className="text-emerald-400 font-mono">C / C++</span>
                  </div>
                  <pre className="bg-slate-950 border border-slate-800 p-4 rounded-b-xl font-mono text-sm text-emerald-400 overflow-x-auto leading-relaxed shadow-inner">
                    <code>{lines}</code>
                  </pre>
                </div>
              );
            }
            return part.trim() ? <p key={idx} className="font-extrabold text-lg md:text-xl text-slate-900 whitespace-pre-wrap leading-relaxed">{part.trim()}</p> : null;
          })}
        </div>
      );
    }
    return <p className="font-extrabold text-lg md:text-xl text-slate-900 whitespace-pre-wrap leading-relaxed">{stemText}</p>;
  };


  // Multi-Tenant Admin & Startup Catalog State
  const [mainTab, setMainTab] = useState<'student' | 'admin'>(
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('admin') === 'true' ? 'admin' : 'student'
  );
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(hasAdminSession);
  const [hasUnsavedAdminDraft, setHasUnsavedAdminDraft] = useState(false);
  useEffect(() => {
    const syncSession = () => setIsAdminAuthenticated(hasAdminSession());
    window.addEventListener('storage', syncSession);
    window.addEventListener('learniverse_auth_change', syncSession);
    return () => {
      window.removeEventListener('storage', syncSession);
      window.removeEventListener('learniverse_auth_change', syncSession);
    };
  }, []);

  const canLeaveAdminDraft = () => !hasUnsavedAdminDraft || confirmDiscardAssessmentDraft();
  const endAdminSession = (leaveConsole: boolean) => {
    if (!canLeaveAdminDraft()) return;
    const revocation = logoutAuthSession();
    setIsAdminAuthenticated(false);
    if (leaveConsole) void revocation.then(() => window.location.assign('/'));
  };

  const [catalogSubTab, setCatalogSubTab] = useState<'catalog' | 'builder' | 'live_monitor' | 'students' | 'leaderboard' | 'topin_suite' | 'legacy_builder'>(monitorLinkId ? 'live_monitor' : 'topin_suite');
  const switchAdminTab = (next: typeof catalogSubTab) => {
    if (next === catalogSubTab || !canLeaveAdminDraft()) return false;
    setCatalogSubTab(next);
    return true;
  };
  const [catalogCategory, setCatalogCategory] = useState<'ongoing' | 'upcoming' | 'past'>('ongoing');
  const [catalogData, setCatalogData] = useState<any>(null);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);

  // Real-Time WebSocket and Bulk Assign State
  const [showBulkAssignModal, setShowBulkAssignModal] = useState<boolean>(false);
  const [bulkAssignInput, setBulkAssignInput] = useState<string>('');
  const [bulkAssignLoading, setBulkAssignLoading] = useState<boolean>(false);
  const [bulkAssignResult, setBulkAssignResult] = useState<any>(null);

  // Students Learning History State
  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [studentsTotal, setStudentsTotal] = useState<number>(0);
  const [studentsLoading, setStudentsLoading] = useState<boolean>(false);
  const [studentsError, setStudentsError] = useState(false);
  const studentsRequest = useRef<AbortController | null>(null);
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [studentBranchFilter, setStudentBranchFilter] = useState<string>('');
  const [selectedStudentDetail, setSelectedStudentDetail] = useState<any>(null);
  const [studentDetailLoading, setStudentDetailLoading] = useState<boolean>(false);
  const [studentDetailActiveTab, setStudentDetailActiveTab] = useState<'overview' | 'analytics' | 'mcq' | 'chat' | 'coding' | 'violations'>('overview');
  const [expandedCodingIdx, setExpandedCodingIdx] = useState<number | null>(null);

  useEffect(() => () => studentsRequest.current?.abort(), []);

  const fetchStudents = async (query = studentSearch, branch = studentBranchFilter) => {
    studentsRequest.current?.abort();
    const controller = new AbortController();
    studentsRequest.current = controller;
    setStudentsLoading(true);
    setStudentsError(false);
    try {
      const res = await authorizedFetch(`/api/analytics/admin/students?search=${encodeURIComponent(query)}&branch=${encodeURIComponent(branch)}`, {
        headers: getAuthHeaders(),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Student analytics request failed (${res.status})`);
      const data = await res.json();
      if (controller.signal.aborted) return;
      setStudentsList(data.students);
      setStudentsTotal(data.total);
    } catch {
      if (controller.signal.aborted) return;
      setStudentsList([]);
      setStudentsTotal(0);
      setStudentsError(true);
    } finally {
      if (!controller.signal.aborted) setStudentsLoading(false);
    }
  };

  const openStudentDetail = async (roll: string) => {
    setStudentDetailLoading(true);
    setStudentDetailActiveTab('overview');
    try {
      const res = await authorizedFetch(`/api/analytics/admin/student/${encodeURIComponent(roll)}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setSelectedStudentDetail(data.data);
      }
    } catch (e) {
      console.error('Error fetching student detail:', e);
    } finally {
      setStudentDetailLoading(false);
    }
  };

  const exportStudentsCsv = () => {
    if (!studentsList || studentsList.length === 0) return;
    const headers = ['Roll Number', 'Name', 'Email', 'Branch', 'Topics Explored', 'MCQ Attempted', 'MCQ Accuracy %', 'Coding Solved', 'Top 100 Solved', 'Last Active'];
    const rows = studentsList.map(s => [
      `"${s.roll_number || ''}"`,
      `"${s.name || ''}"`,
      `"${s.email || ''}"`,
      `"${s.branch || ''}"`,
      s.topics_viewed_count || 0,
      s.mcq_total_attempted || 0,
      s.mcq_accuracy_pct || 0,
      s.coding_solved_count || 0,
      s.top100_solved_count || 0,
      `"${s.last_active_at ? new Date(s.last_active_at).toLocaleString() : 'Never'}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `students_learning_analytics_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Live Monitor State
  const [activeMonitorTestId, setActiveMonitorTestId] = useState<string>(monitorLinkId || '');
  const [monitorResponse, setLiveMonitorData] = useState<any>(null);
  const [unavailableMonitor, setUnavailableMonitor] = useState<string | null>(null);
  const liveMonitorUnavailable = unavailableMonitor === activeMonitorTestId;
  const liveMonitorData = !liveMonitorUnavailable && monitorResponse?.test?.id === activeMonitorTestId
    ? monitorResponse
    : null;
  const [liveMonitorLoading, setLiveMonitorLoading] = useState<boolean>(false);
  const [monitorSearch, setMonitorSearch] = useState<string>('');
  const [resettingCandidateRoll, setResettingCandidateRoll] = useState<string | null>(null);

  // Test Builder State
  const [builderCompanyName, setBuilderCompanyName] = useState<string>('TechHash');
  const [builderCompanyLogo, setBuilderCompanyLogo] = useState<string>('');
  const [builderTestName, setBuilderTestName] = useState<string>('');
  const [builderRoleTrack, setBuilderRoleTrack] = useState<string>('Technology & Growth Intern');
  const [builderDuration, setBuilderDuration] = useState<number>(60);
  const [builderPassPct, setBuilderPassPct] = useState<number>(50);
  const [builderStartTime, setBuilderStartTime] = useState<string>(() => new Date().toISOString().slice(0, 16));
  const [builderEndTime, setBuilderEndTime] = useState<string>(() => new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 16));
  const [builderRosterRaw, setBuilderRosterRaw] = useState<string>('');
  const [builderParsedRoster, setBuilderParsedRoster] = useState<any[]>([]);
  const [builderSubmitting, setBuilderSubmitting] = useState<boolean>(false);
  const [builderSuccessMsg, setBuilderSuccessMsg] = useState<string>('');
  const [builderErrorMsg, setBuilderErrorMsg] = useState<string>('');

  // Dynamic Candidate Portal State
  const [candidateLookupResult, setCandidateLookupResult] = useState<any>(null);
  const [lookupLoading, setLookupLoading] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Internet Disconnect Monitor
  const [isOffline, setIsOffline] = useState<boolean>(!navigator.onLine);
  useEffect(() => {
    if (!trainerTestId) return;
    try {
      const storedStudent = JSON.parse(localStorage.getItem('learniverse_student') || localStorage.getItem('learniverse_user') || 'null');
      const roll = storedStudent?.roll_number || storedStudent?.rollNumber || localStorage.getItem('learniverse_roll_number');
      const name = storedStudent?.name || storedStudent?.student_name || localStorage.getItem('learniverse_student_name');
      if (roll) setRollNumber(String(roll));
      if (name) setStudentName(String(name));
      if (storedStudent?.branch || storedStudent?.branch_name) setBranch(storedStudent.branch || storedStudent.branch_name);
    } catch {
      // Candidate can still enter identity manually if local profile data is unavailable.
    }
    authorizedFetch('/api/assessment/published-tests', { headers: getAuthHeaders() })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Could not load this published test.')))
      .then(data => {
        const test = (data.items || []).find((item: PublishedAssessment) => item.test_id === trainerTestId) || null;
        setPublishedTest(test);
        setPublishedClockOffset(assessmentClockOffset(data.server_time));
        if (test?.role_name) setAssignedRole(test.role_name);
        if (!test) setErrorMsg('This test is no longer published. Return to the dashboard and choose an available test.');
      })
      .catch(error => setErrorMsg(error instanceof Error ? error.message : 'Could not load this published test.'));
  }, [trainerTestId]);
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const [catalogSync, setCatalogSync] = useState<AdminSync>(initialAdminSync);
  const [monitorSync, setMonitorSync] = useState<AdminSync>(initialAdminSync);
  const latestCatalogRequest = useRef(0);
  const liveFeedTest = useRef<string | null>(null);
  const latestMonitorRequest = useRef(0);
  const viewingMonitor = catalogSubTab === 'live_monitor' && Boolean(activeMonitorTestId);
  const sync = viewingMonitor ? monitorSync : catalogSync;

  // Fetch Startup Catalog (with silent option for background polling)
  const fetchCatalog = async (silent = false) => {
    const request = ++latestCatalogRequest.current;
    if (!silent) setCatalogLoading(true);
    try {
      const res = await authorizedFetch('/api/assessment/catalog', {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (request !== latestCatalogRequest.current) return;
        setCatalogData(data);
        const firstAvailableDriveId =
          data?.ongoing_tests?.[0]?.id ||
          data?.upcoming_tests?.[0]?.id ||
          data?.past_tests?.[0]?.id ||
          '';
        if (firstAvailableDriveId) {
          setActiveMonitorTestId(current => current || firstAvailableDriveId);
        }
        setCatalogSync({ status: 'Polling', updatedAt: Date.now() });
      } else if (request === latestCatalogRequest.current) {
        setCatalogSync(previous => ({ ...previous, status: 'Stale' }));
      }
    } catch (e) {
      console.error("Failed to fetch assessment catalog:", e);
      if (request === latestCatalogRequest.current) setCatalogSync(previous => ({ ...previous, status: 'Stale' }));
    } finally {
      if (request === latestCatalogRequest.current) setCatalogLoading(false);
    }
  };

  // Fetch a live-monitor snapshot for initial load, manual refresh or polling.
  const fetchLiveMonitor = async (testIdToFetch?: string, silent = false) => {
    const tId = testIdToFetch || activeMonitorTestId;
    if (!tId) return;
    const request = ++latestMonitorRequest.current;
    if (!silent) setLiveMonitorLoading(true);
    try {
      const res = await authorizedFetch(`/api/assessment/admin/tests/${encodeURIComponent(tId)}/live`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (request !== latestMonitorRequest.current || liveFeedTest.current === tId) return;
        setLiveMonitorData(data);
        setUnavailableMonitor(current => current === tId ? null : current);
        setMonitorSync({ status: 'Polling', updatedAt: Date.now() });
      } else {
        if (request !== latestMonitorRequest.current || liveFeedTest.current === tId) return;
        if (res.status === 404) setUnavailableMonitor(tId);
        setMonitorSync(previous => ({ ...previous, status: 'Stale' }));
      }
    } catch (e) {
      console.error("Failed to fetch live monitor:", e);
      if (request === latestMonitorRequest.current && liveFeedTest.current !== tId) {
        setMonitorSync(previous => ({ ...previous, status: 'Stale' }));
      }
    } finally {
      if (request === latestMonitorRequest.current) setLiveMonitorLoading(false);
    }
  };

  // A plain link cannot carry the sign-in token, so fetch the file and save it.
  const downloadResults = async (testId?: string) => {
    const query = testId?.startsWith('scheduled-') ? `?test_id=${encodeURIComponent(testId)}` : '';
    try {
      const res = await authorizedFetch(`/api/assessment/admin/export${query}`, { headers: getAuthHeaders() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(typeof data.detail === 'string' ? data.detail : 'Could not download the results.');
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = query ? 'test_results.csv' : 'placement_assessment_results.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Results download failed:', e);
      alert('Could not download the results. Check your connection and try again.');
    }
  };

  const handleResetCandidate = async (roll: string, sessionId: string) => {
    if (!confirm(`Clear the live monitoring entry for ${roll}? Saved answers and results will be kept.`)) {
      return;
    }
    setResettingCandidateRoll(roll);
    try {
      const res = await authorizedFetch(`/api/assessment/admin/tests/${encodeURIComponent(activeMonitorTestId)}/candidate-reset`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ roll_number: roll, session_id: sessionId })
      });
      if (res.ok) {
        await fetchLiveMonitor(activeMonitorTestId);
      } else {
        const data = await res.json().catch(() => ({}));
        alert(typeof data.detail === 'string' ? data.detail : 'Could not clear the live monitoring entry.');
      }
    } catch (e) {
      console.error("Candidate reset failed:", e);
    } finally {
      setResettingCandidateRoll(null);
    }
  };

  // Bulk Assign candidates by email or roll numbers
  const handleBulkAssign = async () => {
    if (!bulkAssignInput.trim()) {
      alert("Please enter at least one candidate roll number or email.");
      return;
    }
    setBulkAssignLoading(true);
    setBulkAssignResult(null);
    try {
      const identifiers = bulkAssignInput
        .split(/[\n,]+/)
        .map(s => s.trim())
        .filter(Boolean);

      const res = await authorizedFetch(`/api/assessment/admin/tests/${encodeURIComponent(activeMonitorTestId)}/bulk-assign`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          emails_or_rolls: identifiers,
          branch: 'CSE',
          role: 'Technology Intern'
        })
      });
      const data = await res.json();
      if (res.ok) {
        setBulkAssignResult(data);
        fetchLiveMonitor(activeMonitorTestId);
      } else {
        alert(data.detail || "Failed to bulk assign candidates.");
      }
    } catch (e: any) {
      alert(e.message || "Error bulk assigning candidates.");
    } finally {
      setBulkAssignLoading(false);
    }
  };

  // Parse pasted or uploaded CSV roster
  const parseRosterText = (text: string) => {
    setBuilderRosterRaw(text);
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const parsed: any[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Skip header if contains 'name' or 'roll'
      if (i === 0 && (line.toLowerCase().includes('roll') || line.toLowerCase().includes('name'))) {
        continue;
      }
      const parts = line.split(/[,\t]+/).map(p => p.trim());
      if (parts.length >= 2) {
        const [p1, p2, p3, p4] = parts;
        // Determine which is roll and which is name
        const isP1Roll = /^[A-Z0-9]{6,12}$/i.test(p1) && /\d/.test(p1);
        const roll = isP1Roll ? p1.toUpperCase() : p2.toUpperCase();
        const name = isP1Roll ? p2 : p1;
        const email = p3 || `${roll.toLowerCase()}@hitam.org`;
        const branch = p4 || 'CSE';
        if (roll && name) {
          parsed.push({ full_name: name, roll_number: roll, email, branch });
        }
      }
    }
    setBuilderParsedRoster(parsed);
  };

  // Submit test creation
  const handleCreateTestSubmit = async () => {
    if (!builderCompanyName || !builderTestName) {
      setBuilderErrorMsg("Company Name and Test Name are required.");
      return;
    }
    if (builderParsedRoster.length === 0) {
      setBuilderErrorMsg("Please add at least 1 candidate to the roster.");
      return;
    }
    setBuilderSubmitting(true);
    setBuilderErrorMsg('');
    setBuilderSuccessMsg('');
    try {
      const res = await authorizedFetch('/api/assessment/admin/tests', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          company_name: builderCompanyName,
          company_logo: builderCompanyLogo,
          test_name: builderTestName,
          role_track: builderRoleTrack,
          start_time: new Date(builderStartTime).toISOString(),
          end_time: new Date(builderEndTime).toISOString(),
          duration_minutes: builderDuration,
          pass_percentage: builderPassPct,
          roster: builderParsedRoster
        })
      });
      const data = await res.json();
      if (res.ok) {
        setBuilderSuccessMsg(`Drive created successfully! ${data.candidates_count} candidates enrolled.`);
        fetchCatalog();
        setTimeout(() => {
          setCatalogSubTab('catalog');
          setBuilderSuccessMsg('');
        }, 1500);
      } else {
        setBuilderErrorMsg(data.detail || "Failed to create assessment drive.");
      }
    } catch (e: any) {
      setBuilderErrorMsg(e.message || "Network error while creating drive.");
    } finally {
      setBuilderSubmitting(false);
    }
  };

  // Dynamic candidate lookup by Roll Number or Email
  const performCandidateLookup = async (identifier: string) => {
    const clean = identifier.trim();
    if (clean.length < 3) return;
    const headers = getAuthHeaders();
    if (!hasAuthSession()) {
      setLookupError('Sign in with your college account to verify your identity.');
      return;
    }
    candidateLookupRef.current?.abort();
    const controller = new AbortController();
    candidateLookupRef.current = controller;
    setLookupLoading(true);
    setLookupError(null);
    try {
      const options = { headers, signal: controller.signal };
      const encoded = encodeURIComponent(clean);
      const response = await authorizedFetch(`/api/assessment/student-lookup?roll_number=${encoded}`, options);
      if (response.status === 401 || response.status === 403) {
        setLookupError(response.status === 401
          ? 'Sign in again to verify your identity.'
          : 'Use the roll number or email linked to your college account.');
        if (response.status === 401) setShowCandidateLogin(true);
        return;
      }
      if (!response.ok) throw new Error('Candidate verification is unavailable.');
      const { student } = await response.json();
      if (controller.signal.aborted) return;
      if (!student) {
        setLookupError('Your college account was not found in the student roster.');
        return;
      }
      setRollNumber(student.roll_number);
      setRollNumberError(null);
      setAssignedRole(student.role || null);
      setIsCandidateVerified(true);
      const rosterBranch = student.branch?.toLowerCase() || '';
      if (/aiml|ai|ds|csd|csm/.test(rosterBranch)) setBranch('AI_DS');
      else if (rosterBranch.includes('it')) setBranch('IT');
      else if (rosterBranch.includes('ece')) setBranch('ECE');
      else if (rosterBranch.includes('eee')) setBranch('EEE');
      else if (rosterBranch.includes('mech')) setBranch('MECH');
      else if (rosterBranch) setBranch('CSE');

      const assignment = await authorizedFetch(`/api/assessment/lookup-candidate?identifier=${encodeURIComponent(student.roll_number)}`, options);
      if (assignment.ok) {
        const data = await assignment.json();
        if (!controller.signal.aborted && data.found) setCandidateLookupResult(data);
      }
    } catch {
      if (!controller.signal.aborted && candidateLookupRef.current === controller) {
        setLookupError('Candidate lookup is unavailable. Please try again.');
      }
    } finally {
      if (candidateLookupRef.current === controller) {
        candidateLookupRef.current = null;
        setLookupLoading(false);
      }
    }
  };

  // The catalog refreshes independently of the selected monitor.
  useEffect(() => {
    if (mainTab !== 'admin' || !isAdminAuthenticated) return;
    setCatalogSync(initialAdminSync);
    fetchCatalog(false);
    const timer = setInterval(() => fetchCatalog(true), 15000);
    return () => {
      latestCatalogRequest.current += 1;
      clearInterval(timer);
    };
  }, [mainTab, isAdminAuthenticated]);

  useEffect(() => {
    if (mainTab !== 'admin' || !isAdminAuthenticated || catalogSubTab !== 'live_monitor' || !activeMonitorTestId) return;
    const testId = activeMonitorTestId;
    setMonitorSync(initialAdminSync);
    setLiveMonitorData(null);
    void fetchLiveMonitor(testId);
    let ws: WebSocket | null = null;
    let fallbackPoll: ReturnType<typeof setInterval> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        await fetchLiveMonitor(testId, true);
      } finally {
        polling = false;
      }
    };
    const startPolling = () => {
      if (fallbackPoll) return;
      clearTimeout(watchdog);
      liveFeedTest.current = null;
      setMonitorSync(previous => previous.status === 'Live' ? { ...previous, status: 'Stale' } : previous);
      fallbackPoll = setInterval(poll, 3000);
    };
    const expectNextSnapshot = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(startPolling, 15000);
    };

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.port === '8080' ? `${window.location.hostname}:8000` : window.location.host;
      const token = getAuthToken();
      if (!token) throw new Error('Administrator authentication is required for live monitoring.');
      ws = new WebSocket(`${protocol}//${host}/ws/test-monitor/${encodeURIComponent(testId)}`, ['learniverse.admin', `bearer.${token}`]);
      expectNextSnapshot();
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data?.test?.id === testId && data.status === 'success') {
            clearInterval(fallbackPoll);
            fallbackPoll = undefined;
            liveFeedTest.current = testId;
            setLiveMonitorData(data);
            setUnavailableMonitor(current => current === testId ? null : current);
            setMonitorSync({ status: 'Live', updatedAt: Date.now() });
            expectNextSnapshot();
          }
        } catch (error) {
          console.warn('WebSocket parse error:', error);
        }
      };
      ws.onerror = startPolling;
      ws.onclose = startPolling;
    } catch {
      startPolling();
    }

    return () => {
      latestMonitorRequest.current += 1;
      liveFeedTest.current = null;
      clearTimeout(watchdog);
      clearInterval(fallbackPoll);
      if (ws) {
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
          ws.close();
        } catch {
          // The socket may already be closed during component teardown.
        }
      }
    };
  }, [mainTab, isAdminAuthenticated, catalogSubTab, activeMonitorTestId]);

  // Candidate Live Heartbeat while writing the test
  useEffect(() => {
    if (step !== 'test' || !attemptId || !activeTestId) return;
    const sendHeartbeat = () => {
      authorizedFetch('/api/assessment/heartbeat', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          test_id: activeTestId === 'placement_assessment_v1'
            ? candidateLookupResult?.test?.test_id || 'test_techhash_fall_2026'
            : activeTestId,
          roll_number: rollNumber,
          session_id: attemptId,
          current_question: currentIdx + 1,
          proctor_token: proctorTokenRef.current,
        })
      }).catch(() => {});
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 15000);
    return () => clearInterval(interval);
  }, [step, rollNumber, attemptId, activeTestId, currentIdx, violations, candidateLookupResult]);


  const validateRollNumber = (input: string): boolean => {
    const cleaned = input.trim().toUpperCase();
    const pattern = /^(?:[A-Z0-9]{8,12}|(?:LU|GU)[0-9A-F]{32})$/;
    return pattern.test(cleaned);
  };

  const prepareAssessment = () => {
    if (!hasAuthSession()) {
      setShowCandidateLogin(true);
      return;
    }
    if (trainerTestId && scheduledStatus !== 'Live' && scheduledStatus !== 'Ready') return;
    const validRoll = validateRollNumber(rollNumber);
    const validName = Boolean(studentName.trim());
    setRollNumberError(validRoll ? null : 'Enter a valid roll number.');
    setStudentNameError(validName ? null : 'Enter your full name.');
    if (validRoll && validName) {
      setErrorMsg(null);
      setStep('instructions');
    }
  };

  const startingRef = useRef(false);
  const attemptStorageKey = (roll: string) => `learniverse_attempt_${roll}${trainerTestId ? `_${trainerTestId}` : ''}`;
  const requestedAttemptRef = useRef<{ roll: string; id: string; testId: string | null } | null>(null);

  const startAssessmentSession = async () => {
    if (startingRef.current) return;
    const roll = rollNumber.trim().toUpperCase();
    const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
    if (!hasAuthSession()) {
      setErrorMsg('Your sign-in expired. Return to setup to sign in and recover your attempt.');
      return;
    }

    startingRef.current = true;
    setLoadingQuestions(true);
    setErrorMsg(null);
    try {
      const key = attemptStorageKey(roll);
      releaseTabLockRef.current ??= await lockAssessmentTab(key);
      proctorTokenRef.current = getProctorToken(key);
      if (requestedAttemptRef.current?.roll !== roll || requestedAttemptRef.current?.testId !== trainerTestId) {
        requestedAttemptRef.current = {
          roll,
          testId: trainerTestId,
          id: readAttemptStorage(attemptStorageKey(roll)) || crypto.randomUUID(),
        };
      }
      const id = requestedAttemptRef.current.id;
      writeAttemptStorage(attemptStorageKey(roll), id);
      const response = await authorizedFetch('/api/assessment/start', {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          attempt_id: id,
          roll_number: roll,
          student_name: studentName.trim(),
          branch,
          year: '4th Year',
          trainer_test_id: trainerTestId || undefined,
          browser_info: { user_agent: navigator.userAgent },
          proctor_token: proctorTokenRef.current,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error('Your sign-in expired. Return to setup to sign in again.');
      if (!response.ok) throw new Error(data.detail || 'The assessment could not start. Please retry.');
      if (data.result) {
        attemptIdRef.current = data.attempt_id;
        setAttemptId(data.attempt_id);
        showAssessmentResult(data.result);
        return;
      }
      applyAttempt(data, true);
      pausedRef.current = false;
      focusInterruptionRef.current = false;
      cameraInterruptedRef.current = false;
      displayInterruptedRef.current = false;
      setIsPaused(false);
      pendingProctorEventsRef.current = readProctorEvents(data.attempt_id);
      if (pendingProctorEventsRef.current.length) pauseExam('Confirming proctoring events from your previous session.');
      setStep('test');
    } catch (error) {
      releaseTabLockRef.current?.();
      releaseTabLockRef.current = null;
      const errorName = error instanceof Error || error instanceof DOMException ? error.name : '';
      setErrorMsg(errorName === 'TimeoutError' || errorName === 'AbortError'
        ? 'The service did not confirm the start. Retry to continue the same attempt.'
        : error instanceof Error ? error.message : 'The assessment service is unavailable.');
    } finally {
      startingRef.current = false;
      setLoadingQuestions(false);
    }
  };


  // Keyboard navigation & option selection hook
  useEffect(() => {
    if (step !== 'test' || isPaused || isSubmitting) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement)?.isContentEditable ||
        activeEl?.classList.contains('monaco-mouse-cursor-text')
      ) {
        return;
      }

      if (e.key === 'ArrowRight' || (e.altKey && (e.key === 'n' || e.key === 'N'))) {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft' || (e.altKey && (e.key === 'p' || e.key === 'P'))) {
        e.preventDefault();
        handlePrev();
      } else if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        if (currentQuestion) {
          setMarkedForReview(prev => ({ ...prev, [currentQuestion.id]: !prev[currentQuestion.id] }));
        }
      } else if (['1', '2', '3', '4'].includes(e.key) && currentQuestion && currentQuestion.category !== 'Coding') {
        e.preventDefault();
        const optMap: Record<string, string> = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
        setAnswers(prev => ({ ...prev, [currentQuestion.id]: optMap[e.key] }));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [step, isPaused, isSubmitting, currentIdx, activeSection, currentQuestion]);


  // Set current index as visited
  useEffect(() => {
    if (currentQuestion && step === 'test') {
      setVisited((prev) => ({ ...prev, [currentQuestion.id]: true }));
    }
  }, [currentQuestion, step]);

  // Track time spent per question telemetry (seconds)
  const questionStartTimeRef = useRef<number>(Date.now());
  const activeQuestionIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (step !== 'test' || isPaused) return;

    // Record elapsed time for the question the candidate just left
    const prevQId = activeQuestionIdRef.current;
    if (prevQId) {
      const elapsedSec = Math.max(1, Math.round((Date.now() - questionStartTimeRef.current) / 1000));
      setTimeSpent(prev => ({
        ...prev,
        [prevQId]: (prev[prevQId] || 0) + elapsedSec
      }));
    }

    // Reset timestamp for current active question
    questionStartTimeRef.current = Date.now();
    activeQuestionIdRef.current = currentQuestion?.id || null;
  }, [currentQuestion?.id, step, isPaused]);

  // Sync editor template on question or language change
  useEffect(() => {
    if (step === 'test' && currentQuestion?.category === 'Coding') {
      setSelectedLang(codingRef.current[currentQuestion.id]?.language || 'python');
      setCompilationResult(null);
    }
  }, [currentQuestion?.id, step]);

  useEffect(() => {
    if (step === 'test' && currentQuestion?.category === 'Coding' && !currentQuestion.server_graded) {
      const currentCode = answers[currentQuestion.id] || '';
      // Check if currentCode is empty or matches a default template for any language
      const isDefault = !currentCode.trim() || 
        ['python', 'cpp', 'java', 'javascript'].some(lang => {
          const tmpl = getDefaultCodeTemplate(currentQuestion, lang);
          return currentCode.trim() === tmpl.trim();
        });
      
      if (isDefault) {
        const newTemplate = getDefaultCodeTemplate(currentQuestion, selectedLang);
        setAnswers(prev => ({ ...prev, [currentQuestion.id]: newTemplate }));
      }
    }
  }, [currentQuestion?.id, selectedLang, step]);

  // Ready for placement assessment


  function handleNext() {
    if (currentIdx < activeQs.length - 1) {
      setCurrentIdx(currentIdx + 1);
    } else if (!openSection) {
      // Transition to next category in availableCategories
      const currentCatIdx = availableCategories.indexOf(activeCat);
      if (currentCatIdx !== -1 && currentCatIdx < availableCategories.length - 1) {
        const nextCat = availableCategories[currentCatIdx + 1];
        setActiveSection(nextCat as any);
        setCurrentIdx(0);
      }
    }
  }

  function handlePrev() {
    if (currentIdx > 0) {
      setCurrentIdx(currentIdx - 1);
    } else if (!openSection) {
      // Transition to previous category in availableCategories
      const currentCatIdx = availableCategories.indexOf(activeCat);
      if (currentCatIdx > 0) {
        const prevCat = availableCategories[currentCatIdx - 1];
        const prevCatQs = questions.filter(q => q.category === prevCat);
        setActiveSection(prevCat as any);
        setCurrentIdx(Math.max(0, prevCatQs.length - 1));
      }
    }
  }

  const isSubmittingRef = useRef(false);
  const attemptIdRef = useRef(attemptId);
  const questionsRef = useRef(questions);
  const answersRef = useRef(answers);
  const codingRef = useRef(codingSubmissions);
  const languageRef = useRef(selectedLang);
  const draftRevisionRef = useRef(0);
  const savedDraftRef = useRef('');
  const savingDraftRef = useRef<Promise<void> | null>(null);
  const resultReceivedRef = useRef(false);
  const autoSubmitAttemptRef = useRef<string | null>(null);

  useEffect(() => {
    attemptIdRef.current = attemptId;
    questionsRef.current = questions;
    answersRef.current = answers;
    codingRef.current = codingSubmissions;
    languageRef.current = selectedLang;
  }, [attemptId, questions, answers, codingSubmissions, selectedLang]);

  function updateDeadline(snapshot: ActiveAttempt) {
    const durationMs = Date.parse(snapshot.deadline_at) - Date.parse(snapshot.server_time);
    if (!Number.isFinite(durationMs)) throw new Error('The assessment returned an invalid deadline.');
    setDeadlineMs(performance.now() + durationMs);
    setTimeLeft(Math.max(0, Math.ceil(durationMs / 1000)));
    const clock = (snapshot.sections || []).map(item => ({ name: item.name, closesAt: performance.now() + item.closes_in * 1000 }));
    const open = clock.findIndex(item => item.closesAt > performance.now());
    setSectionClock(clock);
    setSectionIndex(open < 0 ? Math.max(0, clock.length - 1) : open);
    setSectionLeft(clock.length ? Math.max(0, Math.ceil((clock[open < 0 ? clock.length - 1 : open].closesAt - performance.now()) / 1000)) : 0);
  }

  function applyAttempt(snapshot: ActiveAttempt, allowLocalDraft: boolean) {
    if (!snapshot.attempt_id || !snapshot.questions?.length) throw new Error('The assessment did not return a valid attempt.');
    updateDeadline(snapshot);
    const id = snapshot.attempt_id;
    const revision = snapshot.draft_revision;
    const serverDraft: AssessmentDraft = {
      answers: snapshot.saved_answers,
      coding_submissions: snapshot.saved_coding_submissions,
    };
    let draft = serverDraft;
    if (allowLocalDraft) {
      try {
        const local = JSON.parse(readAttemptStorage(`draft_answers_${id}`) || 'null');
        if (local?.draft_revision === revision && local.answers && local.coding_submissions) {
          draft = { answers: local.answers, coding_submissions: local.coding_submissions };
        } else if (local && revision === 0 && !Object.keys(serverDraft.answers).length
            && Object.values(local).every(value => typeof value === 'string')) {
          draft = { ...serverDraft, answers: local };
        }
      } catch {
        // A malformed local draft can be recovered from the server snapshot.
      }
    }

    attemptIdRef.current = id;
    questionsRef.current = snapshot.questions;
    answersRef.current = draft.answers;
    codingRef.current = draft.coding_submissions;
    draftRevisionRef.current = revision;
    savedDraftRef.current = JSON.stringify(serverDraft);
    requestedAttemptRef.current = { roll: snapshot.roll_number, id, testId: trainerTestId };
    writeAttemptStorage(attemptStorageKey(snapshot.roll_number), id);
    setAttemptId(id);
    setActiveTestId(snapshot.test_id);
    setRollNumber(snapshot.roll_number);
    setQuestions(snapshot.questions);
    setAnswers(draft.answers);
    setCodingSubmissions(draft.coding_submissions);
    setGradedCoding(snapshot.graded_coding || {});
    const savedLanguage = Object.values(draft.coding_submissions).find(item => item.language)?.language;
    if (savedLanguage) setSelectedLang(savedLanguage);
    setAssignedRole(snapshot.role);
    setViolations(snapshot.violation_count);
    if (snapshot.student_name) setStudentName(snapshot.student_name);
    if (allowLocalDraft) {
      setCurrentIdx(0);
      setActiveSection(snapshot.questions[0].category as typeof activeSection);
      setDraftMessage(draft === serverDraft ? 'Draft recovered from the server.' : 'Local changes are waiting to sync.');
    }
  }

  function showAssessmentResult(result: AssessmentResult) {
    if (resultReceivedRef.current) return;
    resultReceivedRef.current = true;
    setResultsData(result.score);
    setReportData(result.report || []);
    setAssessmentStatus(result.assessment_status);
    setViolations(result.violation_count);
    setSubmissionError(null);
    setStep('score');
    setShowFeedbackModal(true);
    setShowSubmitModal(false);
    if (attemptIdRef.current) {
      writeAttemptStorage(`draft_answers_${attemptIdRef.current}`, null);
      storeProctorEvents(attemptIdRef.current, []);
      writeAttemptStorage(attemptStorageKey(rollNumber.trim().toUpperCase()), null);
      requestedAttemptRef.current = null;
    }
    pendingProctorEventsRef.current = [];
    releaseTabLockRef.current?.();
    releaseTabLockRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }

  function currentDraft(): AssessmentDraft {
    return { answers: answersRef.current, coding_submissions: codingRef.current };
  }

  async function finishSectionEarly() {
    const id = attemptIdRef.current;
    if (!id || !openSection || finishingSection) return;
    setFinishingSection(true);
    setFinishSectionError('');
    try {
      // Let an autosave already on its way finish first, so the revision matches.
      if (savingDraftRef.current) await savingDraftRef.current.catch(() => undefined);
      const draft = currentDraft();
      const response = await authorizedFetch('/api/assessment/finish-section', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          ...draft, attempt_id: id, section: openSection,
          draft_revision: draftRevisionRef.current, proctor_token: proctorTokenRef.current,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not move to the next section. Try again.');
      }
      draftRevisionRef.current = data.draft_revision;
      savedDraftRef.current = JSON.stringify(draft);
      updateDeadline(data);
      setShowFinishSection(false);
    } catch (error) {
      setFinishSectionError(error instanceof Error && error.name !== 'TimeoutError'
        ? error.message
        : 'The server did not answer. Check your connection and try again.');
    } finally {
      setFinishingSection(false);
    }
  }

  function rememberDraft(id: string) {
    writeAttemptStorage(`draft_answers_${id}`, JSON.stringify({
      ...currentDraft(), draft_revision: draftRevisionRef.current,
    }));
  }

  useEffect(() => {
    if (step !== 'test' || !attemptId || resultReceivedRef.current) return;
    const draft = { answers, coding_submissions: codingSubmissions };
    writeAttemptStorage(
      `draft_answers_${attemptId}`,
      JSON.stringify({ ...draft, draft_revision: draftRevisionRef.current }),
    );
    if (JSON.stringify(draft) !== savedDraftRef.current) setDraftMessage('Changes are waiting to sync.');
  }, [step, attemptId, answers, codingSubmissions]);

  async function recoverServerAttempt(id: string, roll: string) {
    const response = await authorizedFetch('/api/assessment/resume', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ user_id: roll, attempt_id: id, proctor_token: proctorTokenRef.current }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || 'Could not recover the assessment. Try again.');
    if (data.result) {
      showAssessmentResult(data.result);
    } else if (data.has_active_session) {
      setGradedCoding(data.graded_coding || {});
      if (data.draft_revision > draftRevisionRef.current) {
        applyAttempt(data, false);
        setDraftMessage('A newer server draft was restored. Review your answers before continuing.');
      } else {
        updateDeadline(data);
      }
    } else {
      throw new Error('The server could not find this attempt.');
    }
  }

  async function saveDraft(id: string, roll: string) {
    if (savingDraftRef.current || isSubmittingRef.current || resultReceivedRef.current || !navigator.onLine) return;
    const draft = currentDraft();
    const fingerprint = JSON.stringify(draft);
    if (fingerprint === savedDraftRef.current) return;
    const request = (async () => {
      try {
        const response = await authorizedFetch('/api/assessment/autosave', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            ...draft, attempt_id: id, draft_revision: draftRevisionRef.current, proctor_token: proctorTokenRef.current,
          }),
        });
        if (resultReceivedRef.current || attemptIdRef.current !== id) return;
        if (response.status === 409) {
          await recoverServerAttempt(id, roll);
          return;
        }
        if (!response.ok) throw new Error('Save was not confirmed');
        const data = await response.json();
        if (resultReceivedRef.current || attemptIdRef.current !== id) return;
        draftRevisionRef.current = data.draft_revision;
        savedDraftRef.current = fingerprint;
        rememberDraft(id);
        setDraftMessage(fingerprint === JSON.stringify(currentDraft()) ? 'Draft saved.' : 'New changes are waiting to sync.');
      } catch {
        if (!resultReceivedRef.current) setDraftMessage('Save not confirmed. Keep this tab open to retry.');
      }
    })();
    savingDraftRef.current = request;
    try {
      await request;
    } finally {
      savingDraftRef.current = null;
    }
  }

  async function submitAssessment(deadlineReached = timeExpired) {
    const id = attemptIdRef.current;
    if (!id || isSubmittingRef.current || resultReceivedRef.current
      || (!deadlineReached && (pausedRef.current || submittingCode))) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setShowSubmitModal(false);
    setSubmissionError(null);
    try {
      const intendedDraft = JSON.stringify(currentDraft());
      await savingDraftRef.current;
      if (!await flushProctorEvents()) throw new Error('Reconnect to confirm the proctoring log before submitting.');
      if (resultReceivedRef.current) return;
      if (pausedRef.current && !deadlineReached) return;
      if (intendedDraft !== JSON.stringify(currentDraft()) && !deadlineReached) {
        throw new Error('Your draft changed while preparing submission. Review your answers and submit again.');
      }
      const { answers: draftAnswers, coding_submissions: draftCoding } = currentDraft();
      const mcqAnswers = { ...draftAnswers };
      const coding = { ...draftCoding };
      for (const question of questionsRef.current) {
        if (question.category === 'Coding') {
          const previous = coding[question.id];
          coding[question.id] = {
            ...previous,
            code: draftAnswers[question.id] ?? previous?.code ?? '',
            language: previous?.language || languageRef.current,
          };
          delete mcqAnswers[question.id];
        }
      }
      const revision = draftRevisionRef.current;
      const proctorToken = proctorTokenRef.current;
      const submission = JSON.stringify({
        attempt_id: id,
        proctor_token: proctorToken,
        draft_revision: revision,
        answers: mcqAnswers,
        coding_submissions: coding,
      });
      const retryDelays = [350, 750, 1500];
      for (let attempt = 0; ; attempt++) {
        if (resultReceivedRef.current || attemptIdRef.current !== id || proctorTokenRef.current !== proctorToken) return;
        if (attempt > 0) {
          if (pausedRef.current && !deadlineReached) return;
          if (revision !== draftRevisionRef.current || (!deadlineReached && intendedDraft !== JSON.stringify(currentDraft()))) {
            throw new Error('Your draft changed. Review your answers before submitting again.');
          }
          if (pendingProctorEventsRef.current.length && !await flushProctorEvents()) {
            throw new Error('Reconnect to confirm the proctoring log before submitting.');
          }
        }
        const response = await authorizedFetch('/api/assessment/submit', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          signal: AbortSignal.timeout(20000),
          body: submission,
        }).catch(() => undefined);
        const data = await response?.json().catch(() => ({})) ?? {};
        if (attemptIdRef.current !== id || resultReceivedRef.current) return;
        if (response?.ok && data.status === 'success') {
          showAssessmentResult(data);
          return;
        }
        if (response?.status === 409) {
          await recoverServerAttempt(id, rollNumber);
          if (!resultReceivedRef.current) throw new Error(data.detail || 'Review the recovered draft and retry submission.');
          return;
        }
        // A timeout, a dropped response, or a gateway failure can occur after commit.
        const outcomeUnknown = !response || response.ok || [502, 504].includes(response.status);
        if (outcomeUnknown) {
          await recoverServerAttempt(id, rollNumber).catch(() => undefined);
          if (resultReceivedRef.current) return;
        }
        const retryable = outcomeUnknown || response?.status === 429 || response?.status === 503;
        if (!retryable || attempt >= retryDelays.length || !navigator.onLine) {
          throw new Error(data.detail || 'Submission could not be confirmed. Your draft is still available. Please retry.');
        }
        const retryAfterMs = Number(response?.headers.get('Retry-After')) * 1000;
        const delay = Math.max(retryDelays[attempt], Math.min(retryAfterMs || 0, 3000));
        await new Promise(resolve => setTimeout(resolve, delay + Math.random() * 150));
      }
    } catch (error) {
      setSubmissionError(error instanceof Error ? error.message : 'Submission could not be confirmed. Please retry.');
      setShowSubmitModal(false);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  const submitAssessmentRef = useRef(submitAssessment);
  const saveDraftRef = useRef(saveDraft);
  const recoverServerAttemptRef = useRef(recoverServerAttempt);
  useEffect(() => {
    submitAssessmentRef.current = submitAssessment;
    saveDraftRef.current = saveDraft;
    recoverServerAttemptRef.current = recoverServerAttempt;
  });

  useEffect(() => {
    if (step !== 'test' || !attemptId || deadlineMs === null) return;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((deadlineMs - performance.now()) / 1000));
      setTimeLeft(remaining);
      if (sectionClock.length) {
        const found = sectionClock.findIndex(item => item.closesAt > performance.now());
        const index = found < 0 ? sectionClock.length - 1 : found;
        setSectionIndex(index);
        setSectionLeft(Math.min(remaining, Math.max(0, Math.ceil((sectionClock[index].closesAt - performance.now()) / 1000))));
      }
      if (remaining === 0 && autoSubmitAttemptRef.current !== attemptId) {
        autoSubmitAttemptRef.current = attemptId;
        if (navigator.onLine) void submitAssessmentRef.current(true);
        else setSubmissionError('Time expired offline. The server will finalize the saved draft when you reconnect.');
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [step, attemptId, deadlineMs, sectionClock]);

  useEffect(() => {
    if (step !== 'test' || !attemptId || !openSection) return;
    // Save the section that just ended before the server stops accepting it.
    setCurrentIdx(0);
    setShowSubmitModal(false);
    void saveDraftRef.current(attemptId, rollNumber);
  }, [openSection]);

  useEffect(() => {
    if (step !== 'test' || !attemptId) return;
    const sync = () => {
      if (!pausedRef.current) void saveDraftRef.current(attemptId, rollNumber);
    };
    const reconnect = () => {
      void flushProctorEvents().then(confirmed => {
        if (confirmed && !resultReceivedRef.current) {
          void recoverServerAttemptRef.current(attemptId, rollNumber)
            .then(sync)
            .catch(() => setDraftMessage('Reconnection could not be confirmed. Your draft will retry.'));
        }
      });
    };
    const timer = setInterval(() => {
      if (pendingProctorEventsRef.current.length) void flushProctorEvents();
      sync();
    }, 5000 + Math.floor(Math.random() * 2000));
    if (pendingProctorEventsRef.current.length) void flushProctorEvents();
    window.addEventListener('online', reconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', reconnect);
    };
  }, [step, attemptId, rollNumber]);

  function pauseExam(message: string) {
    pausedRef.current = true;
    setProctorMessage(message);
    setShowSubmitModal(false);
    setIsPaused(true);
  }

  function flushProctorEvents(): Promise<boolean> {
    if (sendingProctorEventsRef.current) return sendingProctorEventsRef.current;
    const id = attemptIdRef.current;
    if (!id || !pendingProctorEventsRef.current.length || resultReceivedRef.current) return Promise.resolve(true);
    if (!navigator.onLine) return Promise.resolve(false);

    const request = (async () => {
      while (pendingProctorEventsRef.current.length && !resultReceivedRef.current) {
        const event = pendingProctorEventsRef.current[0];
        const response = await authorizedFetch('/api/assessment/log-violation', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          signal: AbortSignal.timeout(10000),
          keepalive: true,
          body: JSON.stringify({ ...event, attempt_id: id, proctor_token: proctorTokenRef.current }),
        });
        if (!response.ok) return false;
        const data = await response.json();
        if (resultReceivedRef.current) return true;
        if (typeof data.violation_count !== 'number') return false;
        pendingProctorEventsRef.current.shift();
        storeProctorEvents(id, pendingProctorEventsRef.current);
        setViolations(count => Math.max(count, data.violation_count));
        if (data.result) showAssessmentResult(data.result);
      }
      return true;
    })().catch(() => false).finally(() => {
      sendingProctorEventsRef.current = null;
    });
    sendingProctorEventsRef.current = request;
    return request;
  }

  function recordViolation(type: string, details: string) {
    const id = attemptIdRef.current;
    if (!id || resultReceivedRef.current) return;
    pauseExam(details);
    // The server finalizes at three violations. Keep the queue bounded even offline.
    if (pendingProctorEventsRef.current.length < 3) {
      pendingProctorEventsRef.current.push({ event_id: crypto.randomUUID(), violation_type: type, details });
      storeProctorEvents(id, pendingProctorEventsRef.current);
    }
    void flushProctorEvents();
  }

  function interruptFocus(type: string, details: string) {
    if (focusInterruptionRef.current) return;
    focusInterruptionRef.current = true;
    recordViolation(type, details);
  }

  function hasLiveCamera() {
    // A candidate with a broken camera continues without one and is flagged for the invigilator.
    if (noCameraRef.current) return true;
    return streamRef.current?.getVideoTracks().some(track => track.readyState === 'live' && track.enabled) ?? false;
  }

  useEffect(() => {
    if (step !== 'test') return;

    const checkFocus = () => {
      if (document.hidden) interruptFocus('tab_switch', 'The assessment tab was hidden.');
      else if (!document.fullscreenElement) interruptFocus('fullscreen_exit', 'The assessment exited fullscreen.');
      else if (!document.hasFocus()) onBlur();
    };
    const onBlur = () => interruptFocus('window_blur', 'The assessment window lost focus.');
    const onLeave = () => interruptFocus('page_exit', 'The assessment page was left or reloaded.');
    const onOffline = () => {
      if (!resultReceivedRef.current) pauseExam('The connection was lost. Reconnect before continuing.');
    };
    const checkDevices = () => {
      if (resultReceivedRef.current) return;
      if (!hasLiveCamera() && !cameraInterruptedRef.current) {
        cameraInterruptedRef.current = true;
        recordViolation('camera_disconnected', 'The proctoring camera disconnected.');
      }
      if (hasExtendedDisplay() && !displayInterruptedRef.current) {
        displayInterruptedRef.current = true;
        recordViolation('dual_screen', 'An extended display was detected. Disconnect it before continuing.');
      }
    };
    checkFocus();
    checkDevices();
    if (!navigator.onLine) onOffline();

    document.addEventListener('visibilitychange', checkFocus);
    document.addEventListener('fullscreenchange', checkFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('popstate', onLeave);
    window.addEventListener('offline', onOffline);
    const deviceCheck = setInterval(checkDevices, 1000);

    return () => {
      document.removeEventListener('visibilitychange', checkFocus);
      document.removeEventListener('fullscreenchange', checkFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('popstate', onLeave);
      window.removeEventListener('offline', onOffline);
      clearInterval(deviceCheck);
    };
  }, [step]);

  // Browser and editor shortcuts that reach the assessment page.
  useEffect(() => {
    if (step !== 'test') return;

    const onKeyDown = (e: KeyboardEvent) => {
      const modifier = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const navigation = ((e.altKey || modifier) && ['tab', 'pageup', 'pagedown'].includes(key))
        || (modifier && /^[1-9wtnrl]$/.test(key))
        || (e.altKey && ['f4', 'arrowleft', 'arrowright'].includes(key)) || ['f5', 'f11'].includes(key);
      const clipboard = (modifier && ['c', 'x', 'v'].includes(key))
        || (key === 'insert' && (e.ctrlKey || e.shiftKey)) || (e.shiftKey && key === 'delete');
      const screenshot = key === 'printscreen' || (e.metaKey && e.shiftKey && ['s', '3', '4', '5'].includes(key));
      const devtools = ['f1', 'f12'].includes(key) || (modifier && key === 'u')
        || (modifier && (e.shiftKey || e.altKey) && ['i', 'j', 'c'].includes(key));
      const exportAttempt = modifier && ['s', 'p'].includes(key);
      if (!navigation && !clipboard && !screenshot && !devtools && !exportAttempt) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (navigation) interruptFocus('tab_switch_attempt', 'A browser navigation shortcut was blocked.');
      else if (screenshot) recordViolation('screenshot_attempt', 'A screen capture shortcut was detected.');
      else if (devtools) recordViolation('devtools_attempt', 'A developer tools shortcut was blocked.');
      else if (clipboard) recordViolation('copy_paste_attempt', 'A clipboard action was blocked.');
      else if (exportAttempt) recordViolation('export_attempt', 'A print or save shortcut was blocked.');
    };

    const blockClipboard = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== 'dragover') recordViolation('copy_paste_attempt', 'A clipboard or drag-and-drop action was blocked.');
    };
    const blockContextMenu = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const blockPointerNavigation = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      interruptFocus('tab_switch_attempt', 'A browser navigation button was blocked.');
    };

    const clipboardEvents = ['copy', 'cut', 'paste', 'dragstart', 'dragover', 'drop'];
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', blockContextMenu, true);
    window.addEventListener('auxclick', blockPointerNavigation, true);
    clipboardEvents.forEach(type => window.addEventListener(type, blockClipboard, true));

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', blockContextMenu, true);
      window.removeEventListener('auxclick', blockPointerNavigation, true);
      clipboardEvents.forEach(type => window.removeEventListener(type, blockClipboard, true));
    };
  }, [step]);

  // Tell the server, and so the admin, that this candidate has no camera. Retried until it is saved.
  useEffect(() => {
    if (step !== 'test' || !noCamera || !attemptId) return;
    let stopped = false;
    let retry: number | undefined;
    const report = async () => {
      const response = await authorizedFetch('/api/assessment/log-violation', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          violation_type: 'no_camera', details: 'Continued without a camera.',
          attempt_id: attemptId, proctor_token: proctorTokenRef.current,
        }),
      }).catch(() => null);
      if (!response?.ok && !stopped) retry = window.setTimeout(report, 5000);
    };
    void report();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
    };
  }, [step, noCamera, attemptId]);

  // 5. AI Face Presence Detector Loop
  useEffect(() => {
    if (step !== 'test' || !videoRef.current) return;

    let isMounted = true;
    let consecutiveMissingCount = 0;
    let detecting = false;

    const detectWebcamFrame = async () => {
      if (isSubmittingRef.current || detecting) return;
      if (pausedRef.current) {
        consecutiveMissingCount = 0;
        return;
      }
      detecting = true;
      const blazefaceGlobal = (window as any).blazeface;

      try {
        let activeFaceModel = model;
        if (!activeFaceModel && blazefaceGlobal) {
          activeFaceModel = await blazefaceGlobal.load();
          if (isMounted) setModel(activeFaceModel);
        }

        if (videoRef.current && videoRef.current.readyState >= 2) {
          // Face presence check
          if (activeFaceModel) {
            const predictions = await activeFaceModel.estimateFaces(videoRef.current, false);
            if (!isMounted || pausedRef.current) return;
            if (predictions.length === 0) {
              consecutiveMissingCount++;
              if (isMounted) setProctorWarning("Face not detected. Align yourself in the camera.");
              if (consecutiveMissingCount >= 5) {
                consecutiveMissingCount = 0;
                recordViolation("face_missing", "Candidate left webcam frame");
              }
            } else {
              consecutiveMissingCount = 0;
              if (isMounted) setProctorWarning(null);
            }
          }
        }
      } catch (err) {
        console.error("AI proctoring detector error:", err);
      } finally {
        detecting = false;
      }
    };

    const checkInterval = setInterval(detectWebcamFrame, 1500);
    return () => {
      isMounted = false;
      clearInterval(checkInterval);
    };
  }, [step, model]);

  // Enable WebRTC Camera stream
  const connectCamera = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = stream;
    if (videoRef.current) videoRef.current.srcObject = stream;
  };

  const startCamera = async () => {
    try {
      await connectCamera();
      setCameraFailed(false);
      setStep('camera_check');
    } catch {
      setCameraFailed(true);
    }
  };

  const continueWithoutCamera = () => {
    noCameraRef.current = true;
    setNoCamera(true);
    setCameraFailed(false);
    setErrorMsg(null);
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const enterFullScreen = async () => {
    if (resumingExam || startingRef.current || resultReceivedRef.current) return;
    if (!navigator.onLine) {
      setErrorMsg('Reconnect to continue your assessment.');
      return;
    }
    if (hasExtendedDisplay()) {
      setErrorMsg('Disconnect the extended display before continuing.');
      return;
    }
    setResumingExam(true);
    setErrorMsg(null);
    try {
      if (!document.fullscreenElement) {
        if (!document.documentElement.requestFullscreen) {
          setErrorMsg('Fullscreen is required. Open the assessment in a browser that supports it.');
          return;
        }
        await document.documentElement.requestFullscreen(examFullscreenOptions);
      }
      if (step === 'test' && !hasLiveCamera()) {
        // Camera permission UI can briefly take browser focus while questions are hidden.
        focusInterruptionRef.current = true;
        try {
          await connectCamera();
        } catch {
          setCameraFailed(true);
          setErrorMsg('Allow access to your camera and try again.');
          return;
        }
      }
      if (!hasLiveCamera()) {
        setErrorMsg('Reconnect your camera before continuing.');
        return;
      }
      if (step === 'fullscreen_gate') {
        if (document.fullscreenElement && !document.hidden && document.hasFocus()) {
          await startAssessmentSession();
        } else {
          setErrorMsg('Keep the assessment tab focused and allow fullscreen, then try again.');
        }
        return;
      }
      if (!await flushProctorEvents()) {
        setErrorMsg('The server could not confirm your proctoring log. Reconnect and try again.');
        return;
      }
      if (resultReceivedRef.current) return;
      if (attemptIdRef.current) {
        try {
          await recoverServerAttempt(attemptIdRef.current, rollNumber);
        } catch (error) {
          setErrorMsg(error instanceof Error ? error.message : 'The assessment could not reconnect. Try again.');
          return;
        }
      }
      if (resultReceivedRef.current) return;
      if (!document.fullscreenElement || document.hidden || !document.hasFocus() || !navigator.onLine
        || !hasLiveCamera() || hasExtendedDisplay() || pendingProctorEventsRef.current.length) {
        setErrorMsg('Keep the assessment tab in focus and check your camera, display, and connection before retrying.');
        return;
      }
      focusInterruptionRef.current = false;
      cameraInterruptedRef.current = false;
      displayInterruptedRef.current = false;
      pausedRef.current = false;
      setIsPaused(false);
    } catch {
      setErrorMsg('Fullscreen was blocked. Allow fullscreen and try again.');
    } finally {
      setResumingExam(false);
    }
  };

  // Helper formatting for timer
  const formatTime = (seconds: number) => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  async function requestAssessmentCode(route: 'run-code' | 'grade-code', questionId: string, code: string, language: string) {
    const response = await authorizedFetch(`/api/assessment/${route}`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      signal: AbortSignal.timeout(route === 'grade-code' ? 85000 : 20000),
      body: JSON.stringify({
        attempt_id: attemptIdRef.current,
        question_id: questionId,
        code,
        language,
        proctor_token: proctorTokenRef.current,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The code request could not be completed.');
    return data;
  }

  const handleRunCode = async () => {
    if (!currentQuestion) return;
    setRunningCode(true);
    setCompilationResult(null);
    try {
      const userCode = answers[currentQuestion.id] || '';
      if (currentQuestion.server_graded) {
        setCompilationResult(await requestAssessmentCode('run-code', currentQuestion.id, userCode, selectedLang));
        return;
      }
      // Retrieve correct examples from question, fallback to mock list
      const rawExamples = (currentQuestion as any).examples || [
        { input: "nums = [2,7,11,15], expected: '[0,1]'" }
      ];
      // Normalize example object keys so output contains expected or output value
      const examples = rawExamples.map((ex: any) => ({
        input: ex.input || "",
        output: ex.expected || ex.output || ""
      }));
      const result = await runAndEvaluate(userCode, selectedLang, examples);
      setCompilationResult(result);
    } catch (e: any) {
      setCompilationResult({ results: [{ actual: e.message || "Execution failed.", expected: '', input: 'Error', passed: false }] });
    } finally {
      setRunningCode(false);
    }
  };

  const handleSubmitCode = async () => {
    if (!currentQuestion?.server_graded || submittingCode || pausedRef.current || isSubmittingRef.current) return;
    const { id: questionId } = currentQuestion;
    const source = { code: answers[questionId] || '', language: selectedLang };
    if (!source.code.trim() || source.code.trim() === getDefaultCodeTemplate(currentQuestion, selectedLang).trim()) {
      setCompilationResult({ raw_output: 'Write your solution before submitting code.' });
      return;
    }
    setSubmittingCode(true);
    setCompilationResult(null);
    try {
      const result = await requestAssessmentCode('grade-code', questionId, source.code, source.language);
      if (result.status !== 'graded') throw new Error('The server did not confirm the code submission.');
      if (resultReceivedRef.current) return;
      setGradedCoding(previous => ({ ...previous, [questionId]: source }));
      setCompilationResult({ raw_output: 'Graded submission saved. This version counts toward your score.' });
    } catch (error) {
      setCompilationResult({ raw_output: error instanceof Error ? error.message : 'Code grading could not be confirmed.' });
    } finally {
      setSubmittingCode(false);
      if (deadlineMs !== null && performance.now() >= deadlineMs && !resultReceivedRef.current) {
        void submitAssessmentRef.current(true);
      }
    }
  };

  const downloadPDFReport = () => {
    if (!resultsData) return;

    import('jspdf').then(({ jsPDF }) => {
      const doc = new jsPDF();
      const pageWidth = doc.internal.pageSize.getWidth();
      const maxWidth = pageWidth - 40; // 20px margin left & right
      let y = 20;

      const checkPageBreak = (neededHeight: number = 10) => {
        if (y + neededHeight > 275) {
          doc.addPage();
          y = 20;
        }
      };

      const printWrapped = (
        text: string, 
        x: number = 20, 
        fontSize: number = 10, 
        fontStyle: 'normal' | 'bold' | 'italic' = 'normal', 
        color: [number, number, number] = [30, 41, 59], 
        lineHeight: number = 5
      ) => {
        if (!text) return;
        doc.setFontSize(fontSize);
        doc.setFont('helvetica', fontStyle);
        doc.setTextColor(...color);
        const textWidth = maxWidth - (x - 20);
        const lines = doc.splitTextToSize(text, textWidth);
        for (let i = 0; i < lines.length; i++) {
          checkPageBreak(lineHeight);
          doc.text(lines[i], x, y);
          y += lineHeight;
        }
      };

      // Header Banner
      doc.setFillColor(15, 23, 42); // slate-900
      doc.rect(0, 0, pageWidth, 42, 'F');
      
      doc.setFontSize(18);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(255, 255, 255);
      doc.text("Learniverse AI Placement Assessment Report", 20, 20);

      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(148, 163, 184);
      doc.text(`Candidate Roll No: ${rollNumber || 'N/A'}   |   Generated: ${new Date().toLocaleString()}`, 20, 32);

      y = 52;

      // Performance Summary Box
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(20, y, maxWidth, 48, 3, 3, 'F');

      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text("Candidate Performance Summary", 26, y + 10);

      doc.setFontSize(9.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(`Aptitude: ${resultsData.aptitude} Marks   |   Verbal: ${resultsData.verbal} Marks`, 26, y + 18);
      doc.text(`Computer Fundamentals: ${resultsData.comp_fundamentals || 0} Marks   |   Coding: ${resultsData.coding} Marks`, 26, y + 25);
      
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(37, 99, 235);
      doc.text(`Total Score: ${resultsData.total} Marks`, 26, y + 33);

      const isDisqualified = assessmentStatus === 'disqualified';
      doc.setTextColor(isDisqualified ? 225 : 16, isDisqualified ? 29 : 185, isDisqualified ? 72 : 129);
      doc.text(`Proctoring Safety Status: ${violations} / 3 Violations Recorded (${isDisqualified ? 'DISQUALIFIED' : 'PASSED CLEARANCE'})`, 26, y + 41);

      y += 58;

      const addSectionHeader = (title: string, color: [number, number, number]) => {
        checkPageBreak(18);
        doc.setFillColor(...color);
        doc.roundedRect(20, y, maxWidth, 8, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(title, 25, y + 5.5);
        y += 14;
      };

      // 1. WHAT WENT WRONG
      const wrongQs = reportData.filter(r => !r.is_correct && r.user_answer !== "" && r.category !== "Coding");
      addSectionHeader(`1. What Went Wrong (${wrongQs.length} Incorrect Questions)`, [225, 29, 72]);

      if (wrongQs.length === 0) {
        printWrapped("No incorrect answers! Outstanding accuracy across non-coding sections.", 25, 9.5, 'italic', [100, 116, 139]);
        y += 4;
      } else {
        wrongQs.forEach((q, i) => {
          checkPageBreak(20);
          printWrapped(`Question ${i + 1} [${q.category} ➜ ${q.topic}]`, 20, 10, 'bold', [225, 29, 72]);
          printWrapped(q.question, 20, 9.5, 'normal', [15, 23, 42]);
          printWrapped(`Your Choice: ${q.user_answer}   |   Correct Answer: ${q.correct_option}`, 25, 9, 'bold', [180, 40, 40]);
          if (q.explanation) {
            printWrapped(`Explanation: ${q.explanation}`, 25, 8.5, 'italic', [71, 85, 105]);
          }
          y += 5;
        });
      }

      y += 6;

      // 2. DID NOT ATTEMPT
      const unattemptedQs = reportData.filter(r => r.user_answer === "" && r.category !== "Coding");
      addSectionHeader(`2. Did Not Attempt (${unattemptedQs.length} Unattempted Questions)`, [217, 119, 6]);

      if (unattemptedQs.length === 0) {
        printWrapped("All non-coding questions were attempted.", 25, 9.5, 'italic', [100, 116, 139]);
        y += 4;
      } else {
        unattemptedQs.forEach((q, i) => {
          checkPageBreak(20);
          printWrapped(`Question ${i + 1} [${q.category} ➜ ${q.topic}]`, 20, 10, 'bold', [217, 119, 6]);
          printWrapped(q.question, 20, 9.5, 'normal', [15, 23, 42]);
          printWrapped(`Correct Answer: ${q.correct_option}`, 25, 9, 'bold', [16, 185, 129]);
          if (q.explanation) {
            printWrapped(`Explanation: ${q.explanation}`, 25, 8.5, 'italic', [71, 85, 105]);
          }
          y += 5;
        });
      }

      y += 6;

      // 3. CORRECT ANSWERS
      const correctQs = reportData.filter(r => r.is_correct && r.category !== "Coding");
      addSectionHeader(`3. Correct Answers (${correctQs.length} Questions)`, [16, 185, 129]);

      if (correctQs.length === 0) {
        printWrapped("No non-coding questions were answered correctly.", 25, 9.5, 'italic', [100, 116, 139]);
        y += 4;
      } else {
        correctQs.forEach((q, i) => {
          checkPageBreak(20);
          printWrapped(`Question ${i + 1} [${q.category} ➜ ${q.topic}]`, 20, 10, 'bold', [16, 185, 129]);
          printWrapped(q.question, 20, 9.5, 'normal', [15, 23, 42]);
          printWrapped(`Your Answer (Correct): ${q.correct_option}`, 25, 9, 'bold', [16, 185, 129]);
          if (q.explanation) {
            printWrapped(`Explanation: ${q.explanation}`, 25, 8.5, 'italic', [71, 85, 105]);
          }
          y += 5;
        });
      }

      y += 6;

      // 4. CODING REVIEWS
      const codingQs = reportData.filter(r => r.category === "Coding");
      addSectionHeader(`4. Coding Challenges & Technical Reviews (${codingQs.length} Problems)`, [79, 70, 229]);

      if (codingQs.length === 0) {
        printWrapped("No coding questions available.", 25, 9.5, 'italic', [100, 116, 139]);
        y += 4;
      } else {
        codingQs.forEach((q, i) => {
          checkPageBreak(30);
          printWrapped(`Coding Challenge ${i + 1}: ${q.topic}`, 20, 10.5, 'bold', [79, 70, 229]);
          printWrapped(`Problem Prompt:`, 20, 9.5, 'bold', [15, 23, 42]);
          printWrapped(q.question, 20, 9, 'normal', [30, 41, 59]);

          if (q.coding_details) {
            printWrapped(`Test Cases Passed: ${q.coding_details.passed_cases} / ${q.coding_details.total_cases}`, 25, 9, 'bold', [37, 99, 235]);
            printWrapped(`Complexity Bounds: Time (${q.coding_details.time_complexity}) | Space (${q.coding_details.space_complexity})`, 25, 9, 'bold', [100, 116, 139]);

            if (q.coding_details.user_code && q.coding_details.user_code.trim()) {
              printWrapped(`Candidate Submitted Solution:`, 25, 9, 'bold', [225, 29, 72]);
              printWrapped(q.coding_details.user_code, 25, 8, 'normal', [120, 40, 40], 4);
            } else {
              printWrapped(`Candidate Submitted Solution: [No Solution Code Submitted]`, 25, 9, 'italic', [148, 163, 184]);
            }

            if (q.coding_details.optimal_code) {
              printWrapped(`Optimal Reference Solution:`, 25, 9, 'bold', [16, 185, 129]);
              printWrapped(q.coding_details.optimal_code, 25, 8, 'normal', [20, 90, 50], 4);
            }
          }

          if (q.explanation) {
            printWrapped(`Optimal Solution Analysis: ${q.explanation}`, 25, 8.5, 'italic', [71, 85, 105]);
          }
          y += 6;
        });
      }

      doc.save(`Learniverse_Placement_Assessment_Report_${rollNumber || 'Candidate'}.pdf`);
    });
  };

  return (
    <div className={`min-h-screen font-sans ${
      mainTab === 'admin'
        ? 'bg-slate-50/70 text-slate-900 p-4 sm:p-6 lg:p-8 flex flex-col'
        : 'bg-white text-black flex flex-col items-center justify-center p-4 sm:p-6 select-none'
    }`}
         onCopy={(e) => { if (mainTab !== 'admin') e.preventDefault(); }}
         onPaste={(e) => { if (mainTab !== 'admin') e.preventDefault(); }}
         onCut={(e) => { if (mainTab !== 'admin') e.preventDefault(); }}
         onContextMenu={(e) => { if (mainTab !== 'admin') e.preventDefault(); }}>
      
      {isOffline && (
        <div className="bg-black text-white font-bold py-2 text-center text-xs w-full z-50 fixed top-0 left-0 shadow-md flex items-center justify-center gap-2 border-b border-slate-800">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          <span>You are offline. Keep this tab open so pending changes can retry when you reconnect.</span>
        </div>
      )}

      {proctorWarning && (
        <div className="bg-rose-600 backdrop-blur-md text-white font-bold py-2.5 text-center text-xs sm:text-sm w-full z-50 fixed top-0 left-0 shadow-lg animate-pulse flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{proctorWarning}</span>
        </div>
      )}
      
      {step === 'landing' && (
        mainTab === 'admin' ? (
          /* Multi-Tenant Startup Admin Hub (Modern Spacious Desktop Layout) */
          !isAdminAuthenticated ? (
            <div className="max-w-md mx-auto my-16 w-full bg-white border border-slate-200/90 p-8 sm:p-10 rounded-3xl shadow-lg text-center space-y-6 animate-fade-in">
              <div className="w-16 h-16 mx-auto rounded-3xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shadow-xs">
                <Lock className="w-8 h-8" />
              </div>
              <div>
                <h2 className="text-2xl font-black text-slate-900 tracking-tight">Startup Admin Console</h2>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed">Use your authorized HITAM Google account to manage assessments and monitor candidates.</p>
              </div>

              <Button type="button" className="w-full" onClick={() => setShowAdminLogin(true)}>
                Sign in with Google
              </Button>
              {showAdminLogin && (
                <HitamLoginModal isOpen onClose={() => setShowAdminLogin(false)} adminOnly />
              )}
            </div>
          ) : (
            <div className="max-w-7xl w-full mx-auto space-y-6 animate-fade-in">
              {/* Executive Admin Header Card */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shadow-xs shrink-0">
                    <Building2 className="w-6 h-6 text-blue-400" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
                        Startup Assessment Hub
                      </h1>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200/80 text-[11px] font-bold text-blue-700">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
                        Admin Console
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                      <span role="status" className="flex items-center gap-1.5 font-medium text-slate-700">
                        <span aria-hidden="true" className={`h-2 w-2 rounded-full ${sync.status === 'Stale' ? 'bg-amber-500' : sync.status === 'Connecting' ? 'bg-slate-400' : 'bg-emerald-500'}`} />
                        {viewingMonitor ? 'Live monitor' : 'Drive catalog'} · {sync.status}
                      </span>
                      {sync.updatedAt !== undefined && (
                        <span>Last synced <time dateTime={new Date(sync.updatedAt).toISOString()}>{new Date(sync.updatedAt).toLocaleTimeString()}</time></span>
                      )}
                      <button
                        onClick={() => {
                          fetchCatalog(false);
                          if (viewingMonitor) fetchLiveMonitor(activeMonitorTestId, false);
                        }}
                        className="hover:text-blue-600 font-semibold transition-colors flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer"
                        title="Refresh real-time data"
                      >
                        ↻ Refresh
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  <button
                    onClick={() => {
                      if (catalogSubTab === 'students') {
                        exportStudentsCsv();
                      } else {
                        downloadResults(catalogSubTab === 'live_monitor' ? activeMonitorTestId : undefined);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-bold text-slate-700 transition-all shadow-2xs cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{catalogSubTab === 'students' ? 'Export Students CSV' : 'Export CSV'}</span>
                  </button>
                  <a href="/" className="inline-flex items-center rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                    Back to Learniverse
                  </a>
                  <button
                    type="button"
                    onClick={() => endAdminSession(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-semibold text-slate-700 transition-all shadow-2xs cursor-pointer"
                    title="Lock console"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Lock</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => endAdminSession(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all shadow-2xs cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>

              {/* Metric Summary KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200/90 p-5 rounded-2xl shadow-xs hover:border-slate-300 transition-colors">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Registered Companies</span>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-2xl font-black text-slate-900">{catalogData?.counts?.companies ?? 0}</span>
                    <span className="text-xs text-slate-400 font-medium">Tenants</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200/90 p-5 rounded-2xl shadow-xs hover:border-blue-300 transition-colors">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">Ongoing Live Drives</span>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-2xl font-black text-slate-900 flex items-center gap-2">
                      <span>{catalogData?.counts?.ongoing ?? 0}</span>
                      {Number(catalogData?.counts?.ongoing || 0) > 0 && <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />}
                    </span>
                    <span className="text-xs text-blue-600 font-semibold bg-blue-50 px-2 py-0.5 rounded-full">{Number(catalogData?.counts?.ongoing || 0) > 0 ? 'Active' : '0 Active'}</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200/90 p-5 rounded-2xl shadow-xs hover:border-slate-300 transition-colors">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Upcoming Drives</span>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-2xl font-black text-slate-900">{catalogData?.counts?.upcoming || 0}</span>
                    <span className="text-xs text-slate-400 font-medium">Scheduled</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200/90 p-5 rounded-2xl shadow-xs hover:border-slate-300 transition-colors">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Past Drives</span>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-2xl font-black text-slate-900">{catalogData?.counts?.past || 0}</span>
                    <span className="text-xs text-slate-400 font-medium">Archived</span>
                  </div>
                </div>
              </div>

              {/* Segmented Navigation Tab Bar */}
              <div className="bg-white border border-slate-200/90 p-2 rounded-2xl shadow-xs flex items-center gap-1.5 overflow-x-auto">
                <button
                  onClick={() => switchAdminTab('topin_suite')}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                    catalogSubTab === 'topin_suite' || catalogSubTab === 'builder'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Assessment Hub</span>
                </button>
                <button
                  onClick={() => switchAdminTab('catalog')}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                    catalogSubTab === 'catalog'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Building2 className="w-4 h-4" />
                  <span>Drive Catalog</span>
                </button>
                <button
                  onClick={() => switchAdminTab('live_monitor')}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                    catalogSubTab === 'live_monitor'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Radio className="w-4 h-4" />
                  <span>Live Command Center</span>
                  {viewingMonitor && monitorSync.status === 'Live' && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" />}
                </button>
                <button
                  onClick={() => {
                    if (switchAdminTab('students')) fetchStudents();
                  }}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                    catalogSubTab === 'students'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Students Analytics</span>
                </button>
                <button
                  onClick={() => {
                    if (switchAdminTab('leaderboard') && studentsList.length === 0) fetchStudents();
                  }}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                    catalogSubTab === 'leaderboard'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Trophy className="w-4 h-4 text-amber-400" />
                  <span>Leaderboard</span>
                </button>
              </div>

              {/* SubTabs Active Content View Container */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-xs">
                {/* SubTab 1: Drive Catalog */}
                {catalogSubTab === 'catalog' && (
                  <div className="space-y-4 animate-fade-in">
                    {/* Filter Pills */}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setCatalogCategory('ongoing')}
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-all ${
                          catalogCategory === 'ongoing'
                            ? 'bg-black text-white border-black font-extrabold shadow-xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        ⚡ Ongoing (Live Drives)
                      </button>
                      <button
                        onClick={() => setCatalogCategory('upcoming')}
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-all ${
                          catalogCategory === 'upcoming'
                            ? 'bg-black text-white border-black font-extrabold shadow-xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Upcoming Drives
                      </button>
                      <button
                        onClick={() => setCatalogCategory('past')}
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-all ${
                          catalogCategory === 'past'
                            ? 'bg-black text-white border-black font-extrabold shadow-xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Past Drives & Archives
                      </button>
                    </div>

                    {/* Catalog Grid */}
                    {catalogLoading ? (
                      <div className="p-12 text-center text-slate-500 text-xs font-mono">Loading drive catalog...</div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {((catalogCategory === 'ongoing'
                          ? catalogData?.ongoing_tests
                          : catalogCategory === 'upcoming'
                          ? catalogData?.upcoming_tests
                          : catalogData?.past_tests) || []).map((t: any) => (
                          <div key={t.id} className="bg-white border border-slate-200 hover:border-blue-400 p-5 rounded-2xl shadow-sm hover:shadow-md transition-all space-y-3.5">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3">
                                {t.company_logo ? (
                                  <img src={t.company_logo} alt={t.company_name} className="w-10 h-10 rounded-xl object-cover border border-slate-200 shadow-xs" />
                                ) : (
                                  <div className="w-10 h-10 rounded-xl bg-black text-white font-black flex items-center justify-center text-sm shadow-xs border border-slate-800">
                                    {(t.company_name || 'CO').slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div>
                                  <h3 className="font-extrabold text-sm text-slate-900">{t.test_name}</h3>
                                  <p className="text-xs font-medium text-slate-500">{t.company_name}</p>
                                </div>
                              </div>
                              <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                                t.computed_status === 'ongoing'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : t.computed_status === 'upcoming'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-slate-100 text-slate-600'
                              }`}>
                                {t.computed_status === 'ongoing' ? '● LIVE' : t.computed_status}
                              </span>
                            </div>

                            <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-center">
                              <div>
                                <span className="text-[10px] text-slate-500 block">Enrolled</span>
                                <span className="font-bold text-xs text-slate-900">{t.total_candidates || 0}</span>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Writing</span>
                                <span className="font-bold text-xs text-blue-600">{t.in_progress_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 block">Completed</span>
                                <span className="font-bold text-xs text-emerald-600">{t.completed_count || 0}</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono pt-1">
                              <span className="flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                                {t.duration_minutes || 60} mins
                              </span>
                              <span>Track: <strong className="text-slate-700">{t.role_track}</strong></span>
                            </div>

                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                              <button
                                onClick={() => {
                                  setActiveMonitorTestId(t.id);
                                  setCatalogSubTab('live_monitor');
                                }}
                                className="flex-1 bg-black hover:bg-slate-800 text-white text-xs font-bold py-2 rounded-xl transition-all shadow-xs flex items-center justify-center gap-1.5 border border-black"
                              >
                                <span>Monitor Live</span>
                              </button>
                              <button
                                onClick={() => downloadResults(t.id)}
                                className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl transition-all"
                                title="Download results"
                              >
                                CSV
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* SubTab 2: Live Command Center */}
                {catalogSubTab === 'live_monitor' && (
                  <div className="space-y-4 animate-fade-in">
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <span className="text-xs font-bold text-slate-600 whitespace-nowrap">Active Drive:</span>
                        <select
                          value={activeMonitorTestId}
                          onChange={(e) => {
                            setActiveMonitorTestId(e.target.value);
                          }}
                          className="bg-white border border-slate-300 text-xs font-bold px-3 py-2 rounded-xl text-slate-900 outline-none cursor-pointer shadow-xs"
                        >
                          {!activeMonitorTestId && (
                            <option value="">No assessment drives available</option>
                          )}
                          {activeMonitorTestId.startsWith('scheduled-') && (
                            <option value={activeMonitorTestId}>{liveMonitorData?.test?.test_name || 'Uploaded assessment'}</option>
                          )}
                          
                          <optgroup label="Ongoing Drives">
                            {(catalogData?.ongoing_tests || []).map((t: any) => (
                              <option key={t.id} value={t.id}>{t.test_name}</option>
                            ))}
                          </optgroup>
                          
                          <optgroup label="Past / Previous Tests">
                            {(catalogData?.past_tests || []).map((t: any) => (
                              <option key={t.id} value={t.id}>{t.test_name}</option>
                            ))}
                          </optgroup>

                          <optgroup label="Upcoming Drives">
                            {(catalogData?.upcoming_tests || []).map((t: any) => (
                              <option key={t.id} value={t.id}>{t.test_name}</option>
                            ))}
                          </optgroup>
                        </select>
                      </div>

                      <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                        <input
                          type="text"
                          value={monitorSearch}
                          onChange={(e) => setMonitorSearch(e.target.value)}
                          placeholder="Search candidate name or roll..."
                          className="bg-white border border-slate-300 text-xs px-3 py-2 rounded-xl text-slate-900 placeholder:text-slate-400 w-full sm:w-56 outline-none focus:ring-2 focus:ring-blue-100 shadow-xs"
                        />
                        <button
                          onClick={() => fetchLiveMonitor(activeMonitorTestId)}
                          disabled={liveMonitorLoading}
                          className="bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold px-3 py-2 rounded-xl border border-slate-300 transition-all flex items-center gap-1 shadow-xs"
                          title="Refresh Live Data"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${liveMonitorLoading ? 'animate-spin' : ''}`} />
                        </button>
                        {!activeMonitorTestId.startsWith('scheduled-') && <button
                          onClick={() => {
                            setShowBulkAssignModal(true);
                            setBulkAssignResult(null);
                            setBulkAssignInput('');
                          }}
                          className="bg-black hover:bg-slate-800 text-white text-xs font-bold px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 shadow-sm border border-black shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Bulk Assign</span>
                        </button>}
                      </div>
                    </div>

                    {!activeMonitorTestId && (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                        No assessment drive selected. Create or select a drive from Catalog to monitor candidates.
                      </p>
                    )}
                    {liveMonitorUnavailable && (
                      <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                        Assessment drive not found. Select a different drive.
                      </p>
                    )}
                    <div hidden={liveMonitorUnavailable || !activeMonitorTestId} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                      <div className="p-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between text-xs font-bold">
                        <span className="text-slate-700">Enrolled Candidates ({liveMonitorData?.metrics?.total_registered || 0})</span>
                        <div className="flex items-center gap-3">
                          <span className="text-blue-600 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                            Writing: {liveMonitorData?.metrics?.in_progress || 0}
                          </span>
                          <span className="text-emerald-600">Completed: {liveMonitorData?.metrics?.completed || 0}</span>
                          <span className="text-slate-400">Not Started: {liveMonitorData?.metrics?.not_started || 0}</span>
                        </div>
                      </div>

                      <div className="overflow-x-auto max-h-[420px]">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead className="bg-slate-50 text-slate-500 uppercase font-mono font-bold text-[10px] tracking-wider border-b border-slate-200 sticky top-0">
                            <tr>
                              <th className="p-3">Roll Number</th>
                              <th className="p-3">Candidate</th>
                              <th className="p-3">Branch</th>
                              <th className="p-3">Status</th>
                              <th className="p-3">Progress / Score</th>
                              <th className="p-3">Violations</th>
                              <th className="p-3 text-right">Emergency Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-mono">
                            {[
                              ...(liveMonitorData?.in_progress || []),
                              ...(liveMonitorData?.completed || []),
                              ...(liveMonitorData?.not_started || [])
                            ]
                              .filter((c: any) => {
                                if (!monitorSearch) return true;
                                const s = monitorSearch.toLowerCase();
                                return (c.roll_number || '').toLowerCase().includes(s) || (c.full_name || '').toLowerCase().includes(s);
                              })
                              .map((c: any) => (
                                <tr key={c.roll_number} className="hover:bg-slate-50 transition-colors">
                                  <td className="p-3 font-bold text-blue-600">{c.roll_number}</td>
                                  <td className="p-3 font-sans font-semibold text-slate-800">{c.full_name}</td>
                                  <td className="p-3 text-slate-500">{c.branch || 'CSE'}</td>
                                  <td className="p-3">
                                    {c.status === 'IN_PROGRESS' ? (
                                      <span className="bg-white text-blue-700 border border-blue-400 px-2 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 w-fit shadow-xs">
                                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" /> WRITING
                                      </span>
                                    ) : ['COMPLETED', 'AUTO_SUBMITTED', 'DISQUALIFIED'].includes(c.status) ? (
                                      <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-bold text-[10px]">
                                        {c.status.replace('_', ' ')}
                                      </span>
                                    ) : (
                                      <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full font-bold text-[10px]">
                                        NOT STARTED
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-3 font-sans">
                                    {['COMPLETED', 'AUTO_SUBMITTED', 'DISQUALIFIED'].includes(c.status) ? (
                                      <>
                                        <span className="font-bold text-slate-900">{c.total_marks} / {c.max_marks} ({c.percentage}%)</span>
                                        {c.mcq_marks !== undefined && (
                                          <span className="block text-[11px] text-slate-500">MCQ {c.mcq_marks} · Coding {c.coding_marks}</span>
                                        )}
                                      </>
                                    ) : c.status === 'IN_PROGRESS' ? (
                                      <span className="text-blue-600 font-medium">Question {c.current_question || 1}</span>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="p-3">
                                    <span className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                                      (c.violations || 0) > 2 ? 'bg-rose-100 text-rose-700' : 'text-slate-600'
                                    }`}>
                                      {c.violations || 0}
                                    </span>
                                    {c.no_camera && (
                                      <span className="ml-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">NO CAMERA</span>
                                    )}
                                  </td>
                                  <td className="p-3 text-right">
                                    {c.status === 'IN_PROGRESS' && c.session_id && !activeMonitorTestId.startsWith('scheduled-') && (
                                      <button
                                        onClick={() => handleResetCandidate(c.roll_number, c.session_id)}
                                        disabled={resettingCandidateRoll === c.roll_number}
                                        className="bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-600 text-[10px] font-bold px-2.5 py-1 rounded-lg border border-slate-200 transition-all shadow-2xs"
                                      >
                                        {resettingCandidateRoll === c.roll_number ? 'Clearing...' : 'Clear Live Session'}
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}

                {/* SubTab 3: Topin Modern Assessment Hub & Builder */}
                {(catalogSubTab === 'topin_suite' || catalogSubTab === 'builder') && (
                  <div className="animate-fade-in">
                    <AdminAssessmentHub hideNavbar onDraftDirtyChange={setHasUnsavedAdminDraft} />
                  </div>
                )}

                {/* Legacy Builder (Archived) */}
                {catalogSubTab === 'legacy_builder' && (
                  <div className="space-y-4 bg-slate-50 border border-slate-200 p-6 rounded-2xl shadow-sm animate-fade-in">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900">Create New Assessment Drive</h3>
                      <p className="text-xs text-slate-500">Configure company drive, assign role questions, set start/end window, and enroll student roster.</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Company / Startup Name</label>
                        <input
                          type="text"
                          value={builderCompanyName}
                          onChange={(e) => setBuilderCompanyName(e.target.value)}
                          placeholder="e.g. TeccHash, Fixly, InnovateLabs"
                          className="w-full bg-white border border-slate-300 text-xs px-3.5 py-2.5 rounded-xl text-slate-900 outline-none focus:ring-2 focus:ring-blue-100 shadow-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Test Title</label>
                        <input
                          type="text"
                          value={builderTestName}
                          onChange={(e) => setBuilderTestName(e.target.value)}
                          placeholder="e.g. Technology & Growth Intern Screening 2026"
                          className="w-full bg-white border border-slate-300 text-xs px-3.5 py-2.5 rounded-xl text-slate-900 outline-none focus:ring-2 focus:ring-blue-100 shadow-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Assessment Track / Role</label>
                        <select
                          value={builderRoleTrack}
                          onChange={(e) => setBuilderRoleTrack(e.target.value)}
                          className="w-full bg-white border border-slate-300 text-xs font-semibold px-3 py-2.5 rounded-xl text-slate-800 outline-none cursor-pointer shadow-xs"
                        >
                          <option value="Technology & Growth Intern">Technology & Growth Intern</option>
                          <option value="AI Engineer Intern">AI Engineer Intern</option>
                          <option value="Backend & Full Stack Intern">⚙️ Backend & Full Stack Intern</option>
                          <option value="Mobile App Developer Intern">Mobile App Developer Intern</option>
                          <option value="DevOps Intern">DevOps Intern</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Duration (Minutes)</label>
                        <input
                          type="number"
                          value={builderDuration}
                          onChange={(e) => setBuilderDuration(Number(e.target.value))}
                          className="w-full bg-white border border-slate-300 text-xs px-3.5 py-2.5 rounded-xl text-slate-900 outline-none shadow-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Pass Benchmark (%)</label>
                        <input
                          type="number"
                          value={builderPassPct}
                          onChange={(e) => setBuilderPassPct(Number(e.target.value))}
                          className="w-full bg-white border border-slate-300 text-xs px-3.5 py-2.5 rounded-xl text-slate-900 outline-none shadow-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Drive Start Window</label>
                        <input
                          type="datetime-local"
                          value={builderStartTime}
                          onChange={(e) => setBuilderStartTime(e.target.value)}
                          className="w-full bg-white border border-slate-300 text-xs px-3.5 py-2.5 rounded-xl text-slate-900 outline-none shadow-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Drive End Window</label>
                        <input
                          type="datetime-local"
                          value={builderEndTime}
                          onChange={(e) => setBuilderEndTime(e.target.value)}
                          className="w-full bg-white border border-slate-300 text-xs px-3.5 py-2.5 rounded-xl text-slate-900 outline-none shadow-xs"
                        />
                      </div>
                    </div>

                    {/* Candidate Roster Uploader */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-bold text-slate-700">
                          Candidate Roster (CSV / Tabular / Paste)
                        </label>
                        <span className="text-[11px] font-bold text-blue-600">
                          {builderParsedRoster.length} Candidates Enrolled
                        </span>
                      </div>
                      <textarea
                        rows={4}
                        value={builderRosterRaw}
                        onChange={(e) => parseRosterText(e.target.value)}
                        placeholder="Full name, roll number, college email, branch. Enter one candidate per line."
                        className="w-full bg-white border border-slate-300 text-xs p-3 rounded-xl text-slate-900 font-mono outline-none focus:ring-2 focus:ring-blue-100 shadow-xs"
                      />
                    </div>

                    {builderErrorMsg && (
                      <p className="text-xs font-bold text-rose-500">{builderErrorMsg}</p>
                    )}
                    {builderSuccessMsg && (
                      <p className="text-xs font-bold text-emerald-600">{builderSuccessMsg}</p>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        onClick={() => setCatalogSubTab('catalog')}
                        className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold px-4 py-2.5 rounded-xl transition-all"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleCreateTestSubmit}
                        disabled={builderSubmitting}
                        className="bg-black hover:bg-slate-800 text-white text-xs font-bold px-6 py-2.5 rounded-xl transition-all border border-black shadow-sm"
                      >
                        {builderSubmitting ? 'Creating Drive...' : 'Publish & Enroll Drive'}
                      </button>
                    </div>
                  </div>
                )}

                {(catalogSubTab === 'students' || catalogSubTab === 'leaderboard') && studentsError && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                    <span>Student analytics could not be loaded.</span>
                    <button
                      type="button"
                      className="rounded-lg border border-amber-400 px-3 py-1.5 font-semibold hover:bg-amber-100"
                      onClick={() => fetchStudents()}
                    >
                      Retry
                    </button>
                  </div>
                )}

                {/* SubTab 4: All Students Analytics & Learning History */}
                {catalogSubTab === 'students' && !studentsError && (
                  <div className="space-y-6 animate-fade-in">
                    {/* Header & Search Toolbar */}
                    <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h2 className="text-lg font-black text-slate-900 tracking-tight flex items-center gap-2">
                          <Users className="w-5 h-5 text-blue-600" />
                          <span>Student Learning & Assessment Records</span>
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Cross-platform portfolio synced from Neon DB: topics viewed, Socratic chat, MCQs, coding challenges & placement test scores.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {/* Search Input */}
                        <div className="relative min-w-[240px]">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            placeholder="Search by Roll, Name or Email..."
                            value={studentSearch}
                            onChange={(e) => {
                              setStudentSearch(e.target.value);
                              fetchStudents(e.target.value, studentBranchFilter);
                            }}
                            className="w-full bg-slate-50 border border-slate-200 text-xs pl-9 pr-3 py-2 rounded-xl text-slate-900 outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-400 transition-all"
                          />
                        </div>

                        {/* Branch Filter */}
                        <div className="flex items-center gap-1.5">
                          <Filter className="w-3.5 h-3.5 text-slate-400" />
                          <select
                            value={studentBranchFilter}
                            onChange={(e) => {
                              setStudentBranchFilter(e.target.value);
                              fetchStudents(studentSearch, e.target.value);
                            }}
                            className="bg-slate-50 border border-slate-200 text-xs px-3 py-2 rounded-xl text-slate-800 font-semibold outline-none focus:ring-2 focus:ring-blue-100"
                          >
                            <option value="">All Branches</option>
                            <option value="CSM">CSM (AI & ML)</option>
                            <option value="CSE">CSE</option>
                            <option value="CSD">CSD (Data Science)</option>
                            <option value="ECE">ECE</option>
                            <option value="EEE">EEE</option>
                            <option value="MECH">MECH</option>
                          </select>
                        </div>

                        {/* Refresh Button */}
                        <button
                          onClick={() => fetchStudents(studentSearch, studentBranchFilter)}
                          disabled={studentsLoading}
                          className="p-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl text-slate-700 transition-all"
                          title="Refresh Student Roster"
                        >
                          <RefreshCw className={`w-4 h-4 ${studentsLoading ? 'animate-spin text-blue-600' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {/* Quick Stats Header Cards */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Enrolled Students</span>
                        <div className="text-2xl font-black text-slate-900 mt-1">{studentsTotal}</div>
                        <span className="text-[11px] text-blue-600 font-semibold">Active Profiles in DB</span>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Showing in View</span>
                        <div className="text-2xl font-black text-slate-900 mt-1">{studentsList.length}</div>
                        <span className="text-[11px] text-slate-500 font-medium">Filtered Candidates</span>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Avg MCQ Accuracy</span>
                        <div className="text-2xl font-black text-emerald-600 mt-1">
                          {studentsList.length > 0
                            ? Math.round(
                                studentsList.reduce((acc, s) => acc + (Number(s.mcq_accuracy_pct) || 0), 0) /
                                (studentsList.filter(s => (s.mcq_total_attempted || 0) > 0).length || 1)
                              )
                            : 0}%
                        </div>
                        <span className="text-[11px] text-emerald-600 font-medium">Classroom Benchmark</span>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Coding Solutions Logged</span>
                        <div className="text-2xl font-black text-blue-600 mt-1">
                          {studentsList.reduce((acc, s) => acc + (Number(s.coding_solved_count) || 0), 0)}
                        </div>
                        <span className="text-[11px] text-blue-600 font-medium">Challenges Solved</span>
                      </div>
                    </div>

                    {/* Students Table */}
                    <div className="bg-white border border-slate-200 rounded-3xl shadow-xs overflow-hidden">
                      {studentsLoading ? (
                        <div className="py-20 text-center">
                          <RefreshCw className="w-8 h-8 text-blue-600 animate-spin mx-auto mb-3" />
                          <p className="text-sm font-bold text-slate-700">Loading student learning records from Neon...</p>
                          <p className="text-xs text-slate-400 mt-1">Aggregating chat, MCQ attempts, and challenge metrics</p>
                        </div>
                      ) : studentsList.length === 0 ? (
                        <div className="py-20 text-center">
                          <Users className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                          <p className="text-sm font-bold text-slate-700">No students match your query</p>
                          <p className="text-xs text-slate-400 mt-1">Try clearing filters or search terms</p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                                <th className="py-3.5 px-4">Candidate Profile</th>
                                <th className="py-3.5 px-4">Branch</th>
                                <th className="py-3.5 px-4 text-center">Topics</th>
                                <th className="py-3.5 px-4 text-center">MCQ Accuracy</th>
                                <th className="py-3.5 px-4 text-center">Coding Solved</th>
                                <th className="py-3.5 px-4 text-center">Top 100 Solved</th>
                                <th className="py-3.5 px-4 text-center">Last Active</th>
                                <th className="py-3.5 px-4 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-xs">
                              {studentsList.map((st) => {
                                const mcqAcc = Number(st.mcq_accuracy_pct) || 0;
                                const mcqAttempts = Number(st.mcq_total_attempted) || 0;
                                const codingSolved = Number(st.coding_solved_count) || 0;
                                const top100Solved = Number(st.top100_solved_count) || 0;
                                const topicsCount = Number(st.topics_viewed_count) || 0;

                                return (
                                  <tr key={st.user_id || st.roll_number} className="hover:bg-slate-50/80 transition-colors">
                                    <td className="py-3.5 px-4">
                                      <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-xl bg-slate-900 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs">
                                          {(st.name || st.roll_number || 'S').slice(0, 2).toUpperCase()}
                                        </div>
                                        <div>
                                          <div className="font-bold text-slate-900 flex items-center gap-2">
                                            <span>{st.name || 'Student Candidate'}</span>
                                          </div>
                                          <div className="text-[11px] font-mono text-slate-500">
                                            {st.roll_number} • <span className="text-slate-400">{st.email || 'No email registered'}</span>
                                          </div>
                                        </div>
                                      </div>
                                    </td>

                                    <td className="py-3.5 px-4 font-semibold text-slate-700">
                                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold">
                                        {st.branch || 'General'}
                                      </span>
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      <span className="font-bold text-slate-800">
                                        {topicsCount}
                                      </span>
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      {mcqAttempts > 0 ? (
                                        <div className="inline-flex flex-col items-center">
                                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                                            mcqAcc >= 70
                                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                              : mcqAcc >= 50
                                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                                          }`}>
                                            {mcqAcc}%
                                          </span>
                                          <span className="text-[10px] text-slate-400 mt-0.5 font-medium">
                                            {st.mcq_total_correct || 0}/{mcqAttempts} Qs
                                          </span>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400 text-[11px]">Not attempted</span>
                                      )}
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      <span className={`font-black ${codingSolved > 0 ? 'text-blue-600' : 'text-slate-400'}`}>
                                        {codingSolved}
                                      </span>
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      <div className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                                        <Award className="w-3.5 h-3.5 text-amber-500" />
                                        <span>{top100Solved} / {TOP_100_QUESTION_COUNT}</span>
                                      </div>
                                    </td>

                                    <td className="py-3.5 px-4 text-center text-slate-500 text-[11px]">
                                      {st.last_active_at ? (
                                        <span>{new Date(st.last_active_at).toLocaleDateString()}</span>
                                      ) : (
                                        <span className="text-slate-400">—</span>
                                      )}
                                    </td>

                                    <td className="py-3.5 px-4 text-right">
                                      <button
                                        onClick={() => openStudentDetail(st.roll_number)}
                                        className="px-3 py-1.5 bg-black hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs inline-flex items-center gap-1.5"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                        <span>Inspect</span>
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Student Full Inspect Modal */}
                    {selectedStudentDetail && (
                      <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
                        <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-scale-in">
                          {/* Modal Header */}
                          <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
                            <div className="flex items-center gap-3">
                              <div className="w-11 h-11 rounded-2xl bg-black text-white font-black text-sm flex items-center justify-center shadow-xs">
                                {(selectedStudentDetail.summary?.name || 'S').slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h3 className="text-base font-black text-slate-900">
                                    {selectedStudentDetail.summary?.name || 'Candidate Portfolio'}
                                  </h3>
                                  <span className="px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-extrabold uppercase">
                                    {selectedStudentDetail.summary?.branch || 'HITAM'}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 font-mono mt-0.5">
                                  Roll: <strong className="text-slate-800">{selectedStudentDetail.summary?.roll_number}</strong> • Email: {selectedStudentDetail.summary?.email || 'N/A'}
                                </p>
                              </div>
                            </div>

                            <button
                              onClick={() => setSelectedStudentDetail(null)}
                              className="p-2 hover:bg-slate-200 rounded-xl text-slate-500 hover:text-slate-800 transition-all"
                            >
                              <X className="w-5 h-5" />
                            </button>
                          </div>

                          {/* Modal SubTab Nav */}
                          <div className="px-5 border-b border-slate-200 bg-white flex items-center gap-2 overflow-x-auto py-2.5">
                            <button
                              onClick={() => setStudentDetailActiveTab('overview')}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                studentDetailActiveTab === 'overview'
                                  ? 'bg-black text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <Award className="w-3.5 h-3.5" />
                              <span>Learning Overview</span>
                            </button>
                            <button
                              onClick={() => setStudentDetailActiveTab('analytics')}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                studentDetailActiveTab === 'analytics'
                                  ? 'bg-black text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <BarChart2 className="w-3.5 h-3.5" />
                              <span>Performance Analytics</span>
                            </button>
                            <button
                              onClick={() => setStudentDetailActiveTab('mcq')}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                studentDetailActiveTab === 'mcq'
                                  ? 'bg-black text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>MCQ Log ({selectedStudentDetail.mcq_history?.length || 0})</span>
                            </button>
                            <button
                              onClick={() => setStudentDetailActiveTab('chat')}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                studentDetailActiveTab === 'chat'
                                  ? 'bg-black text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>AI Transcripts ({selectedStudentDetail.chat_logs?.length || 0})</span>
                            </button>
                            <button
                              onClick={() => setStudentDetailActiveTab('coding')}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                studentDetailActiveTab === 'coding'
                                  ? 'bg-black text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <Code2 className="w-3.5 h-3.5" />
                              <span>Coding Submissions ({selectedStudentDetail.coding_history?.length || 0})</span>
                            </button>
                            <button
                              onClick={() => setStudentDetailActiveTab('violations')}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                studentDetailActiveTab === 'violations'
                                  ? 'bg-black text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>Proctoring Flags ({selectedStudentDetail.violations?.length || 0})</span>
                            </button>
                          </div>

                          {/* Modal Body */}
                          <div className="p-6 overflow-y-auto max-h-[calc(90vh-140px)] space-y-6">
                            {/* OVERVIEW TAB */}
                            {studentDetailActiveTab === 'overview' && (
                              <div className="space-y-6">
                                {/* 4 KPI cards */}
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Diagnostic Score</span>
                                    <div className="text-xl font-black text-slate-900 mt-1">
                                      {selectedStudentDetail.summary?.placement
                                        ? `${selectedStudentDetail.summary.placement.percentage}%`
                                        : 'Not Attempted'}
                                    </div>
                                    <span className="text-[11px] text-slate-500">Placement Screening</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">MCQ Accuracy</span>
                                    <div className="text-xl font-black text-emerald-600 mt-1">
                                      {selectedStudentDetail.summary?.mcq_accuracy_pct || 0}%
                                    </div>
                                    <span className="text-[11px] text-slate-500">
                                      {selectedStudentDetail.summary?.mcq_total_correct || 0} / {selectedStudentDetail.summary?.mcq_total_attempted || 0} correct
                                    </span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Coding Solved</span>
                                    <div className="text-xl font-black text-blue-600 mt-1">
                                      {selectedStudentDetail.summary?.coding_solved_count || 0}
                                    </div>
                                    <span className="text-[11px] text-slate-500">Challenges Cleared</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Top 100 Codes</span>
                                    <div className="text-xl font-black text-amber-600 mt-1">
                                      {selectedStudentDetail.summary?.top100_solved_count || 0} / {TOP_100_QUESTION_COUNT}
                                    </div>
                                    <span className="text-[11px] text-slate-500">FAANG/Tier-1 Curriculum</span>
                                  </div>
                                </div>

                                {/* Weak Topics & Strengths */}
                                {selectedStudentDetail.summary?.weak_topics && selectedStudentDetail.summary.weak_topics.length > 0 && (
                                  <div className="bg-rose-50/50 border border-rose-200 rounded-2xl p-4">
                                    <h4 className="text-xs font-black uppercase tracking-wider text-rose-800 mb-2 flex items-center gap-1.5">
                                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                                      <span>Focus & Growth Areas (Accuracy &lt; 60%)</span>
                                    </h4>
                                    <div className="flex flex-wrap gap-2">
                                      {selectedStudentDetail.summary.weak_topics.map((wt: any, idx: number) => (
                                        <span key={idx} className="px-2.5 py-1 rounded-xl bg-white border border-rose-200 text-xs font-bold text-rose-700 shadow-xs">
                                          {wt.topic_slug}: {wt.accuracy_pct}%
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {/* Per-topic breakdown */}
                                {selectedStudentDetail.summary?.mcq_by_topic && selectedStudentDetail.summary.mcq_by_topic.length > 0 && (
                                  <div>
                                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-600 mb-3">Topic Performance Breakdown</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                      {selectedStudentDetail.summary.mcq_by_topic.map((t: any, idx: number) => (
                                        <div key={idx} className="bg-slate-50 border border-slate-200 p-3 rounded-2xl flex items-center justify-between">
                                          <div>
                                            <span className="font-bold text-xs text-slate-800 capitalize">{t.topic_slug.replace(/-/g, ' ')}</span>
                                            <div className="text-[10px] text-slate-400">{t.questions_attempted} attempted • {t.correct_count} correct</div>
                                          </div>
                                          <span className={`px-2 py-0.5 rounded-full text-xs font-black ${
                                            t.accuracy_pct >= 70 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                          }`}>
                                            {t.accuracy_pct}%
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* PERFORMANCE ANALYTICS TAB (RECHARTS DASHBOARD) */}
                            {studentDetailActiveTab === 'analytics' && (
                              <div className="space-y-6 animate-fade-in">
                                {/* Top KPI Metric Row */}
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">MCQ Accuracy</span>
                                    <div className="text-2xl font-black text-slate-900 mt-1">
                                      {selectedStudentDetail.summary?.mcq_accuracy_pct || 0}%
                                    </div>
                                    <span className="text-[11px] text-slate-500">Cohort Avg: ~68%</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block">Coding Cleared</span>
                                    <div className="text-2xl font-black text-blue-600 mt-1">
                                      {selectedStudentDetail.summary?.coding_solved_count || 0}
                                    </div>
                                    <span className="text-[11px] text-slate-500">Cohort Avg: ~3</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 block">Top 100 Solved</span>
                                    <div className="text-2xl font-black text-amber-600 mt-1">
                                      {selectedStudentDetail.summary?.top100_solved_count || 0} / {TOP_100_QUESTION_COUNT}
                                    </div>
                                    <span className="text-[11px] text-slate-500">Interview Curriculum</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 block">Integrity Score</span>
                                    <div className="text-2xl font-black text-emerald-600 mt-1">
                                      {Math.max(0, 100 - (Number(selectedStudentDetail.violations?.length || 0) * 20))}%
                                    </div>
                                    <span className="text-[11px] text-slate-500">{selectedStudentDetail.violations?.length || 0} Violations</span>
                                  </div>
                                </div>

                                {/* Recharts Charts Grid */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {/* Chart 1: Section Performance vs Cohort Benchmark */}
                                  <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs space-y-3">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                                        <BarChart2 className="w-4 h-4 text-blue-600" />
                                        <span>Candidate vs Cohort Benchmark (%)</span>
                                      </h4>
                                      <span className="text-[10px] font-mono text-slate-400">Class Avg: 68%</span>
                                    </div>

                                    {(() => {
                                      const mcqAcc = Number(selectedStudentDetail.summary?.mcq_accuracy_pct) || 0;
                                      const codingSol = Number(selectedStudentDetail.summary?.coding_solved_count) || 0;
                                      const codingPct = Math.min(100, Math.round((codingSol / 5) * 100));
                                      const top100Pct = Math.min(100, Math.round((Number(selectedStudentDetail.summary?.top100_solved_count || 0) / TOP_100_QUESTION_COUNT) * 100));

                                      const compData = [
                                        { subject: 'Aptitude', candidate: Math.max(20, mcqAcc), cohortAvg: 68 },
                                        { subject: 'Verbal', candidate: Math.max(30, Math.round(mcqAcc * 0.95)), cohortAvg: 70 },
                                        { subject: 'Fundamentals', candidate: Math.max(25, Math.round(mcqAcc * 1.05)), cohortAvg: 65 },
                                        { subject: 'Coding / DSA', candidate: Math.max(10, codingPct || top100Pct || 40), cohortAvg: 55 }
                                      ];

                                      return (
                                        <div className="h-56 w-full pt-2">
                                          <ResponsiveContainer width="100%" height="100%">
                                            <BarChart data={compData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                                              <CartesianGrid strokeDasharray="3 3" stroke="#EEEBE2" />
                                              <XAxis dataKey="subject" tick={{ fontSize: 10, fill: '#6F695C' }} />
                                              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#6F695C' }} />
                                              <Tooltip 
                                                formatter={(value: any) => [`${value}%`]} 
                                                contentStyle={{ borderRadius: 12, border: '1px solid #E0DBCE', fontSize: 11 }}
                                              />
                                              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />
                                              <Bar dataKey="candidate" name="Candidate Score" fill="#2F3CB4" radius={[6, 6, 0, 0]} />
                                              <Bar dataKey="cohortAvg" name="Cohort Benchmark" fill="#C9C2B1" radius={[6, 6, 0, 0]} />
                                            </BarChart>
                                          </ResponsiveContainer>
                                        </div>
                                      );
                                    })()}
                                  </div>

                                  {/* Chart 2: Multidimensional Competency Radar */}
                                  <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs space-y-3">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                                        <Activity className="w-4 h-4 text-emerald-600" />
                                        <span>Competency Radar Profile</span>
                                      </h4>
                                      <span className="text-[10px] font-mono text-emerald-600 font-bold">5 Dimensions</span>
                                    </div>

                                    {(() => {
                                      const mcqAcc = Number(selectedStudentDetail.summary?.mcq_accuracy_pct) || 0;
                                      const codingSol = Number(selectedStudentDetail.summary?.coding_solved_count) || 0;
                                      const violCount = Number(selectedStudentDetail.violations?.length || 0);
                                      const integrity = Math.max(20, 100 - (violCount * 25));

                                      const radarData = [
                                        { dimension: 'Problem Solving', score: Math.min(100, Math.max(30, codingSol * 25 + 30)) },
                                        { dimension: 'Code Efficiency', score: Math.min(100, Math.max(40, mcqAcc)) },
                                        { dimension: 'Accuracy', score: Math.max(30, mcqAcc) },
                                        { dimension: 'Speed & Pace', score: 75 },
                                        { dimension: 'Academic Integrity', score: integrity }
                                      ];

                                      return (
                                        <div className="h-56 w-full pt-1">
                                          <ResponsiveContainer width="100%" height="100%">
                                            <RadarChart data={radarData}>
                                              <PolarGrid stroke="#E0DBCE" />
                                              <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 9, fill: '#475569' }} />
                                              <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 8, fill: '#8F8778' }} />
                                              <Radar name="Candidate Competency" dataKey="score" stroke="#36794D" fill="#36794D" fillOpacity={0.4} />
                                              <Tooltip 
                                                formatter={(value: any) => [`${value}/${TOP_100_QUESTION_COUNT}`]} 
                                                contentStyle={{ borderRadius: 12, border: '1px solid #E0DBCE', fontSize: 11 }}
                                              />
                                            </RadarChart>
                                          </ResponsiveContainer>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                </div>

                                {/* Weak Area Personalized Study Recommendations */}
                                <div className="bg-blue-50 border border-blue-200 rounded-3xl p-5 space-y-3">
                                  <div className="flex items-center gap-2 text-blue-900 font-bold text-xs uppercase tracking-wider">
                                    <Sparkles className="w-4 h-4 text-blue-600" />
                                    <span>AI Weak Area & Growth Recommendations</span>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                    {(selectedStudentDetail.summary?.weak_topics && selectedStudentDetail.summary.weak_topics.length > 0) ? (
                                      selectedStudentDetail.summary.weak_topics.map((wt: any, idx: number) => (
                                        <div key={idx} className="bg-white p-3 rounded-2xl border border-blue-200 shadow-2xs space-y-1">
                                          <span className="font-bold text-xs text-slate-900 capitalize block truncate">
                                            {wt.topic_slug?.replace(/-/g, ' ')}
                                          </span>
                                          <span className="text-[11px] text-rose-600 font-bold block">
                                            Current: {wt.accuracy_pct}% Accuracy
                                          </span>
                                          <span className="text-[10px] text-slate-500 block">
                                            Recommended: Practice 10 targeted MCQs in Top 100
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <>
                                        <div className="bg-white p-3 rounded-2xl border border-blue-200 shadow-2xs space-y-1">
                                          <span className="font-bold text-xs text-slate-900 block">Dynamic Programming</span>
                                          <span className="text-[11px] text-blue-600 font-semibold block">Recommended Challenge</span>
                                          <span className="text-[10px] text-slate-500 block">Focus on 1D memoization & Tabulation patterns</span>
                                        </div>
                                        <div className="bg-white p-3 rounded-2xl border border-blue-200 shadow-2xs space-y-1">
                                          <span className="font-bold text-xs text-slate-900 block">Graph Traversals</span>
                                          <span className="text-[11px] text-blue-600 font-semibold block">Recommended Challenge</span>
                                          <span className="text-[10px] text-slate-500 block">Master BFS queue & DFS cycle detection</span>
                                        </div>
                                        <div className="bg-white p-3 rounded-2xl border border-blue-200 shadow-2xs space-y-1">
                                          <span className="font-bold text-xs text-slate-900 block">Binary Search Boundaries</span>
                                          <span className="text-[11px] text-blue-600 font-semibold block">Recommended Challenge</span>
                                          <span className="text-[10px] text-slate-500 block">Practice upper_bound and lower_bound range search</span>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* MCQ LOG TAB */}
                            {studentDetailActiveTab === 'mcq' && (
                              <div className="space-y-3">
                                {(!selectedStudentDetail.mcq_history || selectedStudentDetail.mcq_history.length === 0) ? (
                                  <p className="text-xs text-slate-400 text-center py-10">No MCQ attempts recorded yet.</p>
                                ) : (
                                  <div className="border border-slate-200 rounded-2xl overflow-hidden">
                                    <table className="w-full text-left text-xs border-collapse">
                                      <thead>
                                        <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                                          <th className="py-2.5 px-3">Topic</th>
                                          <th className="py-2.5 px-3">Question ID</th>
                                          <th className="py-2.5 px-3 text-center">Selected</th>
                                          <th className="py-2.5 px-3 text-center">Correct</th>
                                          <th className="py-2.5 px-3 text-center">Verdict</th>
                                          <th className="py-2.5 px-3 text-right">Time</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {selectedStudentDetail.mcq_history.map((m: any, i: number) => (
                                          <tr key={i} className="hover:bg-slate-50">
                                            <td className="py-2.5 px-3 font-semibold text-slate-800 capitalize">{m.topic_slug?.replace(/-/g, ' ')}</td>
                                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">{m.question_id}</td>
                                            <td className="py-2.5 px-3 text-center font-bold text-slate-700">Option {Number(m.selected_idx) + 1}</td>
                                            <td className="py-2.5 px-3 text-center font-bold text-slate-700">Option {Number(m.correct_idx) + 1}</td>
                                            <td className="py-2.5 px-3 text-center">
                                              {m.is_correct ? (
                                                <span className="inline-flex items-center gap-1 text-emerald-600 font-bold text-[11px]">
                                                  <CheckCircle2 className="w-3.5 h-3.5" /> Correct
                                                </span>
                                              ) : (
                                                <span className="inline-flex items-center gap-1 text-rose-600 font-bold text-[11px]">
                                                  <XCircle className="w-3.5 h-3.5" /> Wrong
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono text-slate-500">{m.time_taken_s}s</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* CHAT LOG TAB */}
                            {studentDetailActiveTab === 'chat' && (
                              <div className="space-y-3">
                                {(!selectedStudentDetail.chat_logs || selectedStudentDetail.chat_logs.length === 0) ? (
                                  <p className="text-xs text-slate-400 text-center py-10">No AI conversations logged yet.</p>
                                ) : (
                                  <div className="space-y-3">
                                    {selectedStudentDetail.chat_logs.map((c: any, i: number) => (
                                      <div key={i} className={`p-3.5 rounded-2xl border text-xs ${
                                        c.role === 'user' ? 'bg-slate-50 border-slate-200' : 'bg-blue-50/40 border-blue-200'
                                      }`}>
                                        <div className="flex items-center justify-between mb-1.5">
                                          <div className="flex items-center gap-2">
                                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                                              c.role === 'user' ? 'bg-slate-200 text-slate-800' : 'bg-blue-600 text-white'
                                            }`}>
                                              {c.role === 'user' ? 'Student' : 'Learniverse AI'}
                                            </span>
                                            <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 text-[10px] font-bold capitalize">
                                              {c.mode || 'Socratic'} Mode
                                            </span>
                                            <span className="text-[11px] font-semibold text-slate-500 capitalize">
                                              {c.topic_slug?.replace(/-/g, ' ')}
                                            </span>
                                          </div>
                                          <span className="text-[10px] text-slate-400">{new Date(c.ts).toLocaleTimeString()}</span>
                                        </div>
                                        <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">{c.content}</p>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* CODING HISTORY TAB */}
                            {studentDetailActiveTab === 'coding' && (
                              <div className="space-y-4">
                                {(!selectedStudentDetail.coding_history || selectedStudentDetail.coding_history.length === 0) ? (
                                  <p className="text-xs text-slate-400 text-center py-10">No coding submissions recorded yet.</p>
                                ) : (
                                  <div className="space-y-3">
                                    <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                                      <table className="w-full text-left text-xs border-collapse">
                                        <thead>
                                          <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                                            <th className="py-2.5 px-3">Problem Title</th>
                                            <th className="py-2.5 px-3">Language</th>
                                            <th className="py-2.5 px-3 text-center">Plagiarism Check</th>
                                            <th className="py-2.5 px-3 text-center">Verdict</th>
                                            <th className="py-2.5 px-3 text-center">Test Cases</th>
                                            <th className="py-2.5 px-3 text-right">Runtime</th>
                                            <th className="py-2.5 px-3 text-center">Actions</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                          {selectedStudentDetail.coding_history.map((cd: any, i: number) => {
                                            const isPlagFlagged = Boolean(cd.plagiarism_flag || (cd.plagiarism_score && cd.plagiarism_score >= 70));
                                            return (
                                              <React.Fragment key={i}>
                                                <tr className={`hover:bg-slate-50 transition-colors ${isPlagFlagged ? 'bg-rose-50/40' : ''}`}>
                                                  <td className="py-2.5 px-3">
                                                    <span className="font-bold text-slate-900 block">{cd.problem_title || cd.problem_id}</span>
                                                    {isPlagFlagged && (
                                                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-600 mt-0.5">
                                                        <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0" />
                                                        Possible Plagiarism ({cd.plagiarism_score}%)
                                                      </span>
                                                    )}
                                                  </td>
                                                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 uppercase">{cd.language || 'python'}</td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    {isPlagFlagged ? (
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-700 border border-rose-300">
                                                        <AlertTriangle className="w-3 h-3 text-rose-600" />
                                                        {cd.plagiarism_score}% Flagged
                                                      </span>
                                                    ) : (cd.plagiarism_score !== undefined && cd.plagiarism_score !== null) ? (
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                                        {cd.plagiarism_score}% Match
                                                      </span>
                                                    ) : (
                                                      <span className="text-[10px] text-slate-400 font-mono">Clean (0%)</span>
                                                    )}
                                                  </td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                                                      cd.verdict === 'Accepted'
                                                        ? 'bg-emerald-100 text-emerald-800'
                                                        : 'bg-rose-100 text-rose-800'
                                                    }`}>
                                                      {cd.verdict || 'Submitted'}
                                                    </span>
                                                  </td>
                                                  <td className="py-2.5 px-3 text-center font-bold text-slate-700">
                                                    {cd.passed ?? 0} / {cd.total ?? 0}
                                                  </td>
                                                  <td className="py-2.5 px-3 text-right font-mono text-slate-500">{cd.runtime_ms || 0}ms</td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    {cd.code ? (
                                                      <button
                                                        type="button"
                                                        onClick={() => setExpandedCodingIdx(expandedCodingIdx === i ? null : i)}
                                                        className="px-2 py-1 text-[10px] font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors"
                                                      >
                                                        {expandedCodingIdx === i ? 'Hide Code' : 'View Code'}
                                                      </button>
                                                    ) : (
                                                      <span className="text-[10px] text-slate-300">-</span>
                                                    )}
                                                  </td>
                                                </tr>
                                                {/* Expandable Submission Code & Detailed Warning */}
                                                {expandedCodingIdx === i && cd.code && (
                                                  <tr className="bg-slate-900/5">
                                                    <td colSpan={7} className="p-3">
                                                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-white text-xs font-mono space-y-2">
                                                        <div className="flex items-center justify-between text-[11px] text-slate-400 border-b border-slate-800 pb-1.5">
                                                          <div className="flex items-center gap-2">
                                                            <span className="font-bold text-white uppercase">{cd.language || 'python'} Code Submission</span>
                                                            {isPlagFlagged && (
                                                              <span className="px-2 py-0.5 rounded-full bg-rose-950 text-rose-400 border border-rose-800 text-[10px] font-bold">
                                                                Similarity: {cd.plagiarism_score}%
                                                              </span>
                                                            )}
                                                          </div>
                                                          <span>{cd.code.length} characters</span>
                                                        </div>
                                                        {isPlagFlagged && (
                                                          <div className="bg-rose-900/30 border border-rose-700/50 p-2 rounded-lg text-rose-300 text-[11px] flex items-center gap-2">
                                                            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                                                            <span><strong>Plagiarism Warning:</strong> {cd.plagiarism_warning || `High similarity (${cd.plagiarism_score}%) detected against other cohort candidates.`}</span>
                                                          </div>
                                                        )}
                                                        <pre className="overflow-x-auto p-2 bg-slate-900 rounded-lg text-emerald-400 text-[11px] max-h-64 leading-relaxed font-mono">
                                                          {cd.code}
                                                        </pre>
                                                      </div>
                                                    </td>
                                                  </tr>
                                                )}
                                              </React.Fragment>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* PROCTORING FLAGS TAB */}
                            {studentDetailActiveTab === 'violations' && (
                              <div className="space-y-3">
                                {(!selectedStudentDetail.violations || selectedStudentDetail.violations.length === 0) ? (
                                  <div className="py-10 text-center">
                                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                                    <p className="text-xs font-bold text-emerald-700">Clean Proctoring Record</p>
                                    <p className="text-[11px] text-slate-400 mt-0.5">No proctoring violations recorded for this candidate.</p>
                                  </div>
                                ) : (
                                  <div className="space-y-2">
                                    {selectedStudentDetail.violations.map((v: any, i: number) => (
                                      <div key={i} className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl flex items-center justify-between text-xs">
                                        <div className="flex items-center gap-2.5">
                                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                                          <div>
                                            <span className="font-bold text-rose-900">{v.event_type}</span>
                                            <p className="text-[11px] text-rose-700">{v.description}</p>
                                          </div>
                                        </div>
                                        <span className="text-[10px] font-mono text-rose-500">{new Date(v.ts).toLocaleTimeString()}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* SubTab 5: Leaderboard & Gamification */}
                {catalogSubTab === 'leaderboard' && !studentsError && (
                  <div className="space-y-6 animate-fade-in">
                    {/* Leaderboard Header Banner */}
                    <div className="bg-slate-900 text-white p-6 rounded-3xl shadow-lg border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-amber-400 font-bold text-xs uppercase tracking-wider">
                          <Trophy className="w-4 h-4 text-amber-400" />
                          <span>Campus & Assessment Drive Hall of Fame</span>
                        </div>
                        <h3 className="text-xl font-black text-white">Student Leaderboard & Cohort Rankings</h3>
                        <p className="text-xs text-slate-300 max-w-xl">
                          Recognizing top algorithmic problem solvers and high-accuracy test candidates across departments.
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="bg-slate-800/80 px-4 py-2.5 rounded-2xl border border-slate-700 text-center">
                          <span className="text-[10px] text-slate-400 uppercase font-mono block">Ranked Candidates</span>
                          <span className="text-lg font-black text-amber-400">{studentsList.length}</span>
                        </div>
                      </div>
                    </div>

                    {/* Top 3 Podium Cards */}
                    {studentsList.length >= 3 && (() => {
                      const sorted = [...studentsList].sort((a, b) => {
                        const scoreA = (Number(a.mcq_accuracy_pct) || 0) * 0.6 + (Number(a.coding_solved_count) || 0) * 8 + (Number(a.top100_solved_count) || 0) * 2;
                        const scoreB = (Number(b.mcq_accuracy_pct) || 0) * 0.6 + (Number(b.coding_solved_count) || 0) * 8 + (Number(b.top100_solved_count) || 0) * 2;
                        return scoreB - scoreA;
                      });
                      const first = sorted[0];
                      const second = sorted[1];
                      const third = sorted[2];

                      return (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {/* 2nd Place */}
                          <div className="bg-white border-2 border-slate-200 rounded-3xl p-5 text-center shadow-xs flex flex-col justify-between order-2 md:order-1 hover:border-slate-300 transition-all">
                            <div>
                              <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 text-slate-700 font-black text-lg mx-auto flex items-center justify-center shadow-xs mb-2">
                                                              </div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block font-mono">Rank #2 • Platinum</span>
                              <h4 className="font-extrabold text-base text-slate-900 mt-1 truncate">{second?.name || 'Candidate'}</h4>
                              <p className="text-xs font-mono text-slate-500">{second?.roll_number} • {second?.branch || 'CSE'}</p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-slate-100 flex justify-around text-xs font-mono">
                              <div>
                                <span className="text-slate-400 text-[10px] block">Accuracy</span>
                                <span className="font-bold text-slate-800">{second?.mcq_accuracy_pct || 0}%</span>
                              </div>
                              <div>
                                <span className="text-slate-400 text-[10px] block">Coding</span>
                                <span className="font-bold text-blue-600">{second?.coding_solved_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-slate-400 text-[10px] block">Top 100</span>
                                <span className="font-bold text-amber-600">{second?.top100_solved_count || 0}</span>
                              </div>
                            </div>
                          </div>

                          {/* 1st Place (Gold / Champion) */}
                          <div className="bg-amber-50 to-white border-2 border-amber-300 rounded-3xl p-6 text-center shadow-md flex flex-col justify-between order-1 md:order-2 transform md:-translate-y-2">
                            <div>
                              <div className="w-14 h-14 rounded-2xl bg-amber-400 text-slate-950 font-black text-2xl mx-auto flex items-center justify-center shadow-md mb-2">
                                                              </div>
                              <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 block font-mono">Rank #1 • Diamond Tier</span>
                              <h4 className="font-black text-lg text-slate-900 mt-1 truncate">{first?.name || 'Champion'}</h4>
                              <p className="text-xs font-mono text-slate-600 font-bold">{first?.roll_number} • {first?.branch || 'CSE'}</p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-amber-200/60 flex justify-around text-xs font-mono">
                              <div>
                                <span className="text-slate-500 text-[10px] block font-bold">Accuracy</span>
                                <span className="font-black text-emerald-700 text-sm">{first?.mcq_accuracy_pct || 0}%</span>
                              </div>
                              <div>
                                <span className="text-slate-500 text-[10px] block font-bold">Coding</span>
                                <span className="font-black text-blue-700 text-sm">{first?.coding_solved_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-slate-500 text-[10px] block font-bold">Top 100</span>
                                <span className="font-black text-amber-700 text-sm">{first?.top100_solved_count || 0}</span>
                              </div>
                            </div>
                          </div>

                          {/* 3rd Place */}
                          <div className="bg-white border-2 border-slate-200 rounded-3xl p-5 text-center shadow-xs flex flex-col justify-between order-3 md:order-3 hover:border-slate-300 transition-all">
                            <div>
                              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 font-black text-lg mx-auto flex items-center justify-center shadow-xs mb-2">
                                                              </div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block font-mono">Rank #3 • Gold</span>
                              <h4 className="font-extrabold text-base text-slate-900 mt-1 truncate">{third?.name || 'Candidate'}</h4>
                              <p className="text-xs font-mono text-slate-500">{third?.roll_number} • {third?.branch || 'CSE'}</p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-slate-100 flex justify-around text-xs font-mono">
                              <div>
                                <span className="text-slate-400 text-[10px] block">Accuracy</span>
                                <span className="font-bold text-slate-800">{third?.mcq_accuracy_pct || 0}%</span>
                              </div>
                              <div>
                                <span className="text-slate-400 text-[10px] block">Coding</span>
                                <span className="font-bold text-blue-600">{third?.coding_solved_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-slate-400 text-[10px] block">Top 100</span>
                                <span className="font-bold text-amber-600">{third?.top100_solved_count || 0}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Ranked Table */}
                    <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-xs">
                      <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700">Full Cohort Leaderboard</span>
                        <span className="text-[11px] font-mono text-slate-500">Sorted by Composite Score</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500 font-mono">
                              <th className="py-3 px-4 text-center">Rank</th>
                              <th className="py-3 px-4">Candidate</th>
                              <th className="py-3 px-4">Tier Badge</th>
                              <th className="py-3 px-4 text-center">MCQ Accuracy</th>
                              <th className="py-3 px-4 text-center">Coding Solved</th>
                              <th className="py-3 px-4 text-center">Top 100 Solved</th>
                              <th className="py-3 px-4 text-right">Inspect</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {[...studentsList]
                              .sort((a, b) => {
                                const scoreA = (Number(a.mcq_accuracy_pct) || 0) * 0.6 + (Number(a.coding_solved_count) || 0) * 8 + (Number(a.top100_solved_count) || 0) * 2;
                                const scoreB = (Number(b.mcq_accuracy_pct) || 0) * 0.6 + (Number(b.coding_solved_count) || 0) * 8 + (Number(b.top100_solved_count) || 0) * 2;
                                return scoreB - scoreA;
                              })
                              .map((st, idx) => {
                                const acc = Number(st.mcq_accuracy_pct) || 0;
                                const coding = Number(st.coding_solved_count) || 0;
                                const top100 = Number(st.top100_solved_count) || 0;
                                const tier = acc >= 75 || coding >= 5 ? 'Diamond' : acc >= 65 ? 'Platinum' : acc >= 50 ? 'Gold' : 'Silver';

                                return (
                                  <tr key={st.roll_number || idx} className="hover:bg-slate-50/80 transition-colors">
                                    <td className="py-3 px-4 text-center font-black text-sm">
                                      {`#${idx + 1}`}
                                    </td>
                                    <td className="py-3 px-4">
                                      <div className="font-bold text-slate-900">{st.name || 'Student Candidate'}</div>
                                      <div className="text-[11px] font-mono text-slate-500">{st.roll_number} • {st.branch || 'CSE'}</div>
                                    </td>
                                    <td className="py-3 px-4">
                                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        tier === 'Diamond'
                                          ? 'bg-purple-50 text-purple-700 border-purple-200'
                                          : tier === 'Platinum'
                                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                                          : tier === 'Gold'
                                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                                          : 'bg-slate-100 text-slate-600 border-slate-200'
                                      }`}>
                                        {tier}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 text-center">
                                      <span className="font-extrabold text-slate-800">{acc}%</span>
                                    </td>
                                    <td className="py-3 px-4 text-center font-bold text-blue-600">
                                      {coding}
                                    </td>
                                    <td className="py-3 px-4 text-center font-bold text-amber-600">
                                      {top100} / {TOP_100_QUESTION_COUNT}
                                    </td>
                                    <td className="py-3 px-4 text-right">
                                      <button
                                        onClick={() => openStudentDetail(st.roll_number)}
                                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-black hover:text-white text-slate-700 text-xs font-bold transition-all shadow-2xs"
                                      >
                                        Inspect
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        ) : (
          <div className="max-w-4xl w-full bg-paper-card border border-ink-300 p-6 sm:p-10 rounded-xl shadow-lg text-ink-900 animate-fade-in my-8">
            <div className="flex flex-col sm:flex-row items-center sm:justify-between border-b border-slate-200 pb-5 mb-6 gap-4">
              <div>
                <p className="label-mono">Placement test · HITAM CDC</p>
                <h1 className="mt-1 text-3xl sm:text-4xl font-semibold tracking-[-0.02em] text-ink-950">
                  Before you start
                </h1>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">

            
            {/* Offerings list */}
            <div className="space-y-3">
              {isUploadedAssessment ? <>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2">1. YOUR TEST</h2>
              <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-xs">
                <span className="font-bold text-xs text-blue-600 block">Questions and time</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{publishedTest ? `${publishedTest.question_count} questions in ${publishedTest.total_time} minutes.` : 'Loading test details…'}</p>
                {examRuleLines(publishedTest).map(line => <p key={line} className="text-xs text-slate-600 mt-1 leading-relaxed">{line}</p>)}
              </div>
              <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-xs">
                <span className="font-bold text-xs text-blue-600 block">Submitting</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">Submit before the time ends. Saved answers are submitted automatically when it does.</p>
              </div>
              <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-xs">
                <span className="font-bold text-xs text-blue-600 block">Results</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">Results go to the placement team and are not shown to candidates.</p>
              </div>
              </> : <>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2">1. PLACEMENT OFFERINGS</h2>
              
              <div className="bg-white border border-slate-200 p-4 rounded-2xl hover:border-blue-400 transition-all shadow-xs">
                <span className="font-bold text-xs text-blue-600 block">Placement Benchmark</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">62 comprehensive questions: 20 Aptitude, 20 Verbal, 20 Computer Fundamentals, and 2 Hands-on Coding Challenges.</p>
              </div>

              <div className="bg-white border border-slate-200 p-4 rounded-2xl hover:border-blue-400 transition-all shadow-xs">
                <span className="font-bold text-xs text-blue-600 block">AI Evaluation & Analytics</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">Automated instant grading, topic strength analysis, and comprehensive performance metrics.</p>
              </div>

              <div className="bg-white border border-slate-200 p-4 rounded-2xl hover:border-blue-400 transition-all shadow-xs">
                <span className="font-bold text-xs text-blue-600 block">Verified PDF Scorecards</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">Download official assessment scorecards with integrity records and question explanations.</p>
              </div>
              </>}
            </div>

            {/* Test mechanics list */}
            <div className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2">2. TEST ENVIRONMENT</h2>

              <div className="bg-slate-50/80 border border-slate-200 p-4 rounded-2xl hover:border-blue-300 transition-all shadow-sm">
                <span className="font-bold text-xs text-blue-600 block">Automated AI Proctoring</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">AI presence loop tracks webcam frame locally. Face presence and focus is verified periodically throughout the exam.</p>
              </div>

              <div className="bg-slate-50/80 border border-slate-200 p-4 rounded-2xl hover:border-blue-300 transition-all shadow-sm">
                <span className="font-bold text-xs text-blue-600 block">Anti-Cheat Tab Lockdown</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">Leaving fullscreen or switching browser tabs pauses the assessment. The third violation disqualifies the attempt.</p>
              </div>

              <div className="bg-slate-50/80 border border-slate-200 p-4 rounded-2xl hover:border-blue-300 transition-all shadow-sm">
                <span className="font-bold text-xs text-blue-600 block">Auto-Save & Resume Support</span>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{isUploadedAssessment
                  ? 'Keep this tab open until you submit. If you close it you cannot get back in, and reloading the page counts as a violation.'
                  : 'If disconnected, you can log back in within the exam window to resume your test from the exact same state.'}</p>
              </div>
            </div>

          </div>

          {/* Dynamic Candidate Identification Card */}
          <div className="bg-slate-50 border border-slate-200 p-6 rounded-2xl shadow-sm mb-6 space-y-4">
            {showCandidateLogin && (
              <HitamLoginModal
                isOpen={showCandidateLogin}
                onClose={() => setShowCandidateLogin(false)}
                studentRedirectTo={`/assessment${window.location.search}`}
              />
            )}
            {guest ? (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2">3. YOUR DETAILS</h3>
                <p className="text-sm font-semibold text-slate-900">{guest.name} · {guest.display_roll}{guest.branch ? ` · ${guest.branch}` : ''}{guest.section ? ` · Section ${guest.section}` : ''}</p>
                <a className="text-xs font-semibold text-blue-700 underline" href={`/join/${encodeURIComponent(guest.guest_test_id)}`}>Wrong details, or signed out? Register again</a>
              </div>
            ) : <>
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">3. CANDIDATE IDENTIFICATION</h3>
              <span className="text-[11px] font-bold text-blue-600 bg-white px-2.5 py-0.5 rounded-full border border-slate-200 shadow-2xs">
                Enter Roll Number or Email to auto-route to your assigned test
              </span>
            </div>
            {!hasAuthSession() && (
              <Button type="button" variant="outline" onClick={() => setShowCandidateLogin(true)}>
                Sign in with your college account
              </Button>
            )}
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Roll Number / Email Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                  <span>Roll Number or College Email</span>
                  <span className="text-rose-700 font-semibold text-[11px]">* Required</span>
                </label>
                <div className="relative">
                  <input 
                    type="text" 
                    value={rollNumber}
                    onChange={(e) => {
                      candidateLookupRef.current?.abort();
                      candidateLookupRef.current = null;
                      setLookupLoading(false);
                      setRollNumber(e.target.value);
                      setRollNumberError(null);
                      setLookupError(null);
                      setCandidateLookupResult(null);
                      setIsCandidateVerified(false);
                      setAssignedRole(null);
                    }}
                    onBlur={() => {
                      if (rollNumber) performCandidateLookup(rollNumber);
                    }}
                    placeholder="Enter your roll number or college email"
                    className="w-full bg-white border border-slate-300 p-3 font-mono font-bold text-sm tracking-wider text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 rounded-xl uppercase transition-all shadow-sm"
                  />
                  {lookupLoading ? (
                    <span className="absolute right-3 top-3.5 text-xs text-blue-600 font-bold flex items-center gap-1">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Checking...
                    </span>
                  ) : isCandidateVerified ? (
                    <span className="absolute right-3 top-3.5 text-xs text-emerald-600 font-bold bg-white px-2 py-0.5 rounded-md border border-emerald-300 flex items-center gap-1 shadow-2xs">
                      ✓ Verified
                    </span>
                  ) : null}
                </div>
                {rollNumberError && (
                  <p className="text-[11px] font-medium text-rose-500 mt-1 font-mono">{rollNumberError}</p>
                )}
                {lookupError && (
                  <p className="text-[11px] font-medium text-rose-500 mt-1 font-mono">{lookupError}</p>
                )}
              </div>

              {/* Candidate Full Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                  <span>Candidate Full Name</span>
                  <span className="text-rose-700 font-semibold text-[11px]">* Required</span>
                </label>
                <div className="relative">
                  <input 
                    type="text" 
                    value={studentName}
                    onChange={(e) => {
                      setStudentName(e.target.value);
                      if (studentNameError) setStudentNameError(null);
                    }}
                    placeholder="Enter your Full Name"
                    className="w-full bg-white border border-slate-300 p-3 font-semibold text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 rounded-xl transition-all shadow-sm"
                  />
                </div>
                {studentNameError && (
                  <p className="text-[11px] font-medium text-rose-500 mt-1 font-mono">{studentNameError}</p>
                )}
              </div>
            </div>
            </>}

            {trainerTestId && (
              <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-slate-900">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-blue-700">Published assessment</p>
                <h3 className="mt-1 text-base font-extrabold text-slate-950">{publishedTest?.title || (errorMsg ? 'Assessment unavailable' : 'Loading test details…')}</h3>
                <p className="mt-1 text-xs font-medium text-slate-700">
                  {publishedTest ? `${publishedTest.role_name || 'Assessment'} · ${publishedTest.question_count} questions · ${publishedTest.total_time} minutes` : 'This test will open here after its details load.'}
                </p>
                {publishedTest?.description && <p className="mt-2 text-sm">{publishedTest.description}</p>}
                {publishedTest?.starts_at && publishedTest.ends_at && (
                  <div className="mt-2 text-xs font-medium text-slate-700">
                    <p>{formatAssessmentSchedule(publishedTest.starts_at, publishedTest.ends_at)}</p>
                    {scheduledStatus === 'Upcoming' || scheduledStatus === 'Live' ? (
                      <p className="mt-1 font-semibold tabular-nums">{scheduledStatus === 'Upcoming' ? 'Starts in' : 'Closes in'}{' '}
                        {assessmentCountdown(scheduledStatus === 'Upcoming' ? publishedTest.starts_at : publishedTest.ends_at, publishedNow)}
                      </p>
                    ) : <p className="mt-1 font-semibold">This assessment is closed.</p>}
                  </div>
                )}
              </div>
            )}

            {/* Candidate Test Routing Preview Card */}
            {!trainerTestId && candidateLookupResult && candidateLookupResult.test && (
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 animate-fade-in shadow-sm text-black">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-black text-white font-bold flex items-center justify-center text-xs">
                      {candidateLookupResult.test.company_name?.slice(0, 2).toUpperCase() || 'TH'}
                    </div>
                    <div>
                      <h4 className="font-extrabold text-xs text-slate-900">{candidateLookupResult.test.company_name}</h4>
                      <p className="text-[11px] text-blue-600 font-medium">{candidateLookupResult.test.test_name}</p>
                    </div>
                  </div>
                  <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                    candidateLookupResult.test.window_state === 'active'
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : candidateLookupResult.test.window_state === 'upcoming'
                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                      : 'bg-rose-100 text-rose-800 border border-rose-300'
                  }`}>
                    {candidateLookupResult.test.window_state === 'active' ? '● DRIVE OPEN' : candidateLookupResult.test.window_state}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-500 block">Candidate</span>
                    <strong className="text-slate-900">{studentName || candidateLookupResult.candidate.full_name}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Roll Number</span>
                    <strong className="text-slate-900 font-mono">{candidateLookupResult.candidate.roll_number}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Track</span>
                    <strong className="text-blue-600 font-bold">{candidateLookupResult.candidate.assigned_role}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Duration</span>
                    <strong className="text-slate-900">{candidateLookupResult.test.duration_minutes} Minutes</strong>
                  </div>
                </div>

                <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-xs text-slate-800 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-600 flex-shrink-0" />
                  <span>{candidateLookupResult.test.window_message}</span>
                </div>

                {candidateLookupResult.submission && (
                  <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl flex items-center justify-between text-xs">
                    <span className="text-emerald-800 font-bold">Test Already Completed</span>
                    <span className="font-extrabold text-emerald-900">
                      Score: {candidateLookupResult.submission.total_marks} / {candidateLookupResult.submission.max_marks} ({candidateLookupResult.submission.percentage}%)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Standard Placement Track Indicator */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 text-xs text-slate-900 flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-2">
                <span>Assessment Track: <strong className="text-blue-700 font-bold">{publishedTest?.title || 'Standard Campus Placement Test'}</strong></span>
              </div>
              <span className="bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-extrabold px-2.5 py-1 rounded-md">
                {publishedTest ? `${publishedTest.question_count} Qs • ${publishedTest.total_time} Mins` : '62 Qs • 120 Mins'}
              </span>
            </div>

            {/* Branch / Department selector */}
            {!guest && <div className="pt-2">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Department / Branch
              </label>
              <select
                aria-label="Department or branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full bg-white border border-slate-300 p-3 text-xs font-semibold text-slate-800 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer shadow-sm"
              >
                <option value="CSE">Computer Science & Engineering (CSE)</option>
                <option value="AI_DS">Artificial Intelligence & Data Science (AI/DS)</option>
                <option value="CSM">CSE - AI & Machine Learning (CSM)</option>
                <option value="CSD">CSE - Data Science (CSD)</option>
                <option value="IT">Information Technology (IT)</option>
                <option value="ECE">Electronics & Communication (ECE)</option>
                <option value="EEE">Electrical & Electronics (EEE)</option>
                <option value="MECH">Mechanical Engineering</option>
              </select>
            </div>}
          </div>

          {errorMsg && (
            <div className="space-y-4 mb-6">
              <div className="bg-rose-50 border border-rose-200 p-4 rounded-xl text-xs text-rose-700 text-left flex items-start space-x-2 font-mono">
                <AlertTriangle className="w-4 h-4 flex-none" aria-hidden="true" />
                <div>
                  <span className="uppercase block font-bold text-[10px] mb-0.5">Assessment Setup Error:</span>
                  <p>{errorMsg}</p>
                </div>
              </div>
            </div>
          )}

          <Button 
            onClick={prepareAssessment}
            disabled={loadingQuestions || (trainerTestId
              ? hasAuthSession() && scheduledStatus !== 'Live' && scheduledStatus !== 'Ready'
              : lookupLoading || candidateLookupResult?.test?.window_state === 'upcoming')}
            className="w-full bg-black hover:bg-slate-800 text-white font-bold text-base py-4 rounded-xl border border-black shadow-sm active:scale-[0.99] transition-all disabled:opacity-50 cursor-pointer"
          >
            {loadingQuestions 
              ? 'Preparing Assessment...' 
              : !trainerTestId && candidateLookupResult?.test?.window_state === 'upcoming'
              ? '⏳ Test Not Started Yet (See Countdown Above)' 
            : trainerTestId ? 'Continue to Test Instructions →' : 'Begin Assessment Setup →'}
          </Button>
          </div>
        )
      )}

      {step === 'instructions' && (
        <div className="max-w-lg w-full bg-white border border-slate-200 p-8 rounded-3xl shadow-2xl space-y-6 animate-fade-in text-slate-800">
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Assessment Guidelines</h2>
          
          <div className="flex items-start gap-3 border-l-4 border-black pl-4 py-3 bg-slate-50 border border-slate-200 text-slate-900 text-xs rounded-r-xl">
            <ShieldAlert className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
            <p className="leading-relaxed">This system uses strict webcam and browser focus tracking. Any anomalous actions trigger warnings.</p>
          </div>

          <div className="text-sm text-slate-600 space-y-3.5 leading-relaxed">
            <ul className="space-y-3">
              <li className="flex items-start gap-3.5">
                <span className="text-blue-600 mt-1 select-none font-bold">▪</span>
                <span>Fullscreen is <strong className="text-slate-900 font-bold">strictly mandatory</strong>. Exiting will pause the test.</span>
              </li>
              <li className="flex items-start gap-3.5">
                <span className="text-blue-600 mt-1 select-none font-bold">▪</span>
                <span>Keep this tab open and in focus. Switching tabs, changing apps, or reloading pauses the test and records a violation. The timer keeps running.</span>
              </li>
              <li className="flex items-start gap-3.5">
                <span className="text-blue-600 mt-1 select-none font-bold">▪</span>
                <span><strong className="text-rose-600 font-bold">3 violations</strong> will result in immediate disqualification and auto-submission.</span>
              </li>
              <li className="flex items-start gap-3.5">
                <span className="text-blue-600 mt-1 select-none font-bold">▪</span>
                <span>Keep your camera connected and use a single display. Copy, paste, and drag-and-drop are blocked. Your face must stay in view.</span>
              </li>
              {examRuleLines(publishedTest).map(line => <li key={line} className="flex items-start gap-3.5">
                <span className="text-blue-600 mt-1 select-none font-bold">▪</span>
                <span>{line}</span>
              </li>)}
            </ul>
          </div>

          <Button 
            onClick={() => setStep('system_check')} 
            className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3.5 rounded-xl text-sm transition-all border border-black shadow-sm active:scale-[0.99]"
          >
            I Agree, Run Compatibility Check
          </Button>
        </div>
      )}

      {step === 'system_check' && (
        <div className="max-w-md w-full bg-white border border-slate-200 p-8 rounded-3xl shadow-2xl text-center space-y-6 animate-fade-in text-slate-800">
          <div className="w-16 h-16 bg-white border border-slate-200 rounded-2xl flex items-center justify-center mx-auto shadow-sm text-blue-600">
            <Monitor className="w-8 h-8 text-blue-600" />
          </div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">System Checks</h2>
          <div className="text-xs text-left bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3 leading-relaxed text-slate-700">
            <p>{isOffline ? 'You are offline. Reconnect before starting.' : 'Your browser is online.'}</p>
            <p>Verify your camera next. Your assessment timer starts after you enter fullscreen and the server confirms the attempt.</p>
          </div>

          <Button
            onClick={startCamera}
            className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3.5 rounded-xl text-sm transition-all border border-black shadow-sm active:scale-[0.99]"
          >
            Activate Proctor Webcam
          </Button>
          {cameraFailed && (
            <div role="alert" className="space-y-3 text-sm text-rose-700">
              <p>The camera did not start. Allow camera access in the browser and try again. If it still fails, tell the invigilator.</p>
              <Button variant="outline" className="w-full" onClick={() => { continueWithoutCamera(); setStep('fullscreen_gate'); }}>
                Continue without camera (invigilator is told)
              </Button>
            </div>
          )}
        </div>
      )}

      {step === 'camera_check' && (
        <div className="max-w-md w-full bg-white border border-slate-200 p-8 rounded-3xl shadow-2xl text-center space-y-5 animate-fade-in text-slate-800">
          <div className="w-16 h-16 bg-white border border-slate-200 rounded-2xl flex items-center justify-center mx-auto shadow-sm text-blue-600">
            <Video className="w-8 h-8 text-blue-600" />
          </div>
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Camera Calibration</h2>
            <p className="text-xs text-slate-500 mt-2 leading-relaxed">Adjust your lighting and ensure your face is fully visible inside the frame.</p>
          </div>
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-48 bg-slate-900 rounded-2xl border border-slate-200 object-cover scale-x-[-1]" />
          <Button 
            onClick={() => setStep('fullscreen_gate')} 
            className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3.5 rounded-xl text-sm transition-all border border-black shadow-sm active:scale-[0.99]"
          >
            Verify Camera & Proceed
          </Button>
          <button type="button" className="text-xs text-slate-500 underline" onClick={() => { continueWithoutCamera(); setStep('fullscreen_gate'); }}>
            No picture? Continue without camera (invigilator is told)
          </button>
        </div>
      )}

      {step === 'fullscreen_gate' && (
        <div className="max-w-md w-full bg-white border border-slate-200 p-8 rounded-3xl shadow-2xl text-center space-y-6 animate-fade-in text-slate-800">
          <div className="w-16 h-16 bg-white border border-slate-200 rounded-2xl flex items-center justify-center mx-auto shadow-sm text-blue-600 animate-bounce">
            <Maximize2 className="w-8 h-8 text-blue-600" />
          </div>
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">Secure Test Environment</h2>
            <p className="text-slate-500 text-xs mt-2 leading-relaxed">Start the timer in fullscreen. Your attempt is tied to this tab, so keep it open until you submit.</p>
          </div>
          {errorMsg && <p role="alert" className="text-sm text-rose-700">{errorMsg}</p>}
          <Button
            onClick={enterFullScreen}
            disabled={loadingQuestions || resumingExam}
            className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3.5 rounded-xl text-sm transition-all border border-black shadow-sm active:scale-[0.99]"
          >
            {loadingQuestions ? 'Confirming attempt…' : 'Lock Screen & Start Exam'}
          </Button>
          {errorMsg && (
            <Button variant="ghost" onClick={() => {
              streamRef.current?.getTracks().forEach(track => track.stop());
              streamRef.current = null;
              if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
              setErrorMsg(null);
              noCameraRef.current = false;
              setNoCamera(false);
              setStep('landing');
            }}>Return to setup</Button>
          )}
        </div>
      )}

      {step === 'test' && currentQuestion && (
        <>
        <div className="w-full h-screen flex flex-col md:flex-row gap-6 p-4 box-border bg-slate-50 text-slate-900 relative overscroll-none print:hidden">
          {/* Immediate Submitting Screen */}
          {isSubmitting && (
            <div className="fixed inset-0 bg-white/95 backdrop-blur-2xl flex flex-col items-center justify-center z-50 p-6 text-center space-y-4 animate-fade-in">
              <div className="w-16 h-16 border-4 border-black border-t-transparent rounded-full animate-spin"></div>
              <h2 className="text-2xl font-extrabold text-slate-900">Submitting Assessment...</h2>
              <p className="text-slate-500 text-sm max-w-sm">Finalizing answers, please wait...</p>
            </div>
          )}

          {(submissionError || timeExpired) && !isSubmitting && (
            <div role="alert" className={timeExpired
              ? 'fixed inset-0 z-[60] flex flex-col items-center justify-center bg-white/95 p-6 text-center text-rose-900'
              : 'fixed top-4 left-1/2 -translate-x-1/2 z-40 max-w-xl w-[calc(100%-2rem)] rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 shadow-lg'}>
              <p className="font-semibold">{timeExpired ? 'Time expired' : 'Submission not confirmed'}</p>
              <p className="mt-1">{submissionError || 'The server will finalize your last saved draft.'}</p>
              <Button
                type="button"
                onClick={() => void submitAssessment()}
                className="mt-3 bg-rose-700 text-white hover:bg-rose-800"
              >
                Retry submission
              </Button>
            </div>
          )}

          {/* Pause Lockdown screen */}
          {isPaused && !isSubmitting && !timeExpired && (
            <div role="dialog" aria-modal="true" aria-labelledby="assessment-paused" className="fixed inset-0 bg-slate-900 flex flex-col items-center justify-center z-50 p-6 text-center">
              <div className="w-20 h-20 bg-rose-500/10 border border-rose-500/30 rounded-3xl flex items-center justify-center mb-6 shadow-2xl animate-pulse">
                <AlertTriangle className="w-10 h-10 text-rose-500" />
              </div>
              <h2 id="assessment-paused" className="text-2xl font-black text-rose-400 mb-2">Assessment paused</h2>
              <p className="text-slate-300 text-sm max-w-md text-center mb-6 leading-relaxed">
                {proctorMessage} The timer is still running.
              </p>
              <p className="mb-4 text-sm text-slate-300">Violations confirmed by the server {violations} / 3</p>
              {errorMsg && <p role="alert" className="mb-4 text-sm text-rose-300">{errorMsg}</p>}
              <Button autoFocus disabled={resumingExam} onClick={enterFullScreen} className="bg-black hover:bg-slate-800 text-white font-bold px-8 py-3 rounded-xl border border-black shadow-sm">
                {resumingExam ? 'Checking assessment…' : 'Resume in fullscreen'}
              </Button>
              {cameraFailed && (
                <button type="button" className="mt-4 text-sm text-slate-300 underline" onClick={continueWithoutCamera}>
                  Camera still not working? Continue without it (invigilator is told)
                </button>
              )}
            </div>
          )}

          <div style={{ display: isPaused || isSubmitting || timeExpired ? 'none' : 'contents' }}>
          {/* Left panel: Question & Editor */}
          <div className="flex-1 flex flex-col bg-white border border-slate-200 rounded-3xl p-6 min-h-0 shadow-xl">
            {/* Dynamic Section Tabs */}
            <div className="flex border-b border-slate-200 mb-6 space-x-4 overflow-x-auto">
              {availableCategories.map((cat) => {
                const count = questions.filter(q => q.category === cat).length;
                const isSelected = (activeCat === cat);
                return (
                  <button
                    key={cat}
                    disabled={Boolean(openSection) && cat !== openSection}
                    onClick={() => {
                      setActiveSection(cat as any);
                      setCurrentIdx(0);
                    }}
                    className={`disabled:opacity-40 disabled:cursor-not-allowed pb-3 px-3 border-b-2 text-sm font-semibold transition-all whitespace-nowrap ${
                      isSelected
                        ? 'border-blue-600 text-blue-600 font-bold'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {cat.replace(/_/g, ' ')} ({count})
                  </button>
                );
              })}
            </div>

            {/* Header info with live Violation Counter & Company Badges */}
            <div className="flex justify-between items-center pb-4 border-b border-slate-200 mb-4 flex-wrap gap-2">
              <div className="flex items-center space-x-3 flex-wrap gap-y-2">
                <span className="bg-white text-blue-700 border border-slate-200 px-3 py-1 rounded-full text-xs font-semibold shadow-2xs">
                  {currentQuestion.section_name || currentQuestion.category} ➜ {currentQuestion.topic}
                </span>

                {/* Company Badges */}
                <div className="flex items-center gap-1.5">
                  {getQuestionCompanyTags(currentQuestion).map((comp) => (
                    <span key={comp} className="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-md text-[10px] font-bold shadow-sm flex items-center gap-1">
                      {comp}
                    </span>
                  ))}
                </div>
                
                {/* Live Violation Badge */}
                <div className={`px-3 py-1 rounded-full border flex items-center gap-1.5 text-xs font-mono font-bold transition-all ${
                  violations === 0 
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700' 
                    : violations < 3 
                    ? 'bg-amber-50 border-amber-200 text-amber-700 animate-pulse' 
                    : 'bg-rose-50 border-rose-200 text-rose-700 animate-bounce'
                }`}>
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Violations: {violations} / 3</span>
                </div>
              </div>
              <span className="text-slate-500 font-mono text-xs">
                Question {currentIdx + 1} of {activeQs.length} ({currentQuestion.marks} Marks • {currentQuestion.penalty
                  ? <strong className="text-rose-600 font-semibold">−{currentQuestion.penalty} if wrong</strong>
                  : <strong className="text-emerald-600 font-semibold">{currentQuestion.all_or_nothing ? 'All test cases must pass' : 'No Negative Marking'}</strong>})
              </span>
            </div>
            
            {/* Question description */}
            {currentQuestion.category === 'Coding' ? (
              <div className="flex-1 flex min-h-0 w-full overflow-hidden mt-2">
                <PanelGroup direction="horizontal">
                  {/* Left: Problem description & Examples */}
                  <Panel id="exam-problem-panel" order={1} defaultSize={38} minSize={25}>
                    <div className="h-full overflow-y-auto pr-4 space-y-4 select-text">
                      {renderCodingProblemStatement(currentQuestion.question)}
                      
                      {currentQuestion.examples && currentQuestion.examples.length > 0 && (
                        <div className="space-y-4 mt-6">
                          <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500 font-mono">Examples</h4>
                          {currentQuestion.examples.map((ex: any, idx: number) => (
                            <div 
                              key={idx} 
                              className="bg-slate-50 border border-slate-200 rounded-xl p-4 font-mono text-xs space-y-2.5 shadow-sm"
                            >
                              <p className="text-blue-600 font-bold">Example {idx + 1}:</p>
                              <div className="space-y-1.5 pl-2 border-l border-slate-200">
                                <p>
                                  <strong className="text-slate-600">Input:</strong>{' '}
                                  <span className="text-slate-800 whitespace-pre-wrap">{ex.input}</span>
                                </p>
                                <p>
                                  <strong className="text-slate-600">Output:</strong>{' '}
                                  <span className="text-emerald-600 font-bold whitespace-pre-wrap">{ex.expected ?? ex.output}</span>
                                </p>
                                {ex.explanation && (
                                  <p className="text-slate-500 leading-relaxed mt-1">
                                    <strong className="text-slate-600">Explanation:</strong> {ex.explanation}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                    </div>
                  </Panel>

                  <PanelResizeHandle className="w-1.5 bg-slate-200 hover:bg-blue-500 transition-all cursor-col-resize mx-2 rounded" />

                  {/* Right: Monaco Editor + Console */}
                  <Panel id="exam-code-column" order={2} defaultSize={62} minSize={40}>
                    <PanelGroup direction="vertical">
                      {/* Editor Panel */}
                      <Panel id="exam-editor-panel" order={1} defaultSize={65} minSize={40}>
                        <div className="h-full flex flex-col border border-slate-200 rounded-2xl overflow-hidden bg-slate-900">
                          <div className="flex justify-between items-center px-4 py-2 bg-slate-800 border-b border-slate-700 flex-none">
                            <select
                              value={selectedLang}
                              onChange={(e) => {
                                const language = e.target.value;
                                setSelectedLang(language);
                                setCodingSubmissions(prev => ({
                                  ...prev, [currentQuestion.id]: { ...prev[currentQuestion.id], language },
                                }));
                              }}
                              className="border border-slate-700 bg-slate-900 text-slate-200 rounded-lg px-2.5 py-1 text-xs outline-none cursor-pointer"
                            >
                              <option value="python">Python 3</option>
                              <option value="javascript">JavaScript</option>
                              <option value="cpp">C++ (GCC)</option>
                              <option value="java">Java</option>
                            </select>
                            <div className="flex items-center gap-2">
                              <Button onClick={handleRunCode} disabled={runningCode || submittingCode} size="sm" className="bg-slate-700 hover:bg-slate-600 text-white text-xs py-1 h-8 rounded-lg transition-all active:scale-[0.98] flex items-center gap-1">
                                <Play className="w-3 h-3" />
                                {runningCode ? 'Running...' : 'Run Sample'}
                              </Button>
                              {currentQuestion.server_graded && (
                                <Button onClick={handleSubmitCode} disabled={runningCode || submittingCode} size="sm" className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs py-1 h-8 rounded-lg transition-all active:scale-[0.98] flex items-center gap-1">
                                  <Upload className="w-3 h-3" />
                                  {submittingCode ? 'Grading…' : 'Submit Code'}
                                </Button>
                              )}
                            </div>
                          </div>
                          <div className="flex-1 min-h-0">
                            <Editor
                              height="100%"
                              language={selectedLang === 'cpp' ? 'cpp' : selectedLang === 'java' ? 'java' : selectedLang === 'python' ? 'python' : 'javascript'}
                              theme="vs-dark"
                              value={answers[currentQuestion.id] ?? getDefaultCodeTemplate(currentQuestion, selectedLang)}
                              onChange={(val) => {
                                const code = val || '';
                                setAnswers(prev => ({ ...prev, [currentQuestion.id]: code }));
                                setCodingSubmissions(prev => ({
                                  ...prev,
                                  [currentQuestion.id]: { code, language: selectedLang },
                                }));
                              }}
                              options={{
                                minimap: { enabled: false },
                                fontSize: 13,
                                tabSize: 4,
                                scrollBeyondLastLine: false,
                                automaticLayout: true,
                                padding: { top: 8, bottom: 8 }
                              }}
                            />
                          </div>
                        </div>
                      </Panel>

                      <PanelResizeHandle className="h-1.5 bg-slate-200 hover:bg-blue-500 transition-all cursor-row-resize my-2 rounded" />

                      {/* Console Output Panel */}
                      <Panel id="exam-console-panel" order={2} defaultSize={35} minSize={20}>
                        <div className="h-full bg-slate-900 border border-slate-700 p-4 rounded-2xl overflow-y-auto font-mono text-xs flex flex-col text-slate-200">
                          <div className="flex items-center justify-between mb-2 flex-none">
                            <span className="font-bold text-slate-400 uppercase tracking-widest text-[9px]">Execution Output</span>
                          </div>
                          <p role="status" className="mb-2 text-slate-300">
                            {currentQuestion.server_graded
                              ? codingReceipt
                                ? codingReceipt.code === answers[currentQuestion.id] && codingReceipt.language === selectedLang
                                  ? 'This version is graded.'
                                  : 'The last graded version counts. Submit again to grade your edits.'
                                : 'Submit Code to earn marks. You can submit up to five versions.'
                              : 'Your saved code goes to the placement team for review.'}
                          </p>
                          <div className="flex-1 overflow-y-auto min-h-0 space-y-2 text-[11px] leading-relaxed">
                            {compilationResult ? (
                              compilationResult.results && compilationResult.results.length > 0 ? (
                                compilationResult.results.map((r: any, idx: number) => (
                                  <div key={idx} className={`p-2.5 rounded-xl border ${r.passed ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-rose-500/30 bg-rose-500/5'}`}>
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className={`text-[9px] font-bold uppercase ${r.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                                        {r.passed ? '✓ Passed' : '✗ Failed'} — Case {idx + 1}
                                      </span>
                                    </div>
                                    {r.input && <p className="text-slate-400 whitespace-pre-wrap"><span className="text-slate-500">Input:</span> {r.input}</p>}
                                    <p className="text-slate-300"><span className="text-slate-500">Expected:</span> <span className="text-emerald-400">{r.expected}</span></p>
                                    <p className="text-slate-300"><span className="text-slate-500">Actual:</span> <span className={r.passed ? 'text-emerald-400' : 'text-rose-400'}>{r.actual}</span></p>
                                  </div>
                                ))
                              ) : (
                                <pre className="text-slate-300 whitespace-pre-wrap font-mono">{compilationResult.raw_output || 'Completed successfully.'}</pre>
                              )
                            ) : (
                              <span className="text-slate-500">Run Sample to check your output against the public example.</span>
                            )}
                          </div>
                        </div>
                      </Panel>
                    </PanelGroup>
                  </Panel>
                </PanelGroup>
              </div>
            ) : (currentQuestion.question_type === 'scenario' || currentQuestion.category === 'Real-World Scenarios' || (!currentQuestion.options && currentQuestion.marks >= 10)) ? (
              <div className="flex-1 overflow-y-auto mb-6 pr-2 space-y-5 select-text">
                {/* Scenario Header Banner */}
                <div className="bg-black text-white rounded-2xl p-5 shadow-md border border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="bg-slate-900 text-blue-400 border border-blue-500/40 text-[10px] uppercase font-bold tracking-widest px-3 py-1 rounded-full flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-amber-400" /> Real-World Engineering Scenario
                    </span>
                    <span className="bg-amber-400/20 text-amber-200 border border-amber-300/40 text-xs font-bold px-3 py-1 rounded-full font-mono">
                      {currentQuestion.marks} Marks • Step-by-Step Architecture
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-white tracking-tight">
                    {currentQuestion.topic || 'Engineering Architecture Challenge'}
                  </h3>
                  <p className="text-slate-300 text-xs mt-1 leading-relaxed">
                    Provide a structured, step-by-step engineering answer (150–400 words recommended). Evaluators score for architecture clarity, edge cases, security, and production observability.
                  </p>
                </div>

                {/* Scenario Problem Statement */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
                  <div className="text-sm md:text-base text-slate-800 leading-relaxed whitespace-pre-line font-medium">
                    {currentQuestion.question}
                  </div>

                </div>

                {/* Candidate Solution Workspace */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <span>✍️ Candidate Architecture & Technical Solution:</span>
                    </label>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                        (answers[currentQuestion.id] || '').trim().split(/\s+/).filter(Boolean).length >= 150
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}>
                        Words: {(answers[currentQuestion.id] || '').trim().split(/\s+/).filter(Boolean).length} / 150 min
                      </span>
                      {answers[currentQuestion.id] && (
                        <span className="text-emerald-600 text-[11px] font-semibold flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Auto-saved
                        </span>
                      )}
                    </div>
                  </div>

                  <textarea
                    value={answers[currentQuestion.id] || ''}
                    onChange={(e) => setAnswers(prev => ({ ...prev, [currentQuestion.id]: e.target.value }))}
                    rows={16}
                    placeholder="Write your complete engineering solution here (150–400 words recommended). Explain your step-by-step approach, architecture flow, implementation details, edge cases, and production reliability..."
                    className="w-full bg-slate-50/70 border border-slate-300 p-4 font-mono text-xs md:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white rounded-xl transition-all shadow-inner leading-relaxed resize-y"
                  />

                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>Tip: Write a structured, production-ready solution covering all scenario requirements.</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!answers[currentQuestion.id]) {
                          setAnswers(prev => ({
                            ...prev,
                            [currentQuestion.id]: `### 1. Architecture Flow & Component Design\n\n\n### 2. Transport & Backend Integration\n\n\n### 3. Edge Cases & Fault Tolerance\n\n\n### 4. Production Reliability & Observability\n`
                          }));
                        }
                      }}
                      className="text-blue-600 hover:text-blue-800 font-semibold underline cursor-pointer"
                    >
                      Insert Structured Template
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto mb-6 text-base leading-relaxed pr-2 space-y-4 select-text">
                {renderQuestionStem(currentQuestion.question)}

                {/* Pictorial / case-based image */}
                <QuestionImage question={currentQuestion} />

                {/* Auto-generated chart for chart-related questions */}
                <AutoChart questionText={currentQuestion.question} />
                
                {currentQuestion.options && (
                  <div className="grid grid-cols-1 gap-3 mt-6">
                    {['A', 'B', 'C', 'D'].map((optKey, oIdx) => {
                      const optText = currentQuestion.options?.[oIdx];
                      if (!optText) return null;
                      const isSelected = answers[currentQuestion.id] === optKey;
                      
                      return (
                        <button
                          key={optKey}
                          onClick={() => setAnswers(prev => ({ ...prev, [currentQuestion.id]: optKey }))}
                          className={`p-4 rounded-2xl text-left border text-sm md:text-base transition-all flex items-center space-x-3.5 shadow-sm ${
                            isSelected 
                              ? 'bg-slate-100 border-2 border-black text-black font-bold shadow-xs' 
                              : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <span className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs transition-all ${
                            isSelected ? 'bg-black text-white shadow-md' : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}>{optKey}</span>
                          <span className="flex-1 leading-relaxed">{optText}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Navigation buttons */}
            <div className="flex justify-between items-center pt-4 border-t border-slate-200 mt-auto">
              <Button
                variant="outline"
                disabled={currentIdx === 0 && (Boolean(openSection) || activeCat === availableCategories[0])}
                onClick={handlePrev}
                className="border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl"
              >
                <ChevronLeft className="w-4 h-4 mr-1" /> Previous
              </Button>

              <div className="flex items-center space-x-2">
                <Button
                  variant="ghost"
                  onClick={() => setMarkedForReview(prev => ({ ...prev, [currentQuestion.id]: !prev[currentQuestion.id] }))}
                  className={`text-xs rounded-xl ${markedForReview[currentQuestion.id] ? 'text-purple-700 font-semibold bg-purple-50 border border-purple-200' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  <Bookmark className="w-4 h-4 mr-1" /> Mark Review
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setAnswers(prev => {
                    const next = { ...prev };
                    delete next[currentQuestion.id];
                    return next;
                  })}
                  className="text-xs text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl"
                >
                  <RotateCcw className="w-4 h-4 mr-1" /> Clear Answer
                </Button>
              </div>

              <Button
                disabled={currentIdx === activeQs.length - 1 && (Boolean(openSection) || activeCat === availableCategories[availableCategories.length - 1])}
                onClick={handleNext}
                className="bg-black hover:bg-slate-800 text-white font-bold rounded-xl border border-black shadow-sm"
              >
                Save & Next <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </div>

          {/* Right panel: Palette & Proctor camera */}
          <div className="w-full md:w-80 flex flex-col space-y-6">
            
            {/* Live Timer details */}
            <div className="bg-white border border-slate-200 p-5 rounded-3xl text-center shadow-lg">
              <span className="text-[10px] text-slate-500 uppercase tracking-widest font-mono font-bold">{openSection ? `${openSection} · time left` : 'Time Remaining'}</span>
              <p className="text-3xl font-mono font-black text-blue-600 mt-1">{formatTime(openSection ? sectionLeft : timeLeft)}</p>
              {openSection && <p className="text-xs text-slate-500">Section {sectionIndex + 1} of {sectionClock.length} · whole test {formatTime(timeLeft)}</p>}
              <p role="status" className="text-xs text-slate-600 mt-1">{draftMessage}</p>
            </div>

            {/* Float proctored Webcam */}
            <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden p-3 relative shadow-lg">
              <div className="absolute top-4 left-4 bg-emerald-500 w-2.5 h-2.5 rounded-full animate-ping" />
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-36 bg-slate-900 rounded-2xl object-cover scale-x-[-1] border border-slate-200" />
              <p className="text-[9px] text-center text-slate-500 mt-2 font-mono uppercase tracking-wider font-bold">{noCamera ? 'No camera · invigilator is told' : model ? 'Camera and face check on' : 'Camera on · face check loading'}</p>
            </div>

            {/* Question Palette grid */}
            <div className="bg-white border border-slate-200 p-5 rounded-3xl flex-1 flex flex-col min-h-[340px] shadow-lg">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-3">
                <span className="text-xs font-extrabold text-slate-900 tracking-wide">Question Palette</span>
                <span className="text-[10px] font-mono text-slate-500 font-bold">{currentIdx + 1} / {activeQs.length}</span>
              </div>
              
              {/* Section quick switcher */}
              {availableCategories.length > 1 && (
                <div className="flex flex-col gap-1.5 mb-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono">Test Sections:</span>
                  <div className="grid grid-cols-1 gap-1">
                    {availableCategories.map((cat) => {
                      const catQs = questions.filter(q => q.category === cat);
                      const isSelected = activeCat === cat;
                      const isScenario = cat.toLowerCase().includes('scenario');
                      return (
                        <button
                          key={cat}
                          type="button"
                          disabled={Boolean(openSection) && cat !== openSection}
                          onClick={() => {
                            setActiveSection(cat as any);
                            setCurrentIdx(0);
                          }}
                          className={`disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs transition-all font-semibold ${
                            isSelected
                              ? 'bg-black text-white border-black shadow-sm'
                              : isScenario
                              ? 'bg-amber-50/90 hover:bg-amber-100 text-amber-900 border-amber-300 font-bold'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <span>{isScenario ? '⚡' : ''}</span>
                            <span className="truncate">{cat.replace(/_/g, ' ')}</span>
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${
                            isSelected ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 border border-slate-200'
                          }`}>
                            {catQs.length} Qs
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-5 gap-2 overflow-y-auto max-h-[220px] pr-1.5 min-h-0 flex-1">
                {activeQs.map((q, idx) => {
                  const hasAnswered = (answers[q.id] !== undefined && answers[q.id] !== '') || Boolean(codingSubmissions[q.id]?.code);
                  const isFlagged = Boolean(markedForReview[q.id]);
                  const hasVisited = Boolean(visited[q.id]);
                  const isCurrent = currentIdx === idx;

                  let itemStyle = 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100';
                  if (isCurrent) {
                    itemStyle = 'border-black bg-black text-white font-black shadow-md ring-2 ring-slate-300';
                  } else if (isFlagged && hasAnswered) {
                    itemStyle = 'border-purple-300 bg-purple-50 text-purple-800 font-bold';
                  } else if (isFlagged) {
                    itemStyle = 'border-amber-300 bg-amber-50 text-amber-800 font-bold';
                  } else if (hasAnswered) {
                    itemStyle = 'border-emerald-300 bg-emerald-50 text-emerald-800 font-bold';
                  } else if (hasVisited) {
                    itemStyle = 'border-rose-200 bg-rose-50 text-rose-700 font-semibold';
                  }

                  return (
                    <button
                      key={q.id}
                      onClick={() => setCurrentIdx(idx)}
                      className={`w-10 h-10 rounded-xl border text-xs flex flex-col items-center justify-center relative transition-all ${itemStyle}`}
                    >
                      <span>{idx + 1}</span>
                      {isFlagged && (
                        <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-mark-400 ring-2 ring-white" aria-label="Flagged for review" />
                      )}
                      {hasAnswered && !isFlagged && (
                        <span className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      )}
                    </button>
                  );
                })}
              </div>

              {openSection && beforeLastSection ? (() => {
                const left = questions.filter(q => q.category === openSection
                  && !((answers[q.id] !== undefined && answers[q.id] !== '') || Boolean(codingSubmissions[q.id]?.code))).length;
                return (
                  <div className="mt-4 space-y-2">
                    <Button
                      onClick={() => { setFinishSectionError(''); setShowFinishSection(true); }}
                      disabled={left > 0 || finishingSection || isSubmitting || submittingCode}
                      className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3 rounded-xl border border-black shadow-sm transition-all"
                    >
                      <ArrowRight className="w-4 h-4 mr-2" />
                      {finishingSection ? 'Moving on...' : `Finish ${openSection} and continue`}
                    </Button>
                    <p role="status" className="text-xs text-slate-600 leading-relaxed">
                      {left > 0
                        ? `Answer all questions in this section to move on early (${left} left). Otherwise the next section opens when this one's time ends.`
                        : 'All questions answered. You can move on now; the next section starts with its full time.'}
                    </p>
                  </div>
                );
              })() : (
                <Button
                  onClick={() => setShowSubmitModal(true)}
                  disabled={isSubmitting || submittingCode || beforeLastSection}
                  className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3 rounded-xl mt-4 border border-black shadow-sm transition-all"
                >
                  <Send className="w-4 h-4 mr-2" />
                  {isSubmitting ? 'Submitting Assessment...' : beforeLastSection ? 'Submit in the last section' : 'Submit Assessment'}
                </Button>
              )}
            </div>
          </div>
          </div>
        </div>

        {/* ── Finish-section confirmation (in the page: a browser dialog would count as leaving it) ── */}
        {showFinishSection && openSection && !isPaused && !timeExpired && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="finish-section-title"
                 className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-md p-7 space-y-4 text-slate-800">
              <h3 id="finish-section-title" className="text-lg font-extrabold text-slate-900">Finish {openSection}?</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                You won&apos;t be able to come back to {openSection} or change its answers.
                {' '}{sectionClock[sectionIndex + 1]?.name} starts right away with its full time.
              </p>
              {finishSectionError && <p role="alert" className="text-sm text-rose-700">{finishSectionError}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowFinishSection(false)} disabled={finishingSection}>
                  Stay in {openSection}
                </Button>
                <Button onClick={() => void finishSectionEarly()} disabled={finishingSection}
                        className="bg-black hover:bg-slate-800 text-white">
                  {finishingSection ? 'Moving on...' : 'Finish and continue'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* ── Custom Submit Confirmation Modal ───────────────────────────── */}
        {showSubmitModal && !isPaused && !timeExpired && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-md p-7 space-y-5 animate-fade-in text-slate-800">
              {/* Header */}
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center flex-shrink-0">
                  <Send className="w-5 h-5 text-black" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900 leading-tight">Submit Assessment?</h3>
                  <p className="text-xs text-slate-500 mt-0.5">This action cannot be undone</p>
                </div>
              </div>

              {/* Stats summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-sm">
                {(() => {
                  const attempted = answeredCount;
                  const total = questions.length;
                  const unattempted = total - attempted;
                  return (
                    <>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-600">Total Questions</span>
                        <span className="font-bold text-slate-900">{total}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-emerald-700">Answered</span>
                        <span className="font-bold text-emerald-700">{attempted}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-amber-700">Not Answered</span>
                        <span className="font-bold text-amber-700">{unattempted}</span>
                      </div>
                      <div className="flex justify-between items-center border-t border-slate-200 pt-2 mt-1">
                        <span className="text-slate-600">Violations Recorded</span>
                        <span className={`font-bold ${violations > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{violations} / 3</span>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Warning if unattempted */}
              {(hasGradedCoding || answeredCount < questions.length) && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{hasGradedCoding
                    ? 'Your most recent graded version of each coding answer counts. Use Submit Code to grade any remaining edits.'
                    : 'You have unattempted questions. Once submitted, you cannot go back to answer them.'}</span>
                </div>
              )}

              {/* Action buttons */}
              <div className="flex gap-3 pt-1">
                <button
                  onClick={async () => {
                    setShowSubmitModal(false);
                    await enterFullScreen();
                  }}
                  className="flex-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 font-bold py-3 rounded-xl text-sm transition-all active:scale-[0.98]"
                >
                  ← Go Back to Exam
                </button>
                <button
                  onClick={() => {
                    setShowSubmitModal(false);
                    submitAssessment();
                  }}
                  disabled={isSubmitting || submittingCode}
                  className="flex-1 bg-black hover:bg-slate-800 disabled:opacity-50 text-white font-bold py-3 rounded-xl text-sm transition-all active:scale-[0.98] border border-black shadow-sm"
                >
                  {isSubmitting ? 'Submitting...' : 'Yes, Submit Final'}
                </button>
              </div>
            </div>
          </div>
        )}
        </>
      )}

      {step === 'score' && (
        <div className="max-w-3xl w-full bg-white border border-slate-200 p-8 sm:p-10 rounded-3xl shadow-2xl space-y-7 animate-fade-in text-slate-800 my-8 text-center">
          {assessmentStatus === 'disqualified' ? (
            <div className="bg-rose-50 border border-rose-200 p-6 rounded-2xl text-center space-y-2">
              <XCircle className="w-16 h-16 text-rose-600 mx-auto animate-pulse" />
              <h2 className="text-2xl font-extrabold tracking-tight text-rose-700">Assessment Disqualified</h2>
              <p className="text-sm text-slate-600">The server kept your saved answers and recorded the proctoring outcome.</p>
            </div>
          ) : (
            <div className="text-center space-y-3">
              <div className="w-16 h-16 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-9 h-9 text-emerald-600" />
              </div>
              <h2 className="text-3xl font-black tracking-tight text-slate-900">
                {assessmentStatus === 'auto_submitted' ? 'Time Expired · Saved Answers Submitted' : 'Assessment Submitted'}
              </h2>
              <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                {isUploadedAssessment
                  ? 'Your responses have been recorded for your instructor.'
                  : 'Thank you for completing the Fixly Technical Assessment. Your responses and security telemetry have been recorded securely.'}
              </p>
            </div>
          )}

          {/* Candidate Submission Confirmation Cards (No Marks / Scores Shown) */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-left font-mono">
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-1">Candidate</span>
              <span className="text-sm font-extrabold text-slate-900 block truncate">{studentName || 'Candidate'}</span>
            </div>
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-1">Roll Number</span>
              <span className="text-sm font-extrabold text-blue-600 block break-all">{guest?.display_roll || rollNumber || '-'}</span>
            </div>
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-1">Assigned Track</span>
              <span className="text-xs font-extrabold text-slate-900 block truncate">{assignedRole || 'Mobile App Developer Intern'}</span>
            </div>
            <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-200">
              <span className="text-[10px] text-emerald-700 block uppercase font-bold tracking-wider mb-1">Attempted</span>
              <span className="text-sm font-extrabold text-emerald-800">
                {isUploadedAssessment ? resultsData?.attempted ?? 0 : Object.values(answers).filter(Boolean).length}{' '}
                <span className="text-xs text-emerald-600 font-normal">/ {isUploadedAssessment ? resultsData?.question_count ?? 0 : questions.length}</span>
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 text-xs text-left space-y-2 text-slate-700 shadow-xs">
            <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>Next Steps & Evaluation</span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              {isUploadedAssessment
                ? 'Contact your instructor if you have questions about this assessment.'
                : 'Your test responses and code submissions are securely stored in the evaluation database. The Fixly recruitment team and college placement coordinators will assess results and contact shortlisted candidates directly.'}
            </p>
          </div>

          {/* ── Candidate Feedback Status / Action Banner (White & Blue Theme) ───────────────────────────── */}
          {feedbackSubmitted ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between text-xs text-emerald-900 shadow-sm animate-fade-in my-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 border border-emerald-300 flex items-center justify-center text-emerald-700 flex-shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <span className="font-bold text-slate-900 block text-sm">Feedback Recorded ({feedbackRating} / 5 Stars)</span>
                  <span className="text-slate-600">Thank you! Your assessment feedback was submitted successfully.</span>
                </div>
              </div>
              <button
                onClick={() => setShowFeedbackModal(true)}
                className="text-emerald-700 hover:text-emerald-900 font-bold px-3 py-1.5 rounded-lg bg-white border border-emerald-200 hover:bg-emerald-50 transition-all shadow-sm cursor-pointer"
              >
                View Feedback
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-4.5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-900 shadow-xs animate-fade-in my-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-blue-600 flex-shrink-0">
                  <Star className="w-5 h-5 fill-blue-600 text-blue-600" />
                </div>
                <div className="text-left">
                  <span className="font-extrabold text-slate-900 block text-sm">How was your assessment experience?</span>
                  <span className="text-slate-500">Rate your test flow (1 to 5 stars) and share your comments with the team.</span>
                </div>
              </div>
              <button
                onClick={() => setShowFeedbackModal(true)}
                className="bg-black hover:bg-slate-800 text-white font-bold px-5 py-2.5 rounded-xl transition-all border border-black shadow-sm flex items-center gap-2 flex-shrink-0 cursor-pointer text-xs"
              >
                <span>Rate Experience</span>
                <Sparkles className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* ── Candidate Feedback Pop-Up Modal (White & Blue Theme) ───────────────────────────── */}
          {showFeedbackModal && (
            <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
              <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl max-w-lg w-full p-6 sm:p-8 animate-scale-in text-slate-800 relative text-left">
                {/* Close 'X' button */}
                <button
                  onClick={() => setShowFeedbackModal(false)}
                  className="absolute top-5 right-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-all cursor-pointer"
                  aria-label="Close Feedback Popup"
                >
                  <X className="w-4 h-4" />
                </button>

                {feedbackSubmitted ? (
                  /* Success confirmation state */
                  <div className="py-6 text-center space-y-4 animate-scale-in">
                    <div className="w-16 h-16 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-center mx-auto text-emerald-600 shadow-sm">
                      <CheckCircle2 className="w-9 h-9" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center justify-center gap-2">
                        <span>Thank You for Your Feedback!</span>
                        <Sparkles className="w-5 h-5 text-amber-500 animate-pulse" />
                      </h3>
                      <p className="text-sm text-slate-600 max-w-sm mx-auto leading-relaxed">
                        Your rating and thoughts have been recorded. We appreciate your valuable input!
                      </p>
                    </div>

                    <div className="inline-flex items-center gap-2 bg-white border border-slate-200 px-4 py-2 rounded-xl text-xs font-semibold text-slate-900 shadow-xs">
                      <span className="text-slate-600">Your Rating:</span>
                      <div className="flex text-amber-400">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            className={`w-4 h-4 ${s <= feedbackRating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
                          />
                        ))}
                      </div>
                      <span className="font-bold text-slate-900">({feedbackRating} / 5 Stars)</span>
                    </div>

                    <div className="pt-3">
                      <Button
                        onClick={() => setShowFeedbackModal(false)}
                        className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3.5 rounded-xl border border-black shadow-sm text-sm transition-all cursor-pointer"
                      >
                        Close Feedback
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* Feedback interactive form in White & Blue */
                  <div className="space-y-6">
                    {/* Header */}
                    <div className="flex items-center gap-3.5 pr-8">
                      <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-blue-600 shadow-sm flex-shrink-0">
                        <Sparkles className="w-6 h-6 animate-pulse" />
                      </div>
                      <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">
                          Candidate Feedback
                        </span>
                        <h3 className="text-xl font-extrabold text-slate-900 tracking-tight">
                          Rate Your Assessment Experience
                        </h3>
                      </div>
                    </div>

                    {/* 1 to 5 Star Rating Widget (Initially Empty) */}
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-center space-y-3">
                      <div className="flex items-center justify-center gap-2">
                        {[1, 2, 3, 4, 5].map((star) => {
                          const isHighlighted = (feedbackHoverRating || feedbackRating) >= star;
                          return (
                            <button
                              key={star}
                              type="button"
                              onMouseEnter={() => setFeedbackHoverRating(star)}
                              onMouseLeave={() => setFeedbackHoverRating(0)}
                              onClick={() => setFeedbackRating(star)}
                              className="p-1.5 rounded-xl focus:outline-none transition-all duration-200 transform hover:scale-125 active:scale-95 cursor-pointer"
                              aria-label={`Rate ${star} star`}
                            >
                              <Star
                                className={`w-10 h-10 transition-all duration-200 ${
                                  isHighlighted
                                    ? 'fill-amber-400 text-amber-400 drop-shadow-[0_0_10px_rgba(251,191,36,0.6)] animate-star-pop'
                                    : 'text-slate-300 hover:text-amber-300'
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>

                      <div>
                        {feedbackRating === 0 && feedbackHoverRating === 0 ? (
                          <p className="text-xs font-semibold text-slate-500">
                            Tap a star to rate from 1 to 5 stars
                          </p>
                        ) : (
                          <div className="animate-fade-in space-y-0.5">
                            <span className="font-extrabold text-sm text-blue-900 block">
                              {(feedbackHoverRating || feedbackRating) === 5 && 'Outstanding Experience (5/5)'}
                              {(feedbackHoverRating || feedbackRating) === 4 && 'Very Good Experience (4/5)'}
                              {(feedbackHoverRating || feedbackRating) === 3 && 'Good Experience (3/5)'}
                              {(feedbackHoverRating || feedbackRating) === 2 && 'Fair Experience (2/5)'}
                              {(feedbackHoverRating || feedbackRating) === 1 && 'Needs Improvement (1/5)'}
                            </span>
                            <span className="text-xs text-slate-500">
                              {(feedbackHoverRating || feedbackRating) === 5 && 'Seamless platform, clear questions, and smooth exam flow'}
                              {(feedbackHoverRating || feedbackRating) === 4 && 'Solid test structure, clear interface, and responsive assessment'}
                              {(feedbackHoverRating || feedbackRating) === 3 && 'Standard assessment process with expected test quality'}
                              {(feedbackHoverRating || feedbackRating) === 2 && 'Found some areas challenging or encountered slight friction'}
                              {(feedbackHoverRating || feedbackRating) === 1 && 'Faced technical hurdles or unclear assessment experience'}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Optional Comments Box */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center">
                        <label className="block text-xs font-bold text-slate-700">
                          Comments & Suggestions <span className="text-slate-400 font-normal">(Optional)</span>
                        </label>
                        <span className="text-[11px] text-slate-400 font-mono">
                          {feedbackComments.length} / 500
                        </span>
                      </div>
                      <textarea
                        value={feedbackComments}
                        onChange={(e) => setFeedbackComments(e.target.value.slice(0, 500))}
                        placeholder="Share any thoughts on question difficulty, platform smoothness, or suggestions for the recruitment team... (Optional)"
                        rows={3}
                        className="w-full bg-slate-50 border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 rounded-2xl p-3.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all resize-none shadow-sm"
                      />
                    </div>

                    {/* Action Buttons */}
                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowFeedbackModal(false)}
                        className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-3 rounded-xl text-sm transition-all cursor-pointer border border-slate-200"
                      >
                        Skip
                      </button>

                      <button
                        type="button"
                        onClick={handleFeedbackSubmit}
                        disabled={isSubmittingFeedback || feedbackRating === 0}
                        className="flex-1 bg-black hover:bg-slate-800 disabled:opacity-40 text-white font-bold py-3 rounded-xl text-sm border border-black shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {isSubmittingFeedback ? (
                          <>
                            <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Submitting...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit Feedback</span>
                            <Sparkles className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="pt-2">
            <Button onClick={() => {
              writeAttemptStorage(attemptStorageKey(rollNumber.trim().toUpperCase()), null);
              requestedAttemptRef.current = null;
              resultReceivedRef.current = false;
              setStep('landing');
            }} className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-3.5 px-6 rounded-xl border border-slate-300 text-sm transition-all">
              Return to Landing Portal
            </Button>
          </div>
        </div>
      )}

      {/* ── Bulk Assign Candidates Modal ───────────────────────────── */}
      {showBulkAssignModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 space-y-4 animate-scale-in text-left">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-black text-white flex items-center justify-center text-sm font-black">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">Bulk Assign Candidates</h3>
                  <p className="text-[11px] text-slate-500">Quickly enroll multiple candidates into active assessment</p>
                </div>
              </div>
              <button
                onClick={() => setShowBulkAssignModal(false)}
                className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-700 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">
                Candidate Roll Numbers or Emails:
              </label>
              <textarea
                value={bulkAssignInput}
                onChange={(e) => setBulkAssignInput(e.target.value)}
                placeholder="Paste candidate roll numbers or emails (one per line or comma-separated):&#10;21KD1A0501&#10;21KD1A0502@hitam.org&#10;21KD1A0503"
                rows={6}
                className="w-full bg-slate-50 border border-slate-300 text-xs p-3 rounded-xl font-mono text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              />
              <span className="text-[10px] text-slate-400 block">
                Accepts roll numbers (e.g. 21KD1A0501) or full emails. Missing domains default to @hitam.org.
              </span>
            </div>

            {bulkAssignResult && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 space-y-1">
                <span className="font-bold block">Enrolled Successfully!</span>
                <p>{bulkAssignResult.message}</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowBulkAssignModal(false)}
                className="rounded-xl text-xs"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={bulkAssignLoading || !bulkAssignInput.trim()}
                onClick={handleBulkAssign}
                className="bg-black hover:bg-slate-800 text-white rounded-xl text-xs font-bold"
              >
                {bulkAssignLoading ? "Enrolling..." : "Enroll Candidates →"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
