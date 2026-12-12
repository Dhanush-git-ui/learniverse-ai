// src/pages/StudentDashboard.tsx
import React, { useCallback, useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Lightbulb,
  LayoutDashboard,
  BookOpen,
  Code2,
  LayoutGrid,
  ClipboardCheck,
  ClipboardList,
  Search,
  Sparkles,
  Clock,
  Trophy,
  Building2,
  ShieldCheck,
  Target,
  CheckCircle2,
  ChevronRight,
  ArrowRight,
  GraduationCap,
  IdCard,
  Download,
  ExternalLink,
  LogOut,
  XCircle,
  ChevronDown,
  ChevronUp,
  PlayCircle
} from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { StudentAssessments } from "@/components/StudentAssessments";
import jsPDF from "jspdf";
import { authorizedFetch, clearAuthSession, hasAuthSession, logoutAuthSession } from "@/utils/apiAuth";
import { HitamLoginModal } from "@/components/auth/HitamLoginModal";
import { StudentPriority } from "@/components/StudentPriority";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { displayStudentId } from "@/utils/studentIdentity";
import type { DashboardAnalytics, LegacyStudentDashboard, StudentProfile } from "@/types/studentDashboard";
import { assessmentClockOffset, type PublishedAssessment } from "@/utils/scheduledAssessment";
import { TOP_100_DIFFICULTY_COUNTS, TOP_100_QUESTION_COUNT } from "@/data/top100Data";

type StudentSession = StudentProfile & { roll_number: string };

function readStudentSession(): StudentSession | null {
  if (!hasAuthSession()) return null;
  try {
    const profile: StudentProfile = JSON.parse(localStorage.getItem("learniverse_student")
      || localStorage.getItem("learniverse_user") || "null") || {};
    if (profile.is_admin || profile.role === "admin") return null;
    const roll_number = profile.roll_number || profile.rollNumber || localStorage.getItem("learniverse_roll_number");
    return roll_number ? { ...profile, roll_number } : null;
  } catch {
    return null;
  }
}

export default function StudentDashboard() {
  const [session, setSession] = useState(readStudentSession);
  const [showLogin, setShowLogin] = useState(false);

  useEffect(() => {
    const checkSession = () => {
      const next = readStudentSession();
      setSession(current => current?.roll_number === next?.roll_number ? current : next);
    };
    window.addEventListener("storage", checkSession);
    window.addEventListener("learniverse_auth_change", checkSession);
    window.addEventListener("focus", checkSession);
    return () => {
      window.removeEventListener("storage", checkSession);
      window.removeEventListener("learniverse_auth_change", checkSession);
      window.removeEventListener("focus", checkSession);
    };
  }, []);

  if (!session) {
    return (
      <main className="mx-auto max-w-md px-5 py-20">
        <h1 className="text-2xl font-bold">Student dashboard</h1>
        <p className="mt-2 text-sm text-muted-foreground">Sign in with your student account to view your assessments and learning progress.</p>
        <button type="button" onClick={() => setShowLogin(true)} className="mt-5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
          Sign in
        </button>
        <HitamLoginModal isOpen={showLogin} onClose={() => setShowLogin(false)} />
      </main>
    );
  }

  return <DashboardContent key={session.roll_number} student={session} onSignOut={logoutAuthSession} />;
}

function DashboardContent({ student, onSignOut }: { student: StudentSession; onSignOut: () => void }) {
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [dashboardData, setDashboardData] = useState<LegacyStudentDashboard | null>(null);
  const [analyticsData, setAnalyticsData] = useState<DashboardAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [analyticsReload, setAnalyticsReload] = useState(0);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [activityTab, setActivityTab] = useState<"coding" | "mcq" | "topics">("coding");
  const [expandedMcqId, setExpandedMcqId] = useState<number | null>(null);
  const [publishedTests, setPublishedTests] = useState<PublishedAssessment[]>([]);
  const [publishedState, setPublishedState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [publishedClockOffset, setPublishedClockOffset] = useState(0);
  const publishedRequest = useRef<AbortController | null>(null);

  const loadPublishedTests = useCallback(async () => {
    publishedRequest.current?.abort();
    const controller = new AbortController();
    publishedRequest.current = controller;
    setPublishedState("loading");
    try {
      const response = await authorizedFetch('/api/assessment/published-tests', { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401 && hasAuthSession()) {
        clearAuthSession();
        return;
      }
      if (!response.ok) throw new Error('Could not load published tests.');
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.items)) throw new Error('Could not load published tests.');
      setPublishedTests(data.items);
      setPublishedClockOffset(assessmentClockOffset(data.server_time));
      setPublishedState('ready');
    } catch {
      if (controller.signal.aborted) return;
      setPublishedTests([]);
      setPublishedState('error');
    }
  }, []);

  // 1. Ctrl + K Keyboard Shortcut Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Handle Enter on Search
  const handleSearchSubmit = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && searchQuery.trim()) {
      navigate(`/topics?search=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  useEffect(() => {
    void loadPublishedTests();
    return () => publishedRequest.current?.abort();
  }, [loadPublishedTests]);

  useEffect(() => {
    const controller = new AbortController();
    const request = async <T,>(url: string): Promise<T> => {
      const response = await authorizedFetch(url, { signal: controller.signal });
      if (response.status === 401 && !controller.signal.aborted && hasAuthSession()) clearAuthSession();
      if (!response.ok) throw new Error("Could not load dashboard data.");
      return response.json();
    };

    setAnalyticsLoading(true);
    setAnalyticsError(false);
    void Promise.allSettled([
      request<{ data?: DashboardAnalytics }>("/api/analytics/dashboard"),
      request<LegacyStudentDashboard>(`/api/student/dashboard/${encodeURIComponent(student.roll_number)}?include_analytics=false`),
    ]).then(([summary, legacy]) => {
      if (controller.signal.aborted) return;
      const legacyData = legacy.status === "fulfilled" ? legacy.value : null;
      const primary = summary.status === "fulfilled" ? summary.value.data : undefined;
      const hasPrimary = Boolean(primary && (primary.empty || Object.keys(primary).length > 0));
      const analytics = hasPrimary ? primary : legacyData?.analytics;
      setDashboardData(legacyData);
      setAnalyticsData(analytics ?? null);
      setAnalyticsError(!analytics || !Object.keys(analytics).length);
      setAnalyticsLoading(false);
    });
    return () => controller.abort();
  }, [student.roll_number, analyticsReload]);

  const placement = analyticsData?.placement;
  const hasLegacyScore = Boolean(dashboardData?.test_status && dashboardData.test_status !== "not_started"
    && dashboardData.max_marks > 0);
  const diagnostic = placement ?? (hasLegacyScore ? dashboardData : null);
  const profileName = student.name || student.student_name || dashboardData?.student_name || "Student";
  const studentIdLabel = displayStudentId(student);
  const profileBranch = student.branch || student.branch_name || dashboardData?.branch;

  // 3. Download PDF Report function
  const handleDownloadReport = () => {
    if (!diagnostic) return;
    setIsGeneratingPdf(true);
    try {
      const doc = new jsPDF();
      const roll = studentIdLabel || "Student";
      const name = profileName;
      const branch = profileBranch || "Not available";
      
      const scoreStr = `${diagnostic.total_marks} / ${diagnostic.max_marks} (${diagnostic.percentage}%)`;
      const band = placement ? `${placement.placement_tier} (${placement.readiness_band})` : "Not available";
      const recruitersStr = placement?.target_recruiters?.join(", ") || "Not available";
      const proctorStr = placement ? `${placement.proctoring_clearance} (${placement.violations_count} violations recorded)` : "Not available";

      doc.setFontSize(18);
      doc.text("HITAM - CDC Placement Assessment Report", 20, 22);
      
      doc.setFontSize(11);
      doc.text(`Candidate Name: ${name}`, 20, 36);
      doc.text(`Roll Number: ${roll}`, 20, 44);
      doc.text(`Department: ${branch}`, 20, 52);
      doc.text(`Academic Year: ${student.currentStudyYear || "Not available"}${student.batch ? ` (Batch ${student.batch})` : ""}`, 20, 60);
      
      doc.setDrawColor(200, 210, 230);
      doc.line(20, 66, 190, 66);
      
      doc.setFontSize(13);
      doc.text("Diagnostic Assessment Results", 20, 76);
      doc.setFontSize(11);
      doc.text(`Overall Score: ${scoreStr}`, 20, 86);
      doc.text(`Placement Readiness Band: ${band}`, 20, 94);
      doc.text(`Target Recruiters: ${recruitersStr}`, 20, 102);
      doc.text(`Automated Proctoring Clearance: ${proctorStr}`, 20, 110);
      
      doc.line(20, 118, 190, 118);
      doc.setFontSize(10);
      doc.setTextColor(100, 116, 139);
      doc.text("Generated by Learniverse AI • Placement Assessment & Proctoring System", 20, 128);
      
      doc.save(`HITAM_${roll}_Placement_Report.pdf`);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // ── Derived skill data from real analytics ──────────────────────────────────
  const mcqByTopic = analyticsData?.mcq_by_topic ?? [];

  // Strong: ≥ 80% accuracy with at least 3 attempts
  const strongTopics = mcqByTopic
    .filter(t => t.accuracy_pct >= 80 && t.questions_attempted >= 3);

  // Weak / Focus areas: < 60% accuracy with at least 3 attempts
  const focusAreas = mcqByTopic
    .filter(t => t.accuracy_pct < 60 && t.questions_attempted >= 3)
    .sort((a, b) => a.accuracy_pct - b.accuracy_pct);


  const firstName = profileName !== "Student" ? profileName.split(" ")[0] : "";
  const facts = [studentIdLabel, profileBranch, student.batch ? `Batch ${student.batch}` : "", student.currentStudyYear || ""].filter(Boolean);

  return (
    <div className="min-h-screen bg-paper text-ink-900">
      <Navbar />
      <main id="dashboard-top" className="mx-auto w-full max-w-[1240px] space-y-10 px-5 pb-24 pt-28 sm:px-8 sm:pt-32">
        <header className="border-b-2 border-ink-900 pb-6">
          <p className="label-mono">Dashboard{facts.length ? ` · ${facts.join(" · ")}` : ""}</p>
          <div className="mt-3 grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
            <h1 className="text-5xl sm:text-6xl font-semibold tracking-[-0.025em] text-ink-950">
              {firstName ? <>{firstName}&rsquo;s notebook</> : "Your notebook"}
            </h1>
            <div className="flex flex-wrap items-center gap-3">
              <label className="relative block w-full sm:w-72">
                <span className="sr-only">Search topics</span>
                <Search className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500 pointer-events-none" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchSubmit}
                  placeholder="Search topics"
                  className="w-full bg-transparent border-0 border-b border-ink-400 py-2 pl-7 pr-14 text-ink-900 placeholder:text-ink-500 focus:outline-none focus:border-ink-900 transition-colors"
                />
                <kbd className="pointer-events-none absolute right-0 top-1/2 hidden -translate-y-1/2 rounded-sm border border-ink-300 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 md:block">Ctrl K</kbd>
              </label>
              <button
                type="button"
                onClick={handleDownloadReport}
                disabled={!diagnostic || isGeneratingPdf}
                className="btn-ghost !min-h-[40px] !px-3.5 text-sm disabled:opacity-50 disabled:pointer-events-none"
                title="Download your placement scorecard as a PDF"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                {isGeneratingPdf ? "Preparing PDF…" : "Download report"}
              </button>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
            <nav aria-label="Student dashboard" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <a href="#my-assessments" className="font-medium text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]">My assessments</a>
              <a href="#learning-progress-heading" className="font-medium text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]">Progress</a>
              <a href="#learning-roadmap" className="font-medium text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]">Learn</a>
              <Link to="/top-100-codes" className="font-medium text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]">Coding practice</Link>
              <Link to="/topics" className="font-medium text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]">Topics</Link>
              <a href="https://cdc-hitam.onrender.com/" target="_blank" rel="noopener noreferrer" aria-label="CDC Explorer (opens another site)" className="inline-flex items-center gap-1 font-medium text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]">
                CDC Explorer<ExternalLink className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
              </a>
            </nav>
            <button type="button" onClick={onSignOut} className="press inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-redpen-700">
              <LogOut className="w-4 h-4" aria-hidden="true" />Sign out
            </button>
          </div>
        </header>

          <StudentPriority tests={publishedTests} clockOffset={publishedClockOffset}
            lastTopic={analyticsData?.recent_topics_visited?.[0]} loading={analyticsLoading || publishedState === "loading"} />
          <StudentAssessments tests={publishedTests} state={publishedState} clockOffset={publishedClockOffset}
            onRefresh={loadPublishedTests} />

          <section aria-labelledby="learning-progress-heading" className="space-y-3">
            <h2 id="learning-progress-heading" className="text-xl font-extrabold tracking-tight">Learning progress</h2>
            {analyticsLoading && <p role="status" className="text-sm text-slate-600">Loading learning progress…</p>}
            {analyticsError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p>Couldn’t load your learning progress.</p>
              <button type="button" className="font-semibold underline" onClick={() => setAnalyticsReload(value => value + 1)}>Retry progress</button>
            </div>}
            {analyticsData && !analyticsError && <div className="grid gap-4 sm:grid-cols-3">
            {/* Quiz accuracy */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:-translate-y-0.5 hover:shadow-md hover:border-blue-200/90 transition-all duration-200 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                    <Target className="w-5 h-5 text-emerald-600" />
                  </div>
                  <div>
                    <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                      {(analyticsData?.mcq_attempts ?? analyticsData?.mcq_topics_attempted) ? `${analyticsData.mcq_accuracy_pct ?? 0}%` : "—"}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-400">MCQ Accuracy</div>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full shrink-0">
                  {analyticsData?.mcq_attempts != null ? `${analyticsData.mcq_attempts} attempts` : `${analyticsData?.mcq_topics_attempted ?? 0} quiz topics`}
                </span>
              </div>
              <div className="mt-3">
                <Progress
                  value={Number(analyticsData?.mcq_accuracy_pct ?? 0)}
                  className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-emerald-600"
                />
              </div>
            </div>

            {/* Coding progress */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:-translate-y-0.5 hover:shadow-md hover:border-blue-200/90 transition-all duration-200 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                    <Code2 className="w-5 h-5 text-purple-600" />
                  </div>
                  <div>
                    <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                      {analyticsData?.practice_examples_passed_total ?? 0}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-400">Coding practice completed</div>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-purple-700 bg-purple-50 border border-purple-200/80 px-2 py-0.5 rounded-full shrink-0">
                  Examples passed
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-500">{analyticsData?.verified_coding_solved ?? 0} verified assessment solutions</p>
              <Link to="/top-100-codes" className="mt-2 text-xs font-semibold text-blue-700">View practice</Link>
            </div>

            {/* Coding practice progress */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs hover:-translate-y-0.5 hover:shadow-md hover:border-emerald-200/90 transition-all duration-200 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                    <Trophy className="w-5 h-5 text-amber-600" />
                  </div>
                  <div>
                    <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                      {analyticsData?.top100_solved ?? 0} <span className="text-slate-400 text-sm font-bold">/ {TOP_100_QUESTION_COUNT}</span>
                    </div>
                    <div className="text-[11px] font-semibold text-slate-400">Coding practice</div>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full shrink-0">
                  {Math.min(100, Math.round(((analyticsData?.top100_solved ?? 0) / TOP_100_QUESTION_COUNT) * 100))}%
                </span>
              </div>
              <div className="mt-3">
                <Progress
                  value={Math.min(100, (Number(analyticsData?.top100_solved ?? 0) / TOP_100_QUESTION_COUNT) * 100)}
                  className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-amber-500"
                />
              </div>
            </div>
          </div>}

            {analyticsData && !analyticsError && (
              <p className="text-sm text-slate-600">
                {analyticsData.topics_viewed ?? 0} topics explored · {analyticsData.streak_days ?? 0} active days in the last 30 days
              </p>
            )}
          </section>

          {analyticsData && !analyticsError && <div className="grid gap-4 lg:grid-cols-2">
              {/* ── Coding practice breakdown ──────────────────────────── */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-2xs hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                      <Trophy className="w-4 h-4 text-amber-600" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 leading-none">Coding practice by difficulty</h2>
                      <p className="text-[11px] text-slate-400 mt-0.5">High-frequency FAANG & Product Interview Problems</p>
                    </div>
                  </div>
                  <Link
                    to="/top-100-codes"
                    className="text-[11px] font-bold text-amber-600 hover:text-amber-700 flex items-center gap-1"
                  >
                    Practice Now <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-center">
                  <div className="sm:col-span-1 border-r sm:border-slate-100 pr-2">
                    <div className="text-2xl font-black text-slate-900 tracking-tight">
                      {analyticsData?.top100_summary?.solved_total ?? analyticsData?.top100_solved ?? 0}
                      <span className="text-slate-400 text-sm font-bold"> / {TOP_100_QUESTION_COUNT}</span>
                    </div>
                    <div className="text-[11px] font-semibold text-slate-400">Total Solved</div>
                    <div className="mt-2 text-[10px] text-slate-500">
                      Attempted: <strong className="text-slate-800">{analyticsData?.top100_summary?.attempted_total ?? 0}</strong>
                    </div>
                  </div>

                  <div className="sm:col-span-3 space-y-2.5">
                    {/* Easy */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-bold">
                        <span className="text-emerald-700 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          Easy Problems
                        </span>
                        <span className="text-slate-600 font-mono">
                          {analyticsData?.top100_summary?.easy_solved ?? 0} Solved
                        </span>
                      </div>
                      <Progress
                        value={Math.min(100, ((analyticsData?.top100_summary?.easy_solved ?? 0) / TOP_100_DIFFICULTY_COUNTS.Easy) * 100)}
                        className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-emerald-500"
                      />
                    </div>

                    {/* Medium */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-bold">
                        <span className="text-amber-700 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                          Medium Problems
                        </span>
                        <span className="text-slate-600 font-mono">
                          {analyticsData?.top100_summary?.medium_solved ?? 0} Solved
                        </span>
                      </div>
                      <Progress
                        value={Math.min(100, ((analyticsData?.top100_summary?.medium_solved ?? 0) / TOP_100_DIFFICULTY_COUNTS.Medium) * 100)}
                        className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-amber-500"
                      />
                    </div>

                    {/* Hard */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-bold">
                        <span className="text-rose-700 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-rose-500" />
                          Hard Problems
                        </span>
                        <span className="text-slate-600 font-mono">
                          {analyticsData?.top100_summary?.hard_solved ?? 0} Solved
                        </span>
                      </div>
                      <Progress
                        value={Math.min(100, ((analyticsData?.top100_summary?.hard_solved ?? 0) / TOP_100_DIFFICULTY_COUNTS.Hard) * 100)}
                        className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-rose-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

            <section aria-labelledby="mastery-heading" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 id="mastery-heading" className="font-bold">Strongest topics</h2>
              {strongTopics.length ? (
                <ul className="flex flex-wrap gap-2">
                  {strongTopics.map(topic => (
                    <li key={topic.topic_slug}>
                      <Link to={`/topics/${encodeURIComponent(topic.topic_slug)}`}
                        className="inline-flex rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-medium capitalize text-emerald-800">
                        {topic.topic_slug.replace(/-/g, " ")} · {topic.accuracy_pct}%
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-600">Topics appear here once you reach 80% accuracy across at least three quiz attempts.</p>}
            </section>
          </div>}

          <section id="learning-roadmap" tabIndex={-1} aria-labelledby="learning-roadmap-heading"
            className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 id="learning-roadmap-heading" className="text-xl font-extrabold tracking-tight">What to practice next</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {focusAreas.slice(0, 2).map(topic => (
                <Link key={topic.topic_slug} to={`/topics/${encodeURIComponent(topic.topic_slug)}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4 hover:border-blue-300">
                  <div>
                    <p className="font-semibold capitalize text-slate-900">Review {topic.topic_slug.replace(/-/g, " ")}</p>
                    <p className="mt-1 text-sm text-slate-600">{topic.accuracy_pct}% accuracy across {topic.questions_attempted} attempts</p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                </Link>
              ))}
              {focusAreas.length < 2 && (
                <Link to="/top-100-codes" className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 hover:border-blue-300">
                  <div>
                    <p className="font-semibold text-slate-900">Coding practice</p>
                    <p className="mt-1 text-sm text-slate-600">Pick a problem at your difficulty level.</p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                </Link>
              )}
            </div>
          </section>

          {/* ── INTERACTIVE ACTIVITY & PRACTICE EVIDENCE LOG ───────────────────── */}
          {analyticsData && !analyticsError && <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
                  <Clock className="w-4 h-4 text-slate-600" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 leading-none">Practice Activity & Evidence Stream</h2>
                  <p className="text-[11px] text-slate-400 mt-0.5">Persisted in database: code submissions, quiz attempts & topics</p>
                </div>
              </div>

              {/* Tab Toggle Buttons */}
              <div className="flex items-center p-1 bg-slate-100/80 rounded-xl border border-slate-200/60 text-xs font-bold text-slate-600">
                <button
                  onClick={() => setActivityTab("coding")}
                  className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                    activityTab === "coding"
                      ? "bg-white text-blue-600 shadow-2xs font-extrabold"
                      : "hover:text-slate-900"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Coding ({analyticsData?.recent_submissions?.length ?? 0})
                </button>

                <button
                  onClick={() => setActivityTab("mcq")}
                  className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                    activityTab === "mcq"
                      ? "bg-white text-blue-600 shadow-2xs font-extrabold"
                      : "hover:text-slate-900"
                  }`}
                >
                  <Target className="w-3.5 h-3.5" />
                  Quizzes ({analyticsData?.recent_mcq_attempts?.length ?? 0})
                </button>

                <button
                  onClick={() => setActivityTab("topics")}
                  className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                    activityTab === "topics"
                      ? "bg-white text-blue-600 shadow-2xs font-extrabold"
                      : "hover:text-slate-900"
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Topics ({analyticsData?.recent_topics_visited?.length ?? 0})
                </button>
              </div>
            </div>

            <div className="p-5 sm:p-6">
              {/* Tab 1: Coding Submissions */}
              {activityTab === "coding" && (
                <div>
                  {analyticsData?.recent_submissions?.length ? (
                    <div className="divide-y divide-slate-100">
                      {analyticsData.recent_submissions.map((sub, idx) => {
                        const verdict = sub.verdict?.toLowerCase();
                        const completed = verdict === "accepted" || verdict === "examples_passed";
                        const practiceProblem = sub.topic_slug === "top-100-codes";
                        const problemUrl = practiceProblem
                          ? `/top-100-codes?problem=${encodeURIComponent(sub.problem_id)}`
                          : sub.topic_slug ? `/topics/${encodeURIComponent(sub.topic_slug)}` : "/top-100-codes";
                        const label = sub.completion_type === "legacy_completion" ? "Previously recorded"
                          : verdict === "examples_passed" ? "Completed"
                          : verdict === "examples_failed" ? "Attempted" : sub.verdict;

                        return (
                          <article key={sub.id ?? idx} className="py-3 first:pt-0 last:pb-0">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                  completed ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
                                }`}>
                                  {completed ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                                </div>
                                <div>
                                  <div className="text-xs font-bold text-slate-900">
                                    {sub.problem_title || `Problem #${sub.problem_id}`}
                                  </div>
                                  <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                                    <span>{practiceProblem || sub.completion_type === "practice_examples" ? "Examples" : "Tests"} passed {sub.passed ?? 0} / {sub.total ?? 0}</span>
                                    {!!sub.runtime_ms && <span>• {sub.runtime_ms}ms runtime</span>}
                                    {(sub.executed_at || sub.ts) && <span>• {new Date((sub.executed_at || sub.ts)!).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  completed ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : "bg-rose-50 text-rose-700 border border-rose-200"
                                }`}>
                                  {label}
                                </span>
                                <Link
                                  to={problemUrl}
                                  className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-0.5"
                                >
                                  Open question <ChevronRight className="w-3.5 h-3.5" />
                                </Link>
                              </div>
                            </div>
                            {sub.code && (
                              <details className="mt-2 ml-11">
                                <summary className="cursor-pointer text-xs font-semibold text-blue-700">
                                  {completed ? "View saved solution" : "View submitted code"}{sub.language && ` (${sub.language})`}
                                </summary>
                                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{sub.code}</pre>
                              </details>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-slate-400 space-y-2">
                      <Code2 className="w-8 h-8 mx-auto text-slate-300" />
                      <p className="text-xs font-semibold">No coding submissions recorded yet.</p>
                      <p className="text-[11px] text-slate-400">Run code in Coding practice or topic sandboxes to build your submission record.</p>
                      <Link
                        to="/top-100-codes"
                        className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-700 mt-2"
                      >
                        Start Coding <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: MCQ & Quiz Attempts with Analysis */}
              {activityTab === "mcq" && (
                <div>
                  {analyticsData?.recent_mcq_attempts?.length ? (
                    <div className="space-y-3">
                      {analyticsData?.recent_mcq_attempts?.map((mcq, idx) => {
                        const isExpanded = expandedMcqId === idx;
                        return (
                          <div
                            key={idx}
                            className="rounded-xl border border-slate-200/90 p-4 transition-all bg-white hover:border-blue-200"
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="space-y-1.5 flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                                    {mcq.topic_slug?.replace(/-/g, " ") || "Quiz"}
                                  </span>
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                    mcq.is_correct
                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      : "bg-rose-50 text-rose-700 border border-rose-200"
                                  }`}>
                                    {mcq.is_correct ? "Correct Answer" : "Incorrect"}
                                  </span>
                                  {mcq.ts && (
                                    <span className="text-[10px] text-slate-400">
                                      {new Date(mcq.ts).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                                    </span>
                                  )}
                                </div>

                                <p className="text-xs font-bold text-slate-900 leading-snug">
                                  {mcq.question_text || (mcq.question_id ? `Question ${mcq.question_id}` : "Quiz question")}
                                </p>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                                  <div className={`p-2 rounded-lg border flex items-center gap-2 ${
                                    mcq.is_correct
                                      ? "bg-emerald-50/60 border-emerald-200 text-emerald-800"
                                      : "bg-rose-50/60 border-rose-200 text-rose-800"
                                  }`}>
                                    <span className="font-bold">Your Choice:</span>
                                    <span className="font-medium truncate">{mcq.selected_answer || "None"}</span>
                                  </div>

                                  {!mcq.is_correct && mcq.correct_answer && (
                                    <div className="p-2 rounded-lg border bg-emerald-50/60 border-emerald-200 text-emerald-800 flex items-center gap-2">
                                      <span className="font-bold">Correct Solution:</span>
                                      <span className="font-medium truncate">{mcq.correct_answer}</span>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {mcq.explanation && (
                                <button
                                  onClick={() => setExpandedMcqId(isExpanded ? null : idx)}
                                  className="text-slate-400 hover:text-blue-600 p-1 rounded transition-colors shrink-0"
                                  title={isExpanded ? "Hide Analysis" : "View Explanation"}
                                >
                                  {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                </button>
                              )}
                            </div>

                            {/* Expanded Explanation */}
                            {isExpanded && mcq.explanation && (
                              <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-600 bg-slate-50 p-3 rounded-lg leading-relaxed">
                                <strong className="text-slate-900 font-bold block mb-1">Concept Analysis & Explanation:</strong>
                                {mcq.explanation}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-slate-400 space-y-2">
                      <Target className="w-8 h-8 mx-auto text-slate-300" />
                      <p className="text-xs font-semibold">No quiz attempts recorded yet.</p>
                      <p className="text-[11px] text-slate-400">Take topic quizzes to view full question analyses, your selected answers, and correct explanations here.</p>
                      <Link
                        to="/topics"
                        className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-700 mt-2"
                      >
                        Explore Quizzes <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 3: Topics Explored */}
              {activityTab === "topics" && (
                <div>
                  {analyticsData?.recent_topics_visited?.length ? (
                    <div className="divide-y divide-slate-100">
                      {analyticsData?.recent_topics_visited?.map((top, idx) => (
                        <div key={idx} className="py-3 flex items-center justify-between gap-4 first:pt-0 last:pb-0">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                              <BookOpen className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="text-xs font-bold text-slate-900 capitalize">
                                {top.topic_name || top.topic_slug.replace(/-/g, " ")}
                              </div>
                              <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                                <span>Tab: <strong className="text-slate-600 capitalize">{top.tab || "Overview"}</strong></span>
                                {top.duration_seconds ? (
                                  <span>• {Math.floor(top.duration_seconds / 60)}m {top.duration_seconds % 60}s study time</span>
                                ) : null}
                                {top.started_at && <span>• {new Date(top.started_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>}
                              </div>
                            </div>
                          </div>

                          <Link
                            to={`/topics/${encodeURIComponent(top.topic_slug)}`}
                            className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-0.5 shrink-0"
                          >
                            Resume <ChevronRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-slate-400 space-y-2">
                      <BookOpen className="w-8 h-8 mx-auto text-slate-300" />
                      <p className="text-xs font-semibold">No topic sessions recorded yet.</p>
                      <p className="text-[11px] text-slate-400">Every topic you visit will track your study duration and learning history.</p>
                      <Link
                        to="/topics"
                        className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-700 mt-2"
                      >
                        Browse Curriculum <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>}

          {/* ─────────────────────────────────────────────────────────────
              PLACEMENT ASSESSMENT
          ───────────────────────────────────────────────────────────── */}
          <div className="relative rounded-2xl bg-white border border-slate-200/90 shadow-2xs overflow-hidden transition-all duration-200 hover:shadow-md">
            <div className="h-1.5 w-full bg-blue-600" />
            <div className="p-5 sm:p-6">
              {placement ? (
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold">
                        <ClipboardCheck className="w-3.5 h-3.5 text-blue-600" />
                        HITAM CDC Placement Assessment
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                        placement.proctoring_clearance === 'PASSED'
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-rose-50 text-rose-700 border border-rose-200"
                      }`}>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {placement.proctoring_clearance === 'PASSED'
                          ? 'Proctoring passed'
                          : placement.proctoring_clearance === 'DISQUALIFIED'
                            ? 'Disqualified'
                            : 'Proctoring flagged'}
                      </span>
                      {placement.submitted_at && (
                        <span className="text-[11px] font-semibold text-slate-400">
                          Submitted on {new Date(placement.submitted_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <span className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
                          {placement.total_marks}
                          <span className="text-slate-400 text-lg font-bold"> / {placement.max_marks}</span>
                        </span>
                        <span className="text-sm font-extrabold text-blue-600 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100">
                          {placement.percentage}% Diagnostic Score
                        </span>
                        <span className="text-xs font-bold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
                          Score-based readiness: <strong className="text-indigo-600 font-extrabold">{placement.placement_tier}</strong>
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 font-medium mt-1.5">
                        {placement.readiness_band}
                      </p>
                    </div>

                    {/* Matched Recruiters */}
                    {Boolean(placement.target_recruiters?.length) && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">Preparation examples</span>
                        {placement.target_recruiters.map((rec: string) => (
                          <span key={rec} className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-colors">
                            <Building2 className="w-3 h-3 text-slate-500" />
                            {rec}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap lg:flex-col gap-2 shrink-0">
                    <button
                      onClick={handleDownloadReport}
                      disabled={isGeneratingPdf}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all hover:scale-[1.02] active:scale-[0.98]"
                    >
                      <Download className={`w-4 h-4 ${isGeneratingPdf ? "animate-bounce" : ""}`} />
                      {isGeneratingPdf ? "Generating Report..." : "Download Official CDC Report"}
                    </button>
                    <Link
                      to="/assessment"
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-all hover:text-slate-900"
                    >
                      <ExternalLink className="w-4 h-4 text-slate-400" />
                      Review Assessment Breakdown
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold uppercase tracking-wider">
                      Diagnostic Milestone
                    </div>
                    <h3 className="text-base sm:text-lg font-black text-slate-900">
                      {analyticsLoading ? "Loading placement result…" : diagnostic ? "CDC Placement Assessment" : analyticsError ? "Placement result unavailable" : "CDC Placement Assessment · Not attempted"}
                    </h3>
                    <p className="text-xs text-slate-500 max-w-xl">
                      {diagnostic ? `${diagnostic.total_marks} / ${diagnostic.max_marks} (${diagnostic.percentage}%)` : "Review your readiness across aptitude, verbal skills, computer fundamentals, and coding."}
                    </p>
                  </div>
                  <Link
                    to="/assessment"
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-sm transition-all hover:scale-105 active:scale-95 shrink-0"
                  >
                    <PlayCircle className="w-4 h-4" />
                    {diagnostic ? "Open assessment" : "Go to placement assessment"}
                  </Link>
                </div>
              )}
            </div>
          </div>

      </main>
      <Footer />
    </div>
  );
}
