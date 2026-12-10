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


  return (
    <div className="flex min-h-screen flex-col bg-[#f8fafc] font-sans text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-900 lg:flex-row">
      {/* ─────────────────────────────────────────────────────────────
          1. LEFT SIDEBAR
      ───────────────────────────────────────────────────────────── */}
      <aside className="flex shrink-0 flex-col justify-between border-b border-slate-200/80 bg-white shadow-sm lg:sticky lg:top-0 lg:z-20 lg:h-screen lg:w-64 lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div className="p-4 lg:p-5">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-3 group">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/80 flex items-center justify-center text-blue-600 shadow-sm group-hover:scale-105 transition-transform">
              <Lightbulb className="w-5 h-5 fill-blue-500/20 text-blue-600" />
            </div>
            <div>
              <div className="font-extrabold text-xl tracking-tight text-slate-900 leading-none flex items-center">
                Learn<span className="text-blue-600">Iverse</span>
              </div>
              <p className="text-[10px] text-slate-400 font-semibold tracking-wider uppercase mt-1">
                Learn. Practice. Place.
              </p>
            </div>
          </Link>

          {/* Navigation Links with Active Indicator Strip */}
          <nav aria-label="Student dashboard" className="mt-4 flex gap-2 overflow-x-auto pb-1 [&>*]:w-auto [&>*]:shrink-0 [&>*]:whitespace-nowrap lg:mt-8 lg:block lg:space-y-1.5 lg:overflow-visible lg:pb-0 lg:[&>*]:w-full">
            <a href="#dashboard-top" className="flex items-center gap-3 rounded-xl bg-blue-50 px-3.5 py-2.5 text-sm font-bold text-blue-700">
              <LayoutDashboard className="h-4 w-4" aria-hidden="true" /> Dashboard
            </a>

            <a
              href="#my-assessments"
              className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <ClipboardList className="h-4 w-4 text-slate-500" aria-hidden="true" />
              My assessments
            </a>

            <a
              href="#learning-roadmap"
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-all"
            >
              <BookOpen className="w-4 h-4 text-slate-500" />
              Learn
            </a>

            <Link
              to="/top-100-codes"
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-all"
            >
              <Code2 className="w-4 h-4 text-slate-500" />
              Practice
            </Link>

            <Link
              to="/topics"
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-all"
            >
              <LayoutGrid className="w-4 h-4 text-slate-500" />
              Topics
            </Link>

            <a
              href="https://cdc-hitam.onrender.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-all"
            >
              <ExternalLink className="w-4 h-4 text-slate-500" aria-hidden="true" />
              CDC Explorer
            </a>

            <Link
              to="/assessment"
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-all group"
            >
              <span className="flex items-center gap-3">
                <ClipboardCheck className="w-4 h-4 text-slate-500 group-hover:text-blue-600 transition-colors" />
                Placement Test
              </span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700">Active</span>
            </Link>

            

          </nav>
        </div>

        {/* Sidebar Bottom: Motivational Quote & Mountain Artwork */}
        <div className="relative hidden overflow-hidden px-5 pb-4 pt-6 lg:block">
          {/* Decorative double quote */}
          <div className="text-4xl font-serif text-blue-200/80 font-black leading-none mb-1">“</div>
          <p className="font-serif italic text-slate-700 text-sm leading-snug relative z-10 max-w-[180px]">
            Discipline today, dreams tomorrow.
          </p>

          {/* Soft Watercolor Mountain Graphic in Left Sidebar */}
          <div className="mt-4 -mx-5 -mb-4 opacity-75 pointer-events-none">
            <svg viewBox="0 0 240 100" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto">
              <path
                d="M0 100L45 58C52 51 64 53 72 61L95 82C102 88 112 87 118 80L148 42C156 32 170 32 178 41L215 82C222 90 231 93 240 93V100H0Z"
                fill="url(#sidebarMtn1)"
                opacity="0.65"
              />
              <path
                d="M30 100L82 35C89 26 102 26 109 35L145 78C152 86 163 87 170 80L195 55C202 48 213 49 220 57L240 78V100H30Z"
                fill="url(#sidebarMtn2)"
                opacity="0.85"
              />
              <defs>
                <linearGradient id="sidebarMtn1" x1="120" y1="35" x2="120" y2="100" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#93c5fd" stopOpacity="0.5" />
                  <stop stopColor="#dbeafe" stopOpacity="0.05" />
                </linearGradient>
                <linearGradient id="sidebarMtn2" x1="135" y1="25" x2="135" y2="100" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#60a5fa" stopOpacity="0.75" />
                  <stop stopColor="#bfdbfe" stopOpacity="0.1" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          <div className="pt-2 text-[10px] text-slate-400 font-medium relative z-10">
            v1.0.0 <br />
            Built for learners, by learners.
          </div>
        </div>
      </aside>

      {/* ─────────────────────────────────────────────────────────────
          2. MAIN CONTENT AREA (Header + Body Grid)
      ───────────────────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* TOP SEARCH, ACTION CTA & PROFILE BAR */}
        <header className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-md sm:px-8">
          {/* Search Box with Working Keyboard Shortcut */}
          <div className="relative w-full max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              aria-label="Search topics"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchSubmit}
              placeholder="Search topics, questions, or ask Learniverse..."
              className="w-full rounded-xl border border-slate-200/90 bg-slate-50 py-2 pl-9 pr-3 text-xs font-medium text-slate-800 transition-all placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 md:pr-14"
            />
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-400 shadow-2xs md:block">
              Ctrl K
            </kbd>
          </div>

          {/* Right Action Icons & User Profile Pill */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-3">
            {/* Download Report Action Button */}
            <button
              onClick={handleDownloadReport}
              disabled={!diagnostic || isGeneratingPdf}
              className="hidden md:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs shadow-blue-500/25 hover:shadow-md transition-all hover:scale-[1.02] active:scale-[0.98]"
              title="Download Official Placement Scorecard PDF"
            >
              <Download className={`w-3.5 h-3.5 ${isGeneratingPdf ? "animate-bounce" : ""}`} />
              <span>{isGeneratingPdf ? "Generating..." : "Download Report"}</span>
            </button>

            {/* Sparkles AI Action */}
            <button 
              onClick={() => navigate("/topics")}
              className="w-9 h-9 rounded-xl text-slate-500 hover:text-blue-600 hover:bg-blue-50/70 border border-transparent hover:border-blue-100 flex items-center justify-center transition-all"
              title="Ask AI Mentor"
            >
              <Sparkles className="w-4 h-4 text-blue-500" />
            </button>

            {/* User Profile Pill */}
            <div className="flex items-center gap-2.5 pl-2 border-l border-slate-200/80">
              <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-bold text-xs flex items-center justify-center shadow-xs ring-2 ring-blue-100">
                {profileName.slice(0, 1).toUpperCase()}
              </div>
              <div className="text-left hidden sm:block leading-tight">
                <div className="text-xs font-bold text-slate-900 tracking-tight">
                  {profileName !== "Student" ? profileName : (studentIdLabel || "Student Profile")}
                </div>
                <div className="text-[10px] font-semibold text-slate-400">
                  {profileBranch || "HITAM"} {student?.currentStudyYear ? `• ${student.currentStudyYear}` : ""}
                </div>
              </div>
            </div>

            {/* Logout Button */}
            <button
              onClick={onSignOut}
              className="ml-1 p-2 text-slate-400 hover:text-rose-500 rounded-xl hover:bg-rose-50 transition-colors flex items-center justify-center"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* DASHBOARD BODY CONTAINER */}
        <main id="dashboard-top" className="scroll-mt-20 mx-auto w-full max-w-[1600px] space-y-6 p-4 sm:p-8">
          {/* ─────────────────────────────────────────────────────────────
              3. HERO / WELCOME BANNER (With Authentic Calligraphy & Mountains)
          ───────────────────────────────────────────────────────────── */}
          <div className="relative rounded-2xl bg-gradient-to-r from-blue-50/70 via-indigo-50/40 to-slate-50 border border-blue-100/90 p-6 sm:p-7 overflow-hidden shadow-xs">
            {/* Top Right Learniverse Quote */}
            <div className="absolute top-4 right-6 text-right hidden md:block z-10">
              <p className="text-xs font-medium text-slate-500 italic">
                “A better you for a bigger tomorrow.”
              </p>
              <p className="text-[11px] font-semibold text-slate-400 mt-0.5">— LearnIverse</p>
            </div>

            {/* Floating Authentic Handwritten Script: Small Steps Big Placements */}
            <div className="absolute top-5 left-[34%] hidden lg:block pointer-events-none z-10 transform -rotate-2">
              <span 
                className="font-['Caveat',cursive] font-bold text-3xl tracking-wide select-none drop-shadow-xs"
                style={{ color: "rgba(30, 58, 138, 0.42)" }}
              >
                Small Steps Big Placements
              </span>
            </div>

            {/* Soft Watercolor Mountain SVG Illustration Background */}
            <div className="absolute right-0 top-0 bottom-0 w-1/2 max-w-lg pointer-events-none opacity-80 overflow-hidden flex items-end justify-end">
              <svg viewBox="0 0 520 180" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto">
                <path
                  d="M120 180L210 75C225 57 252 57 267 75L325 145C335 157 353 158 365 147L415 95C428 82 449 83 460 97L520 170V180H120Z"
                  fill="url(#bannerMtn1)"
                  opacity="0.5"
                />
                <path
                  d="M220 180L305 45C318 28 344 28 357 45L425 130C435 142 452 144 464 133L520 80V180H220Z"
                  fill="url(#bannerMtn2)"
                  opacity="0.75"
                />
                <path
                  d="M310 180L375 25C388 8 412 8 425 25L520 150V180H310Z"
                  fill="url(#bannerMtn3)"
                  opacity="0.95"
                />
                <defs>
                  <linearGradient id="bannerMtn1" x1="320" y1="60" x2="320" y2="180" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#93c5fd" stopOpacity="0.4" />
                    <stop stopColor="#ffffff" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="bannerMtn2" x1="370" y1="30" x2="370" y2="180" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#60a5fa" stopOpacity="0.6" />
                    <stop stopColor="#dbeafe" stopOpacity="0.05" />
                  </linearGradient>
                  <linearGradient id="bannerMtn3" x1="415" y1="10" x2="415" y2="180" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#3b82f6" stopOpacity="0.8" />
                    <stop stopColor="#93c5fd" stopOpacity="0.1" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            {/* Left Content */}
            <div className="relative z-10 space-y-3">
              <div>
                <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
                  WELCOME BACK,
                </p>
                <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                  {profileName}
                </h1>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Keep learning. You're building your future.
                </p>
              </div>

              {/* Metadata Badges Row */}
              <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-semibold text-slate-600">
                {studentIdLabel && <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 shadow-2xs">
                  <IdCard className="w-3.5 h-3.5 text-slate-400" />
                  {studentIdLabel}
                </span>}
                {profileBranch && <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1">
                  <GraduationCap className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  {profileBranch}
                </span>}
                {student.batch && <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1">Batch {student.batch}</span>}
                {student.currentStudyYear && <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1">{student.currentStudyYear}</span>}
              </div>
            </div>
          </div>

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
                  className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-gradient-to-r [&>div]:from-emerald-600 [&>div]:to-teal-600"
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

            {/* Top 100 progress */}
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
                    <div className="text-[11px] font-semibold text-slate-400">Top 100 Codes</div>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full shrink-0">
                  {Math.min(100, Math.round(((analyticsData?.top100_solved ?? 0) / TOP_100_QUESTION_COUNT) * 100))}%
                </span>
              </div>
              <div className="mt-3">
                <Progress
                  value={Math.min(100, (Number(analyticsData?.top100_solved ?? 0) / TOP_100_QUESTION_COUNT) * 100)}
                  className="h-1.5 bg-slate-100 rounded-full [&>div]:bg-gradient-to-r [&>div]:from-amber-500 [&>div]:to-orange-500"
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
              {/* ── TOP 100 CODES BREAKDOWN CARD ──────────────────────────── */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-2xs hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                      <Trophy className="w-4 h-4 text-amber-600" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 leading-none">Top 100 Codes Challenge</h2>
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
                    <p className="font-semibold text-slate-900">Practice Top 100 Codes</p>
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
                      <p className="text-[11px] text-slate-400">Run code in Top 100 Codes or topic sandboxes to build your submission record.</p>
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
            <div className="h-1.5 w-full bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600" />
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
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs shadow-blue-500/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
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
      </div>
    </div>
  );
}
