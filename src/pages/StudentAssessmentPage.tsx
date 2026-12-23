import { authorizedFetch, clearAuthSession, getAuthHeaders, getAuthToken, hasAuthSession, logoutAuthSession, refreshAuthSession } from '@/utils/apiAuth';
import { linkCandidate } from '@/utils/linkCandidate';
import { examRuleLines } from '@/utils/examRules';
import { confirmDiscardAssessmentDraft } from '@/utils/adminAssessment';
import React, { useState, useEffect, useRef } from 'react';
import { ShieldAlert, Monitor, Video, Maximize2, CheckCircle2, XCircle, ChevronLeft, ChevronRight, Bookmark, RotateCcw, AlertTriangle, Send, Play, Upload, Star, X, Building2, Users, Calendar, Clock, Plus, Search, RefreshCw, FileText, Check, Lock, Unlock, Eye, ArrowRight, ExternalLink, Download, Filter, Code2, MessageSquare, Award, Trophy, Radio, Activity, BarChart2, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import Editor from '@monaco-editor/react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { runAndEvaluate } from '@/services/codeExecutionService';
import { PieChart, Pie, Cell, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar } from 'recharts';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import AdminAssessmentHub from './AdminAssessmentHub';
import { TOP_100_QUESTION_COUNT } from '@/data/top100Data';
import { WeekCoverageList } from '@/components/dashboard/WeeklyTests';
import { isWeeklyTestId, type WeeklyResult } from '@/utils/weeklyTests';
import {
  getProctorToken, hasExtendedDisplay, isViewportShrunk, lockAssessmentTab, readProctorEvents, storeProctorEvents,
  viewportDevicePixels,
  type ProctorEvent,
} from '@/utils/assessmentProctoring';
import {
  assessmentClockOffset, assessmentCountdown, formatAssessmentSchedule, publishedStatus,
  PublishedAssessment, useAssessmentClock,
} from '@/utils/scheduledAssessment';
import type { ActiveAttempt, AssessmentDraft, AssessmentResult, CodingSubmissions, GradedCoding, Question } from '@/types/assessmentExam';
import { readAttemptStorage, writeAttemptStorage } from '@/utils/attemptStorage';
import { useExamTimer } from '@/hooks/exam/useExamTimer';
import { useDraftAutosave, type ExamSyncRefs } from '@/hooks/exam/useDraftAutosave';
import { useSubmitAssessment } from '@/hooks/exam/useSubmitAssessment';
import {
  AutoChart, QuestionImage, getQuestionCompanyTags, renderCodingProblemStatement, renderFormattedInline, renderQuestionStem,
} from '@/components/exam/QuestionContent';
import { QuestionNavigator } from '@/components/exam/QuestionNavigator';
import { CodingPanel } from '@/components/exam/CodingPanel';
import { ExamResults } from '@/components/exam/ExamResults';
import { getDefaultCodeTemplate } from '@/utils/codeTemplates';
import { loadProctorModels } from '@/utils/proctorModels';


// Same limits as the server: flagged for review, then submitted and disqualified.
const FLAG_VIOLATIONS = 3;
const MAX_VIOLATIONS = 5;
const COPY_EVENT = 'copy_paste_attempt';
const PASTE_EVENT = 'paste_attempt';
const SHORTCUT_EVENTS = ['tab_switch_attempt', 'devtools_attempt', 'export_attempt'];
const SHRUNK_EVENT = 'viewport_shrunk';
// Blocked and logged, but the test carries on.
const WARNING_EVENTS = [COPY_EVENT, PASTE_EVENT, ...SHORTCUT_EVENTS, SHRUNK_EVENT];
const CLIPBOARD_WARNING = 'Copy and paste are blocked in this test. This is a warning. Pasting after leaving the test is a violation.';
const SHORTCUT_WARNING = 'Browser shortcuts are blocked in this test. This is a warning.';
const SHRUNK_WARNING = 'The test view got smaller. Close any browser side panel (Gemini, Copilot or an extension). This is a warning.';
const LEAVING_EVENTS = ['tab_switch', 'window_blur', 'fullscreen_exit', 'page_exit'];

const examFullscreenOptions: FullscreenOptions & { keyboardLock: 'browser' } = {
  navigationUI: 'hide',
  keyboardLock: 'browser',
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
    } else if (q.question_type === 'fill_blank') {
      // Graded by the server against the accepted answers, which the page never receives.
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

/** The student exam flow: landing, checks, the timed test and the score. */
export default function StudentAssessmentPage() {
  const trainerTestId = new URLSearchParams(window.location.search).get('trainerTestId');
  const isUploadedAssessment = Boolean(trainerTestId?.startsWith('scheduled-'));
  const isWeeklyTest = isWeeklyTestId(trainerTestId);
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
  const [pauseIsWarning, setPauseIsWarning] = useState(false);
  const [resumingExam, setResumingExam] = useState(false);
  const pausedRef = useRef(false);
  const focusInterruptionRef = useRef(false);
  // The interruption so far is only a warning (or not confirmed yet), so a real tab switch must still be sent.
  const softInterruptionRef = useRef(false);
  // Largest fullscreen viewport seen in this attempt, in device pixels.
  const viewportBaselineRef = useRef<{ width: number; height: number } | null>(null);
  const cameraInterruptedRef = useRef(false);
  const noCameraRef = useRef(false);
  const [noCamera, setNoCamera] = useState(false);
  const [cameraFailed, setCameraFailed] = useState(false);
  const displayInterruptedRef = useRef(false);
  const proctorTokenRef = useRef('');
  const releaseTabLockRef = useRef<(() => void) | null>(null);
  const pendingProctorEventsRef = useRef<ProctorEvent[]>([]);
  // True until the student types after leaving the test. Starts true so a reload cannot hide an earlier exit;
  // the server ignores it when the attempt has no such exit.
  const nothingTypedSinceLeavingRef = useRef(true);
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
  const {
    timeLeft, deadlineMs, timeExpired, sectionClock, sectionIndex, sectionLeft, openSection, beforeLastSection, updateDeadline,
  } = useExamTimer({
    active: step === 'test',
    attemptId,
    onExpire: () => {
      if (navigator.onLine) void submitAssessmentRef.current(true);
      else setSubmissionError('Time expired offline. The server will finalize the saved draft when you reconnect.');
    },
  });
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
  const [weeklyResult, setWeeklyResult] = useState<WeeklyResult | null>(null);
  const [model, setModel] = useState<any>(null);
  const [reportData, setReportData] = useState<any[]>([]);
  const [proctorWarning, setProctorWarning] = useState<string | null>(null);
  const [testWarning, setTestWarning] = useState<{ text: string } | null>(null);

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
    // Practice tests are listed only when asked for by id.
    const listUrl = trainerTestId.startsWith('scheduled-practice-')
      ? `/api/assessment/published-tests?test_id=${encodeURIComponent(trainerTestId)}`
      : '/api/assessment/published-tests';
    authorizedFetch(listUrl, { headers: getAuthHeaders() })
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
      if (data.attempt_id && data.attempt_id !== id) {
        // The server started a fresh attempt (for example after the placement team restarted the test).
        requestedAttemptRef.current = { roll, testId: trainerTestId, id: data.attempt_id };
        writeAttemptStorage(attemptStorageKey(roll), data.attempt_id);
      }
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

  useEffect(() => {
    attemptIdRef.current = attemptId;
    questionsRef.current = questions;
    answersRef.current = answers;
    codingRef.current = codingSubmissions;
    languageRef.current = selectedLang;
  }, [attemptId, questions, answers, codingSubmissions, selectedLang]);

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
    setWeeklyResult(result.weekly_assessment
      ? { score: result.score as WeeklyResult['score'], weeks: result.weeks ?? [], revise_topics: result.revise_topics ?? [] }
      : null);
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

  const syncRefs: ExamSyncRefs = {
    attemptIdRef, draftRevisionRef, savedDraftRef, savingDraftRef, isSubmittingRef, resultReceivedRef, proctorTokenRef, pausedRef,
  };
  const { saveDraftRef } = useDraftAutosave({
    refs: syncRefs,
    active: step === 'test',
    attemptId,
    rollNumber,
    answers,
    codingSubmissions,
    currentDraft,
    recover: recoverServerAttempt,
    flushProctorEvents,
    hasPendingProctorEvents: () => pendingProctorEventsRef.current.length > 0,
    setDraftMessage,
  });

  const submitAssessment = useSubmitAssessment({
    refs: syncRefs,
    questionsRef,
    languageRef,
    pendingProctorEventsRef,
    rollNumber,
    timeExpired,
    submittingCode,
    currentDraft,
    flushProctorEvents,
    recover: recoverServerAttempt,
    showResult: showAssessmentResult,
    setIsSubmitting,
    setSubmissionError,
    setShowSubmitModal,
  });

  const submitAssessmentRef = useRef(submitAssessment);
  useEffect(() => {
    submitAssessmentRef.current = submitAssessment;
  });

  useEffect(() => {
    if (step !== 'test' || !attemptId || !openSection) return;
    // Save the section that just ended before the server stops accepting it.
    setCurrentIdx(0);
    setShowSubmitModal(false);
    void saveDraftRef.current(attemptId, rollNumber);
  }, [openSection]);

  function pauseExam(message: string) {
    pausedRef.current = true;
    setProctorMessage(message);
    setPauseIsWarning(false);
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
        if (event.violation_type === PASTE_EVENT && data.counted) {
          setTestWarning(null);
          pauseExam('You tried to paste after leaving the test. This counts as a violation.');
        }
        if (!WARNING_EVENTS.includes(event.violation_type)) {
          const warningOnly = data.counted === false;
          setPauseIsWarning(warningOnly);
          if (!warningOnly) softInterruptionRef.current = false;
        }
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
    // The server finalizes at the last violation. Keep the queue bounded even offline.
    const waiting = pendingProctorEventsRef.current.filter(event => !WARNING_EVENTS.includes(event.violation_type));
    if (waiting.length < MAX_VIOLATIONS) queueProctorEvent(id, type, details);
    void flushProctorEvents();
  }

  function queueProctorEvent(id: string, type: string, details: string) {
    pendingProctorEventsRef.current.push({
      event_id: crypto.randomUUID(), violation_type: type, details,
      ...(type === PASTE_EVENT ? { nothing_typed_since_leaving: nothingTypedSinceLeavingRef.current } : {}),
    });
    storeProctorEvents(id, pendingProctorEventsRef.current);
  }

  /** Log a warning without pausing. The server may still count a paste that followed leaving the test. */
  function warnStudent(type: string, details: string, text: string) {
    const id = attemptIdRef.current;
    if (!id || resultReceivedRef.current) return;
    setTestWarning({ text });
    // One waiting event of each kind is enough, so warnings never crowd out violations.
    if (!pendingProctorEventsRef.current.some(event => event.violation_type === type)) {
      queueProctorEvent(id, type, details);
    }
    void flushProctorEvents();
  }

  useEffect(() => {
    if (!testWarning) return;
    const hide = window.setTimeout(() => setTestWarning(null), 5000);
    return () => window.clearTimeout(hide);
  }, [testWarning]);

  function interruptFocus(type: string, details: string) {
    if (focusInterruptionRef.current && !(type === 'tab_switch' && softInterruptionRef.current)) return;
    focusInterruptionRef.current = true;
    softInterruptionRef.current = ['window_blur', 'fullscreen_exit'].includes(type);
    if (LEAVING_EVENTS.includes(type)) nothingTypedSinceLeavingRef.current = true;
    recordViolation(type, details);
  }

  function hasLiveCamera() {
    // A candidate with a broken camera continues without one and is flagged for the invigilator.
    if (noCameraRef.current) return true;
    return streamRef.current?.getVideoTracks().some(track => track.readyState === 'live' && track.enabled) ?? false;
  }

  useEffect(() => {
    if (step !== 'test') return;

    viewportBaselineRef.current = document.fullscreenElement ? viewportDevicePixels() : null;
    const growViewportBaseline = () => {
      if (!document.fullscreenElement || document.hidden) return;
      const now = viewportDevicePixels();
      const base = viewportBaselineRef.current;
      viewportBaselineRef.current = base
        ? { width: Math.max(base.width, now.width), height: Math.max(base.height, now.height) }
        : now;
    };
    let viewShrunk = false;
    const checkFocus = () => {
      if (document.hidden) interruptFocus('tab_switch', 'The assessment tab was hidden.');
      else if (!document.fullscreenElement) interruptFocus('fullscreen_exit', 'The assessment exited fullscreen.');
      else {
        const wasShrunk = viewShrunk;
        viewShrunk = isViewportShrunk(viewportBaselineRef.current);
        if (viewShrunk && !wasShrunk) {
          warnStudent(SHRUNK_EVENT, 'The assessment view shrank. A browser side panel such as Gemini or Copilot may be open.', SHRUNK_WARNING);
        }
        if (!document.hasFocus()) onBlur();
      }
      growViewportBaseline();
    };
    // Browser AI panels are browser UI, so the page gets no event for them. Watch for their traces:
    // a narrower viewport when one docks.
    const pollFocus = () => {
      if (!pausedRef.current && !resultReceivedRef.current) checkFocus();
    };
    const onBlur = () => interruptFocus('window_blur', 'The assessment window lost focus.');
    const onLeave = () => interruptFocus('page_exit', 'The assessment page was left or reloaded.');
    const onOffline = () => {
      if (!resultReceivedRef.current) pauseExam('The connection was lost. Reconnect before continuing.');
    };
    const checkDevices = () => {
      if (resultReceivedRef.current) return;
      if (!hasLiveCamera() && !cameraInterruptedRef.current) {
        // A lost camera is not a violation: carry on without it and tell the invigilator.
        cameraInterruptedRef.current = true;
        noCameraRef.current = true;
        setNoCamera(true);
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
    window.addEventListener('resize', pollFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('popstate', onLeave);
    window.addEventListener('offline', onOffline);
    // Events can be missed (a panel that takes the mic but not the keyboard), so also poll.
    const deviceCheck = setInterval(() => {
      checkDevices();
      pollFocus();
    }, 1000);

    return () => {
      document.removeEventListener('visibilitychange', checkFocus);
      document.removeEventListener('fullscreenchange', checkFocus);
      window.removeEventListener('resize', pollFocus);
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
      if (navigation) warnStudent('tab_switch_attempt', 'A browser navigation shortcut was blocked.', SHORTCUT_WARNING);
      else if (screenshot) recordViolation('screenshot_attempt', 'A screen capture shortcut was detected.');
      else if (devtools) warnStudent('devtools_attempt', 'A developer tools shortcut was blocked.', SHORTCUT_WARNING);
      else if (clipboard) {
        const paste = key === 'v' || (key === 'insert' && e.shiftKey);
        warnStudent(paste ? PASTE_EVENT : COPY_EVENT, 'A clipboard action was blocked.', CLIPBOARD_WARNING);
      }
      else if (exportAttempt) warnStudent('export_attempt', 'A print or save shortcut was blocked.', SHORTCUT_WARNING);
    };

    // Only text that goes into an answer counts as typing, not Tab or the arrow keys.
    const onInput = (e: Event) => {
      const { inputType } = e as InputEvent;
      if (inputType?.startsWith('insert') && !/Paste|Drop|Yank/.test(inputType)) nothingTypedSinceLeavingRef.current = false;
    };
    const blockClipboard = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== 'dragover') {
        warnStudent(e.type === 'paste' ? PASTE_EVENT : COPY_EVENT, 'A clipboard or drag-and-drop action was blocked.', CLIPBOARD_WARNING);
      }
    };
    const blockContextMenu = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const blockPointerNavigation = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      warnStudent('tab_switch_attempt', 'A browser navigation button was blocked.', SHORTCUT_WARNING);
    };

    const clipboardEvents = ['copy', 'cut', 'paste', 'dragstart', 'dragover', 'drop'];
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('input', onInput, true);
    window.addEventListener('contextmenu', blockContextMenu, true);
    window.addEventListener('auxclick', blockPointerNavigation, true);
    clipboardEvents.forEach(type => window.addEventListener(type, blockClipboard, true));

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('input', onInput, true);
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

  // Fetch the face-presence model while the candidate reads the instructions, so it is ready
  // by the time the test starts. The detector below still reads it from window.blazeface.
  useEffect(() => {
    loadProctorModels().catch(error => console.error('Proctoring model could not load:', error));
  }, []);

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
      doc.text(`Proctoring Safety Status: ${violations} / ${MAX_VIOLATIONS} Violations Recorded (${isDisqualified ? 'DISQUALIFIED' : violations >= FLAG_VIOLATIONS ? 'FLAGGED FOR REVIEW' : 'PASSED CLEARANCE'})`, 26, y + 41);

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
    <div className="min-h-screen font-sans bg-white text-ink-950 flex flex-col items-center justify-center p-4 sm:p-6 select-none"
         onCopy={(e) => { e.preventDefault(); }}
         onPaste={(e) => { e.preventDefault(); }}
         onCut={(e) => { e.preventDefault(); }}
         onContextMenu={(e) => { e.preventDefault(); }}>
      
      {isOffline && (
        <div className="bg-[#0B1736] text-white font-semibold py-2 text-center text-xs w-full z-50 fixed top-0 left-0 flex items-center justify-center gap-2 border-b border-blue-900">
          <AlertTriangle className="w-4 h-4 text-mark-300" />
          <span>You are offline. Keep this tab open so pending changes can retry when you reconnect.</span>
        </div>
      )}

      {proctorWarning && (
        <div className="bg-redpen-700 text-white font-semibold py-2.5 text-center text-xs sm:text-sm w-full z-50 fixed top-0 left-0 flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{proctorWarning}</span>
        </div>
      )}

      {testWarning && step === 'test' && (
        <div role="status" className="bg-mark-100 text-ink-950 border border-mark-300 rounded-lg px-4 py-2.5 text-sm font-semibold z-50 fixed bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{testWarning.text}</span>
        </div>
      )}
      
      {step === 'landing' && (
          <div className="max-w-4xl w-full bg-white border border-ink-200 p-6 sm:p-10 rounded-lg text-ink-950 animate-fade-in my-8">
            <div className="flex flex-col sm:flex-row items-center sm:justify-between border-b-2 border-blue-700 pb-5 mb-6 gap-4">
              <div>
                <p className="font-mono text-xs font-medium text-blue-700">Placement test · HITAM CDC</p>
                <h1 className="mt-1 font-display text-3xl sm:text-4xl font-semibold tracking-[-0.02em] text-ink-950">
                  Before you start
                </h1>
              </div>
            </div>

            <div className="mb-8 grid gap-6 md:grid-cols-2">
              <section aria-labelledby="exam-time-and-sections" className="space-y-3 rounded-lg border border-ink-200 bg-paper-card p-5">
                <h2 id="exam-time-and-sections" className="font-heading text-lg font-semibold text-ink-950">Time and sections</h2>
                <div className="space-y-2 text-sm leading-relaxed text-ink-700">
                  <p>{trainerTestId
                    ? publishedTest
                      ? `You have ${publishedTest.total_time} minutes for ${publishedTest.question_count} questions.`
                      : 'Loading test duration and sections…'
                    : 'You have 120 minutes for aptitude, verbal, computer fundamentals and coding.'}</p>
                  {examRuleLines(publishedTest).map(line => <p key={line}>{line}</p>)}
                  <p>Submit before time runs out. At the deadline, the test submits the answers saved on the server.</p>
                  {isUploadedAssessment && !isWeeklyTest && <p>The placement team receives your result.</p>}
                  {isWeeklyTest && <p>You see your score, marks per week and the topics to revise as soon as you submit.</p>}
                </div>
              </section>
              <section aria-labelledby="exam-rules" className="space-y-3 rounded-lg border border-ink-200 bg-paper-card p-5">
                <h2 id="exam-rules" className="font-heading text-lg font-semibold text-ink-950">Test rules</h2>
                <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink-700">
                  <li>Stay in fullscreen and keep this tab in focus. Exiting fullscreen, switching tabs or apps, or leaving or reloading the page counts as a violation.</li>
                  <li>In the first 60 seconds, losing focus or exiting fullscreen is only a warning, so close any pop-ups then. Switching tabs counts from the start. The first time you leave or reload the page is a warning.</li>
                  <li>Close browser AI assistants and side panels (Gemini in Chrome, Copilot in Edge, extensions) before you start. If the test view shrinks, you get a warning. Clicking into a panel takes focus away from the test, which counts as a violation.</li>
                  <li>Browser shortcuts (new tab, reload, print, save, developer tools) are blocked and show a warning. Taking a screenshot counts as a violation.</li>
                  <li>Use one display. An extended display also counts as a violation. Camera problems do not count as violations.</li>
                  <li>Copy, cut, paste and drag-and-drop are blocked, even in the code editor. Trying shows a warning and is logged. Trying to paste after leaving the test counts as a violation.</li>
                  <li>A violation pauses the test while the timer keeps running. Your third violation flags your attempt for review by the placement team, who can cancel it or give it zero. Your fifth submits it and disqualifies you.</li>
                  <li>If you lose your internet connection, the test pauses and the timer keeps running. Keep this tab open, reconnect, then select Resume in fullscreen.</li>
                </ul>
              </section>
            </div>
          {/* Dynamic Candidate Identification Card */}
          <div className="bg-paper-card border border-ink-200 p-6 rounded-lg mb-6 space-y-4">
            {showCandidateLogin && (
              <HitamLoginModal
                isOpen={showCandidateLogin}
                onClose={() => setShowCandidateLogin(false)}
                studentRedirectTo={`/assessment${window.location.search}`}
              />
            )}
            {guest ? (
              <div className="space-y-2">
                <h3 className="font-heading text-sm font-semibold text-ink-900 border-b border-ink-200 pb-2">3. Your details</h3>
                <p className="text-sm font-semibold text-ink-950">{guest.name} · {guest.display_roll}{guest.branch ? ` · ${guest.branch}` : ''}{guest.section ? ` · Section ${guest.section}` : ''}</p>
                <a className="text-xs font-semibold text-blue-700 underline" href={`/join/${encodeURIComponent(guest.guest_test_id)}`}>Wrong details, or signed out? Register again</a>
              </div>
            ) : <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-200 pb-2.5">
              <h3 className="font-heading text-sm font-semibold text-ink-900">3. Candidate identification</h3>
              <span className="text-xs font-medium text-blue-700 bg-white px-2.5 py-0.5 rounded-full border border-blue-200">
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
                <label className="block text-xs font-semibold text-ink-800 mb-1.5 flex items-center justify-between">
                  <span>Roll Number or College Email</span>
                  <span className="text-redpen-700 font-semibold text-xs">* Required</span>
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
                    className="w-full min-h-[44px] bg-white border border-ink-300 px-3 py-2.5 font-mono font-semibold text-sm tracking-wider text-ink-950 placeholder:text-ink-500 placeholder:font-sans placeholder:normal-case placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 rounded-md uppercase transition-colors"
                  />
                  {lookupLoading ? (
                    <span className="absolute right-3 top-3 text-xs text-blue-700 font-semibold flex items-center gap-1">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Checking...
                    </span>
                  ) : isCandidateVerified ? (
                    <span className="absolute right-3 top-2.5 text-xs text-tick-800 font-semibold bg-tick-50 px-2 py-0.5 rounded border border-tick-200 flex items-center gap-1">
                      Verified
                    </span>
                  ) : null}
                </div>
                {rollNumberError && (
                  <p className="text-xs font-medium text-redpen-700 mt-1 font-mono">{rollNumberError}</p>
                )}
                {lookupError && (
                  <p className="text-xs font-medium text-redpen-700 mt-1 font-mono">{lookupError}</p>
                )}
              </div>

              {/* Candidate Full Name */}
              <div>
                <label className="block text-xs font-semibold text-ink-800 mb-1.5 flex items-center justify-between">
                  <span>Candidate Full Name</span>
                  <span className="text-redpen-700 font-semibold text-xs">* Required</span>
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
                    className="w-full min-h-[44px] bg-white border border-ink-300 px-3 py-2.5 font-medium text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 rounded-md transition-colors"
                  />
                </div>
                {studentNameError && (
                  <p className="text-xs font-medium text-redpen-700 mt-1 font-mono">{studentNameError}</p>
                )}
              </div>
            </div>
            </>}

            {trainerTestId && (
              <div className="bg-blue-50 border border-blue-200 rounded-md p-4 text-ink-950">
                <p className="text-xs font-semibold text-blue-700">Published assessment</p>
                <h3 className="mt-1 font-heading text-base font-semibold text-ink-950">{publishedTest?.title || (errorMsg ? 'Assessment unavailable' : 'Loading test details…')}</h3>
                <p className="mt-1 text-xs font-medium text-ink-700">
                  {publishedTest ? `${publishedTest.role_name || 'Assessment'} · ${publishedTest.question_count} questions · ${publishedTest.total_time} minutes` : 'This test will open here after its details load.'}
                </p>
                {publishedTest?.description && <p className="mt-2 text-sm text-ink-800">{publishedTest.description}</p>}
                {publishedTest?.weekly && (
                  <div className="mt-3 rounded-md border border-blue-200 bg-white p-3">
                    <p className="mb-2 text-xs font-semibold text-ink-900">
                      Weeks and topics covered · {publishedTest.total_score} marks
                    </p>
                    <WeekCoverageList weeks={publishedTest.weekly.weeks} current={publishedTest.weekly.week} />
                  </div>
                )}
                {publishedTest?.starts_at && publishedTest.ends_at && (
                  <div className="mt-2 text-xs font-medium text-ink-700">
                    <p>{formatAssessmentSchedule(publishedTest.starts_at, publishedTest.ends_at, publishedTest.weekly?.timezone)}</p>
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
              <div className="bg-white border border-ink-200 rounded-md p-4 space-y-3 animate-fade-in text-ink-950">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-ink-200 pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-md bg-blue-700 text-white font-semibold flex items-center justify-center text-xs">
                      {candidateLookupResult.test.company_name?.slice(0, 2).toUpperCase() || 'TH'}
                    </div>
                    <div>
                      <h4 className="font-heading font-semibold text-xs text-ink-950">{candidateLookupResult.test.company_name}</h4>
                      <p className="text-xs text-blue-700 font-medium">{candidateLookupResult.test.test_name}</p>
                    </div>
                  </div>
                  <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                    candidateLookupResult.test.window_state === 'active'
                      ? 'bg-tick-50 text-tick-800 border border-tick-200'
                      : candidateLookupResult.test.window_state === 'upcoming'
                      ? 'bg-mark-50 text-ink-900 border border-mark-300'
                      : 'bg-redpen-50 text-redpen-800 border border-redpen-200'
                  }`}>
                    {candidateLookupResult.test.window_state === 'active' ? 'Drive Open' : candidateLookupResult.test.window_state}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <span className="text-xs text-ink-600 block">Candidate</span>
                    <strong className="text-ink-950">{studentName || candidateLookupResult.candidate.full_name}</strong>
                  </div>
                  <div>
                    <span className="text-xs text-ink-600 block">Roll Number</span>
                    <strong className="text-ink-950 font-mono">{candidateLookupResult.candidate.roll_number}</strong>
                  </div>
                  <div>
                    <span className="text-xs text-ink-600 block">Track</span>
                    <strong className="text-blue-700 font-semibold">{candidateLookupResult.candidate.assigned_role}</strong>
                  </div>
                  <div>
                    <span className="text-xs text-ink-600 block">Duration</span>
                    <strong className="text-ink-950">{candidateLookupResult.test.duration_minutes} Minutes</strong>
                  </div>
                </div>

                <div className="bg-paper-card p-2.5 rounded-md border border-ink-200 text-xs text-ink-800 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-700 flex-shrink-0" />
                  <span>{candidateLookupResult.test.window_message}</span>
                </div>

                {candidateLookupResult.submission && (
                  <div className="bg-tick-50 border border-tick-200 p-3 rounded-md flex items-center justify-between text-xs">
                    <span className="text-tick-800 font-semibold">Test Already Completed</span>
                    <span className="font-semibold text-tick-800 tabular">
                      Score: {candidateLookupResult.submission.total_marks} / {candidateLookupResult.submission.max_marks} ({candidateLookupResult.submission.percentage}%)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Standard Placement Track Indicator */}
            <div className="bg-white border border-ink-200 rounded-md p-3.5 text-xs text-ink-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span>Assessment Track: <strong className="text-blue-700 font-semibold">{publishedTest?.title || 'Standard Campus Placement Test'}</strong></span>
              </div>
              <span className="bg-blue-50 text-blue-800 border border-blue-200 text-xs font-semibold px-2.5 py-1 rounded-md tabular">
                {publishedTest ? `${publishedTest.question_count} Qs · ${publishedTest.total_time} Mins` : '62 Qs · 120 Mins'}
              </span>
            </div>

            {/* Branch / Department selector */}
            {!guest && <div className="pt-2">
              <label className="block text-xs font-semibold text-ink-800 mb-1.5">
                Department / Branch
              </label>
              <select
                aria-label="Department or branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full min-h-[44px] bg-white border border-ink-300 px-3 py-2.5 text-xs font-medium text-ink-900 rounded-md outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20 cursor-pointer"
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
              <div className="bg-redpen-50 border border-redpen-200 p-4 rounded-md text-xs text-redpen-800 text-left flex items-start space-x-2 font-mono">
                <AlertTriangle className="w-4 h-4 flex-none mt-0.5" aria-hidden="true" />
                <div>
                  <span className="block font-semibold mb-0.5">Assessment Setup Error</span>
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
            className="w-full py-3.5 h-auto text-base"
          >
            {loadingQuestions
              ? 'Preparing Assessment...'
              : !trainerTestId && candidateLookupResult?.test?.window_state === 'upcoming'
              ? 'Test Not Started Yet (See Countdown Above)'
            : trainerTestId ? 'Continue to Test Instructions →' : 'Begin Assessment Setup →'}
          </Button>
          </div>
      )}

      {step === 'instructions' && (
        <div className="max-w-lg w-full bg-white border border-ink-200 p-8 rounded-lg space-y-6 animate-fade-in text-ink-900">
          <h2 className="font-display text-2xl font-semibold tracking-tight text-ink-950 border-b-2 border-blue-700 pb-3">Assessment Guidelines</h2>

          <div className="flex items-start gap-3 border-l-4 border-blue-700 pl-4 py-3 bg-paper-card border border-ink-200 text-ink-900 text-xs rounded-r-md">
            <ShieldAlert className="w-4 h-4 text-blue-700 flex-shrink-0 mt-0.5" />
            <p className="leading-relaxed">This system uses strict webcam and browser focus tracking. Any anomalous actions trigger warnings.</p>
          </div>

          <div className="text-sm text-ink-700 space-y-3.5 leading-relaxed">
            <ul className="space-y-3">
              <li className="flex items-start gap-3">
                <span className="text-blue-700 mt-1 select-none font-bold">•</span>
                <span>Fullscreen is <strong className="text-ink-950 font-semibold">strictly mandatory</strong>. Exiting will pause the test.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="text-blue-700 mt-1 select-none font-bold">•</span>
                <span>Keep this tab open and in focus. Switching tabs, changing apps, or reloading pauses the test and records a violation. Losing focus or fullscreen in the first 60 seconds, and your first reload, are warnings. The timer keeps running.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="text-redpen-700 mt-1 select-none font-bold">•</span>
                <span><strong className="text-redpen-700 font-semibold">3 violations</strong> flag your attempt for review: it can be cancelled or given zero. <strong className="text-redpen-700 font-semibold">5 violations</strong> submit it and disqualify you.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="text-blue-700 mt-1 select-none font-bold">•</span>
                <span>Keep your camera connected and use a single display. Copy, paste, drag-and-drop and browser shortcuts are blocked and show a warning. Trying to paste after leaving the test is a violation. Your face must stay in view.</span>
              </li>
              {examRuleLines(publishedTest).map(line => <li key={line} className="flex items-start gap-3">
                <span className="text-blue-700 mt-1 select-none font-bold">•</span>
                <span>{line}</span>
              </li>)}
            </ul>
          </div>

          <Button
            onClick={() => setStep('system_check')}
            className="w-full py-3.5 h-auto text-sm"
          >
            I Agree, Run Compatibility Check
          </Button>
        </div>
      )}

      {step === 'system_check' && (
        <div className="max-w-md w-full bg-white border border-ink-200 p-8 rounded-lg text-center space-y-6 animate-fade-in text-ink-900">
          <div className="w-14 h-14 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-center mx-auto text-blue-700">
            <Monitor className="w-7 h-7" />
          </div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-ink-950">System Checks</h2>
          <div className="text-xs text-left bg-paper-card p-4 rounded-md border border-ink-200 space-y-2.5 leading-relaxed text-ink-700">
            <p>{isOffline ? 'You are offline. Reconnect before starting.' : 'Your browser is online.'}</p>
            <p>Verify your camera next. Your assessment timer starts after you enter fullscreen and the server confirms the attempt.</p>
          </div>

          <Button
            onClick={startCamera}
            className="w-full py-3.5 h-auto text-sm"
          >
            Activate Proctor Webcam
          </Button>
          {cameraFailed && (
            <div role="alert" className="space-y-3 text-sm text-redpen-800 bg-redpen-50 border border-redpen-200 p-4 rounded-md">
              <p>The camera did not start. Allow camera access in the browser and try again. If it still fails, tell the invigilator.</p>
              <Button variant="outline" className="w-full" onClick={() => { continueWithoutCamera(); setStep('fullscreen_gate'); }}>
                Continue without camera (invigilator is told)
              </Button>
            </div>
          )}
        </div>
      )}

      {step === 'camera_check' && (
        <div className="max-w-md w-full bg-white border border-ink-200 p-8 rounded-lg text-center space-y-5 animate-fade-in text-ink-900">
          <div className="w-14 h-14 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-center mx-auto text-blue-700">
            <Video className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-ink-950">Camera Calibration</h2>
            <p className="text-xs text-ink-600 mt-2 leading-relaxed">Adjust your lighting and ensure your face is fully visible inside the frame.</p>
          </div>
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-48 bg-[#0B1736] rounded-md border border-ink-200 object-cover scale-x-[-1]" />
          <Button
            onClick={() => setStep('fullscreen_gate')}
            className="w-full py-3.5 h-auto text-sm"
          >
            Verify Camera & Proceed
          </Button>
          <button type="button" className="text-xs text-blue-700 underline" onClick={() => { continueWithoutCamera(); setStep('fullscreen_gate'); }}>
            No picture? Continue without camera (invigilator is told)
          </button>
        </div>
      )}

      {step === 'fullscreen_gate' && (
        <div className="max-w-md w-full bg-white border border-ink-200 p-8 rounded-lg text-center space-y-6 animate-fade-in text-ink-900">
          <div className="w-14 h-14 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-center mx-auto text-blue-700">
            <Maximize2 className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-ink-950">Secure Test Environment</h2>
            <p className="text-ink-600 text-xs mt-2 leading-relaxed">Start the timer in fullscreen. Your attempt is tied to this tab, so keep it open until you submit.</p>
          </div>
          {errorMsg && <p role="alert" className="rounded-md border border-redpen-200 bg-redpen-50 p-3 text-sm text-redpen-800">{errorMsg}</p>}
          <Button
            onClick={enterFullScreen}
            disabled={loadingQuestions || resumingExam}
            className="w-full py-3.5 h-auto text-sm"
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
        <div className="w-full h-screen flex flex-col md:flex-row gap-5 p-4 box-border bg-paper-card text-ink-950 relative overscroll-none print:hidden">
          {/* Immediate Submitting Screen */}
          {isSubmitting && (
            <div className="fixed inset-0 bg-white/95 flex flex-col items-center justify-center z-50 p-6 text-center space-y-4 animate-fade-in">
              <div className="w-14 h-14 border-4 border-blue-700 border-t-transparent rounded-full animate-spin" />
              <h2 className="font-display text-2xl font-semibold text-ink-950">Submitting Assessment...</h2>
              <p className="text-ink-600 text-sm max-w-sm">Finalizing answers, please wait...</p>
            </div>
          )}

          {(submissionError || timeExpired) && !isSubmitting && (
            <div role="alert" className={timeExpired
              ? 'fixed inset-0 z-[60] flex flex-col items-center justify-center bg-white/95 p-6 text-center text-redpen-800'
              : 'fixed top-4 left-1/2 -translate-x-1/2 z-40 max-w-xl w-[calc(100%-2rem)] rounded-lg border border-redpen-300 bg-redpen-50 p-4 text-sm text-redpen-900'}>
              <p className="font-semibold">{timeExpired ? 'Time expired' : 'Submission not confirmed'}</p>
              <p className="mt-1">{submissionError || 'The server will finalize your last saved draft.'}</p>
              <Button
                type="button"
                variant="destructive"
                onClick={() => void submitAssessment()}
                className="mt-3"
              >
                Retry submission
              </Button>
            </div>
          )}

          {/* Pause Lockdown screen */}
          {isPaused && !isSubmitting && !timeExpired && (
            <div role="dialog" aria-modal="true" aria-labelledby="assessment-paused" className="fixed inset-0 bg-[#0B1736] flex flex-col items-center justify-center z-50 p-6 text-center">
              <div className="w-16 h-16 bg-redpen-900/40 border border-redpen-500/40 rounded-lg flex items-center justify-center mb-6">
                <AlertTriangle className="w-9 h-9 text-redpen-400" />
              </div>
              <h2 id="assessment-paused" className="font-display text-2xl font-semibold text-white mb-2">Assessment paused</h2>
              <p className="text-blue-100 text-sm max-w-md text-center mb-5 leading-relaxed">
                {proctorMessage} The timer is still running.
              </p>
              {pauseIsWarning && (
                <p className="mb-4 max-w-md text-sm font-semibold text-white">This was logged as a warning. It did not add a violation.</p>
              )}
              <p className="mb-4 font-mono text-sm text-blue-200 tabular">Violations confirmed by the server {violations} / {MAX_VIOLATIONS}</p>
              {violations >= FLAG_VIOLATIONS && (
                <p role="alert" className="mb-4 max-w-md text-sm font-semibold text-rose-300">
                  Strike {violations}: flagged for review. The placement team can cancel this attempt or give it zero. Strike {MAX_VIOLATIONS} submits the test and disqualifies you.
                </p>
              )}
              {errorMsg && <p role="alert" className="mb-4 text-sm text-rose-300">{errorMsg}</p>}
              <Button autoFocus disabled={resumingExam} onClick={enterFullScreen} className="px-8 py-3 h-auto">
                {resumingExam ? 'Checking assessment…' : 'Resume in fullscreen'}
              </Button>
              {cameraFailed && (
                <button type="button" className="mt-4 text-sm text-blue-200 underline" onClick={continueWithoutCamera}>
                  Camera still not working? Continue without it (invigilator is told)
                </button>
              )}
            </div>
          )}

          <div style={{ display: isPaused || isSubmitting || timeExpired ? 'none' : 'contents' }}>
          {/* Left panel: Question & Editor */}
          <div className="flex-1 flex flex-col bg-white border border-ink-200 rounded-lg p-6 min-h-0">
            {/* Dynamic Section Tabs */}
            <div className="flex border-b border-ink-200 mb-6 space-x-3 overflow-x-auto">
              {availableCategories.map((cat) => {
                const count = questions.filter(q => q.category === cat).length;
                const isSelected = (activeCat === cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    disabled={Boolean(openSection) && cat !== openSection}
                    onClick={() => {
                      setActiveSection(cat as any);
                      setCurrentIdx(0);
                    }}
                    className={`disabled:opacity-40 disabled:cursor-not-allowed pb-3 px-3 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'border-blue-700 text-blue-700'
                        : 'border-transparent text-ink-600 hover:text-ink-950'
                    }`}
                  >
                    {cat.replace(/_/g, ' ')} ({count})
                  </button>
                );
              })}
            </div>

            {/* Header info with live Violation Counter & Company Badges */}
            <div className="flex justify-between items-center pb-4 border-b border-ink-200 mb-4 flex-wrap gap-2">
              <div className="flex items-center space-x-2.5 flex-wrap gap-y-2">
                <span className="bg-blue-50 text-blue-800 border border-blue-200 px-3 py-1 rounded-full text-xs font-semibold">
                  {currentQuestion.section_name || currentQuestion.category} · {currentQuestion.topic}
                </span>

                {/* Company Badges */}
                <div className="flex items-center gap-1.5">
                  {getQuestionCompanyTags(currentQuestion).map((comp) => (
                    <span key={comp} className="bg-paper-card text-ink-800 border border-ink-200 px-2 py-0.5 rounded text-xs font-medium flex items-center gap-1">
                      {comp}
                    </span>
                  ))}
                </div>

                {/* Live Violation Badge */}
                <div className={`px-3 py-1 rounded-full border flex items-center gap-1.5 text-xs font-mono font-semibold tabular ${
                  violations === 0
                    ? 'bg-tick-50 border-tick-200 text-tick-800'
                    : violations < FLAG_VIOLATIONS
                    ? 'bg-mark-50 border-mark-300 text-ink-900'
                    : 'bg-redpen-50 border-redpen-200 text-redpen-800'
                }`}>
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Violations: {violations} / {MAX_VIOLATIONS}{violations >= FLAG_VIOLATIONS ? ' · Flagged for review' : ''}</span>
                </div>
              </div>
              <span className="text-ink-600 font-mono text-xs tabular">
                Question {currentIdx + 1} of {activeQs.length} ({currentQuestion.marks} Marks · {currentQuestion.penalty
                  ? <strong className="text-redpen-700 font-semibold">−{currentQuestion.penalty} if wrong</strong>
                  : <strong className="text-tick-700 font-semibold">{currentQuestion.all_or_nothing ? 'All test cases must pass' : 'No Negative Marking'}</strong>})
              </span>
            </div>

            {/* Question description */}
            {currentQuestion.category === 'Coding' || currentQuestion.question_type === 'coding' ? (
              <div className="flex-1 flex min-h-0 w-full overflow-hidden mt-2">
                <PanelGroup direction="horizontal">
                  {/* Left: Problem description & Examples */}
                  <Panel id="exam-problem-panel" order={1} defaultSize={38} minSize={25}>
                    <div className="h-full overflow-y-auto pr-4 space-y-4 select-text">
                      {renderCodingProblemStatement(currentQuestion.question)}

                      {currentQuestion.examples && currentQuestion.examples.length > 0 && (
                        <div className="space-y-3 mt-6">
                          <h4 className="font-heading font-semibold text-sm text-ink-900">Examples</h4>
                          {currentQuestion.examples.map((ex: any, idx: number) => (
                            <div
                              key={idx}
                              className="bg-paper-card border border-ink-200 rounded-md p-4 font-mono text-xs space-y-2"
                            >
                              <p className="text-blue-700 font-semibold">Example {idx + 1}</p>
                              <div className="space-y-1.5 pl-3 border-l-2 border-blue-200">
                                <p>
                                  <strong className="text-ink-600">Input:</strong>{' '}
                                  <span className="text-ink-950 whitespace-pre-wrap">{ex.input}</span>
                                </p>
                                <p>
                                  <strong className="text-ink-600">Output:</strong>{' '}
                                  <span className="text-tick-700 font-semibold whitespace-pre-wrap">{ex.expected ?? ex.output}</span>
                                </p>
                                {ex.explanation && (
                                  <p className="text-ink-600 font-sans leading-relaxed mt-1">
                                    <strong className="text-ink-800">Explanation:</strong> {ex.explanation}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                    </div>
                  </Panel>

                  <PanelResizeHandle className="w-1.5 bg-paper-card hover:bg-blue-200 transition-colors cursor-col-resize mx-2 rounded" />

                  {/* Right: Monaco Editor + Console */}
                  <CodingPanel
                    currentQuestion={currentQuestion}
                    answers={answers}
                    codingReceipt={codingReceipt}
                    compilationResult={compilationResult}
                    runningCode={runningCode}
                    submittingCode={submittingCode}
                    selectedLang={selectedLang}
                    setSelectedLang={setSelectedLang}
                    setAnswers={setAnswers}
                    setCodingSubmissions={setCodingSubmissions}
                    onCodeEdited={() => { nothingTypedSinceLeavingRef.current = false; }}
                    handleRunCode={handleRunCode}
                    handleSubmitCode={handleSubmitCode}
                  />
                </PanelGroup>
              </div>
            ) : (currentQuestion.question_type === 'scenario' || currentQuestion.category === 'Real-World Scenarios' || (!currentQuestion.options && currentQuestion.marks >= 10)) ? (
              <div className="flex-1 overflow-y-auto mb-6 pr-2 space-y-5 select-text">
                {/* Scenario / SQL / Written Header Banner */}
                <div className="bg-[#0B1736] text-white rounded-lg p-5 border border-blue-900">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="bg-blue-950 text-blue-200 border border-blue-700 text-xs font-semibold px-3 py-1 rounded-full">
                      {/sql/i.test(`${currentQuestion.section_name || ''} ${currentQuestion.category} ${currentQuestion.topic}`)
                        ? 'SQL Query Task'
                        : /essay|written/i.test(`${currentQuestion.section_name || ''} ${currentQuestion.category} ${currentQuestion.topic}`)
                        ? 'Written Communication'
                        : /web/i.test(`${currentQuestion.section_name || ''} ${currentQuestion.category} ${currentQuestion.topic}`)
                        ? 'Frontend Web Task'
                        : 'Real-World Engineering Scenario'}
                    </span>
                    <span className="bg-blue-900 text-blue-100 border border-blue-700 text-xs font-semibold px-3 py-1 rounded-full font-mono tabular">
                      {currentQuestion.marks} Marks
                    </span>
                  </div>
                  <h3 className="font-heading text-lg font-semibold text-white tracking-tight">
                    {currentQuestion.topic || 'Written Assessment Prompt'}
                  </h3>
                  <p className="text-blue-100 text-xs mt-1 leading-relaxed">
                    {/sql/i.test(`${currentQuestion.section_name || ''} ${currentQuestion.category} ${currentQuestion.topic}`)
                      ? 'Write standard SQL matching the provided table schema and column names.'
                      : 'Provide a clear, structured response covering every requirement in the prompt.'}
                  </p>
                </div>

                {/* Scenario Problem Statement */}
                <div className="bg-white border border-ink-200 rounded-lg p-5 space-y-4">
                  <div className="text-sm md:text-base text-ink-900 leading-relaxed whitespace-pre-line font-medium">
                    {currentQuestion.question}
                  </div>
                </div>

                {/* Candidate Solution Workspace */}
                <div className="bg-white border border-ink-200 rounded-lg p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-ink-800 flex items-center gap-1.5">
                      <span>Candidate Architecture & Technical Solution</span>
                    </label>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className={`px-2.5 py-1 rounded-full border text-xs font-semibold tabular ${
                        (answers[currentQuestion.id] || '').trim().split(/\s+/).filter(Boolean).length >= 150
                          ? 'bg-tick-50 text-tick-800 border-tick-200'
                          : 'bg-paper-card text-ink-700 border-ink-200'
                      }`}>
                        Words: {(answers[currentQuestion.id] || '').trim().split(/\s+/).filter(Boolean).length} / 150 min
                      </span>
                      {answers[currentQuestion.id] && (
                        <span className="text-tick-700 text-xs font-semibold flex items-center gap-1 bg-tick-50 px-2.5 py-0.5 rounded-full border border-tick-200">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Auto-saved
                        </span>
                      )}
                    </div>
                  </div>

                  <textarea
                    value={answers[currentQuestion.id] || ''}
                    onChange={(e) => setAnswers(prev => ({ ...prev, [currentQuestion.id]: e.target.value }))}
                    rows={16}
                    placeholder="Write your complete engineering solution here (150–400 words recommended). Explain your step-by-step approach, architecture flow, implementation details, edge cases, and production reliability..."
                    className="w-full bg-paper-card border border-ink-300 p-4 font-mono text-xs md:text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 focus:bg-white rounded-md transition-colors leading-relaxed resize-y"
                  />

                  <div className="flex items-center justify-between text-xs text-ink-600">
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
                      className="text-blue-700 hover:text-blue-800 font-semibold underline cursor-pointer"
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

                {currentQuestion.question_type === 'fill_blank' && (
                  <div className="mt-6 space-y-2">
                    <label htmlFor={`blank-${currentQuestion.id}`} className="text-sm font-semibold text-ink-800">Your answer</label>
                    <Input
                      id={`blank-${currentQuestion.id}`}
                      value={answers[currentQuestion.id] || ''}
                      maxLength={500}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setAnswers(prev => ({ ...prev, [currentQuestion.id]: e.target.value }))}
                      placeholder="Type the word or phrase that fills the blank"
                      className="max-w-xl text-base"
                    />
                    <p className="text-xs text-ink-600">Capital letters and extra spaces do not matter.</p>
                  </div>
                )}

                {currentQuestion.options && currentQuestion.question_type !== 'fill_blank' && (
                  <div className="grid grid-cols-1 gap-3 mt-6">
                    {['A', 'B', 'C', 'D'].map((optKey, oIdx) => {
                      const optText = currentQuestion.options?.[oIdx];
                      if (!optText) return null;
                      const isSelected = answers[currentQuestion.id] === optKey;

                      return (
                        <button
                          key={optKey}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setAnswers(prev => ({ ...prev, [currentQuestion.id]: optKey }))}
                          className={`min-h-[48px] p-4 rounded-lg text-left border text-sm md:text-base transition-colors flex items-center space-x-3.5 ${
                            isSelected
                              ? 'bg-blue-50 border-2 border-blue-700 text-blue-950 font-semibold'
                              : 'bg-white hover:bg-paper-card border-ink-200 text-ink-900'
                          }`}
                        >
                          <span className={`w-7 h-7 rounded-md flex items-center justify-center font-semibold text-xs shrink-0 ${
                            isSelected ? 'bg-blue-700 text-white' : 'bg-paper-card text-ink-700 border border-ink-200'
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
            <div className="flex flex-wrap justify-between items-center gap-3 pt-4 border-t border-ink-200 mt-auto">
              <Button
                variant="outline"
                disabled={currentIdx === 0 && (Boolean(openSection) || activeCat === availableCategories[0])}
                onClick={handlePrev}
              >
                <ChevronLeft className="w-4 h-4 mr-1" /> Previous
              </Button>

              <div className="flex items-center space-x-2">
                <Button
                  variant="ghost"
                  onClick={() => setMarkedForReview(prev => ({ ...prev, [currentQuestion.id]: !prev[currentQuestion.id] }))}
                  className={`text-xs ${markedForReview[currentQuestion.id] ? 'text-blue-800 font-semibold bg-mark-50 border border-mark-300' : 'text-ink-700 hover:bg-paper-card'}`}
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
                  className="text-xs text-ink-600 hover:text-redpen-700 hover:bg-redpen-50"
                >
                  <RotateCcw className="w-4 h-4 mr-1" /> Clear Answer
                </Button>
              </div>

              <Button
                disabled={currentIdx === activeQs.length - 1 && (Boolean(openSection) || activeCat === availableCategories[availableCategories.length - 1])}
                onClick={handleNext}
              >
                Save & Next <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </div>

          {/* Right panel: Palette & Proctor camera */}
          <div className="w-full md:w-80 flex flex-col space-y-4">

            {/* Live Timer details */}
            <div className="bg-white border border-ink-200 p-5 rounded-lg text-center">
              <span className="text-xs text-ink-600 font-mono font-medium">{openSection ? `${openSection} · time left` : 'Time Remaining'}</span>
              <p className="text-3xl font-mono font-semibold text-blue-700 mt-1 tabular">{formatTime(openSection ? sectionLeft : timeLeft)}</p>
              {openSection && <p className="text-xs text-ink-600 mt-1 tabular">Section {sectionIndex + 1} of {sectionClock.length} · whole test {formatTime(timeLeft)}</p>}
              <p role="status" className="text-xs text-ink-600 mt-1">{draftMessage}</p>
            </div>

            {/* Float proctored Webcam */}
            <div className="bg-white border border-ink-200 rounded-lg overflow-hidden p-3 relative">
              <div className="absolute top-5 left-5 bg-tick-600 w-2.5 h-2.5 rounded-full" aria-hidden="true" />
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-36 bg-[#0B1736] rounded-md object-cover scale-x-[-1] border border-ink-200" />
              <p className="text-xs text-center text-ink-600 mt-2 font-mono font-medium">{noCamera ? 'No camera · invigilator is told' : model ? 'Camera and face check on' : 'Camera on · face check loading'}</p>
            </div>

            {/* Question Palette grid */}
            <QuestionNavigator
              questions={questions}
              activeCat={activeCat}
              activeQs={activeQs}
              availableCategories={availableCategories}
              answers={answers}
              codingSubmissions={codingSubmissions}
              currentIdx={currentIdx}
              markedForReview={markedForReview}
              visited={visited}
              openSection={openSection}
              beforeLastSection={beforeLastSection}
              isSubmitting={isSubmitting}
              submittingCode={submittingCode}
              setActiveSection={setActiveSection}
              setCurrentIdx={setCurrentIdx}
              setShowSubmitModal={setShowSubmitModal}
              finishingSection={finishingSection}
              setFinishSectionError={setFinishSectionError}
              setShowFinishSection={setShowFinishSection}
            />
          </div>
          </div>
        </div>

        {/* ── Finish-section confirmation (in the page: a browser dialog would count as leaving it) ── */}
        {showFinishSection && openSection && !isPaused && !timeExpired && (
          <div className="fixed inset-0 bg-ink-950/40 backdrop-blur-xs flex items-center justify-center z-[60] p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="finish-section-title"
                 className="bg-white border border-ink-200 rounded-lg shadow-xl w-full max-w-md p-6 space-y-4 text-ink-900">
              <h3 id="finish-section-title" className="font-heading text-lg font-semibold text-ink-950">Finish {openSection}?</h3>
              <p className="text-sm text-ink-600 leading-relaxed">
                You won&apos;t be able to come back to {openSection} or change its answers.
                {' '}{sectionClock[sectionIndex + 1]?.name} starts right away, and your unused time is added to it.
              </p>
              {(() => {
                const blank = questions.filter(q => q.category === openSection
                  && !((answers[q.id] !== undefined && answers[q.id] !== '') || Boolean(codingSubmissions[q.id]?.code))).length;
                return blank > 0
                  ? <p className="text-sm font-medium text-redpen-700">{blank} question{blank === 1 ? '' : 's'} in {openSection} {blank === 1 ? 'is' : 'are'} unanswered and will score nothing.</p>
                  : null;
              })()}
              {finishSectionError && <p role="alert" className="text-sm text-redpen-700">{finishSectionError}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowFinishSection(false)} disabled={finishingSection}>
                  Stay in {openSection}
                </Button>
                <Button onClick={() => void finishSectionEarly()} disabled={finishingSection}>
                  {finishingSection ? 'Moving on...' : 'Finish and continue'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* ── Custom Submit Confirmation Modal ───────────────────────────── */}
        {showSubmitModal && !isPaused && !timeExpired && (
          <div className="fixed inset-0 bg-ink-950/40 backdrop-blur-xs flex items-center justify-center z-[60] p-4">
            <div className="bg-white border border-ink-200 rounded-lg w-full max-w-md p-6 space-y-5 animate-fade-in text-ink-900">
              {/* Header */}
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center flex-shrink-0">
                  <Send className="w-5 h-5 text-blue-700" />
                </div>
                <div>
                  <h3 className="font-heading text-lg font-semibold text-ink-950 leading-tight">Submit Assessment?</h3>
                  <p className="text-xs text-ink-600 mt-0.5">This action cannot be undone</p>
                </div>
              </div>

              {/* Stats summary */}
              <div className="bg-paper-card border border-ink-200 rounded-md p-4 space-y-2 text-sm">
                {(() => {
                  const attempted = answeredCount;
                  const total = questions.length;
                  const unattempted = total - attempted;
                  return (
                    <>
                      <div className="flex justify-between items-center">
                        <span className="text-ink-700">Total Questions</span>
                        <span className="font-semibold text-ink-950 tabular">{total}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-tick-700">Answered</span>
                        <span className="font-semibold text-tick-700 tabular">{attempted}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-ink-800">Not Answered</span>
                        <span className="font-semibold text-ink-800 tabular">{unattempted}</span>
                      </div>
                      <div className="flex justify-between items-center border-t border-ink-200 pt-2 mt-1">
                        <span className="text-ink-700">Violations Recorded</span>
                        <span className={`font-semibold tabular ${violations > 0 ? 'text-redpen-700' : 'text-tick-700'}`}>{violations} / {MAX_VIOLATIONS}</span>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Warning if unattempted */}
              {(hasGradedCoding || answeredCount < questions.length) && (
                <div className="bg-mark-50 border border-mark-300 rounded-md p-3 text-xs text-ink-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-blue-700" />
                  <span>{hasGradedCoding
                    ? 'Your most recent graded version of each coding answer counts. Use Submit Code to grade any remaining edits.'
                    : 'You have unattempted questions. Once submitted, you cannot go back to answer them.'}</span>
                </div>
              )}

              {/* Action buttons */}
              <div className="flex gap-3 pt-1">
                <Button
                  variant="outline"
                  onClick={async () => {
                    setShowSubmitModal(false);
                    await enterFullScreen();
                  }}
                  className="flex-1 py-3 h-auto"
                >
                  ← Go Back to Exam
                </Button>
                <Button
                  onClick={() => {
                    setShowSubmitModal(false);
                    submitAssessment();
                  }}
                  disabled={isSubmitting || submittingCode}
                  className="flex-1 py-3 h-auto"
                >
                  {isSubmitting ? 'Submitting...' : 'Yes, Submit Final'}
                </Button>
              </div>
            </div>
          </div>
        )}
        </>
      )}

      {step === 'score' && (
        <ExamResults
          assessmentStatus={assessmentStatus}
          resultsData={resultsData}
          answers={answers}
          questions={questions}
          isUploadedAssessment={isUploadedAssessment}
          isWeeklyTest={isWeeklyTest}
          weeklyResult={weeklyResult}
          guest={guest}
          rollNumber={rollNumber}
          studentName={studentName}
          assignedRole={assignedRole}
          feedbackSubmitted={feedbackSubmitted}
          showFeedbackModal={showFeedbackModal}
          setShowFeedbackModal={setShowFeedbackModal}
          feedbackRating={feedbackRating}
          setFeedbackRating={setFeedbackRating}
          feedbackHoverRating={feedbackHoverRating}
          setFeedbackHoverRating={setFeedbackHoverRating}
          feedbackComments={feedbackComments}
          setFeedbackComments={setFeedbackComments}
          isSubmittingFeedback={isSubmittingFeedback}
          handleFeedbackSubmit={handleFeedbackSubmit}
          onReturnToLanding={() => {
            writeAttemptStorage(attemptStorageKey(rollNumber.trim().toUpperCase()), null);
            requestedAttemptRef.current = null;
            resultReceivedRef.current = false;
            setStep('landing');
          }}
        />
      )}
    </div>
  );
}
