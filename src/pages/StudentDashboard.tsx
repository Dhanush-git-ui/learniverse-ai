import React, { useCallback, useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Code2,
  ClipboardCheck,
  Search,
  Clock,
  Trophy,
  Building2,
  ShieldCheck,
  Target,
  CheckCircle2,
  ChevronRight,
  ArrowRight,
  Download,
  ExternalLink,
  LogOut,
  XCircle,
  ChevronDown,
  ChevronUp,
  PlayCircle,
} from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { StudentAssessments } from "@/components/dashboard/StudentAssessments";
import jsPDF from "jspdf";
import { authorizedFetch, clearAuthSession, hasAuthSession, logoutAuthSession } from "@/utils/apiAuth";
import { HitamLoginModal } from "@/components/auth/HitamLoginModal";
import { StudentPriority } from "@/components/dashboard/StudentPriority";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";
import { displayStudentId } from "@/utils/studentIdentity";
import type { DashboardAnalytics, LegacyStudentDashboard, StudentProfile } from "@/types/studentDashboard";
import { assessmentClockOffset, type PublishedAssessment } from "@/utils/scheduledAssessment";
import { TOP_100_DIFFICULTY_COUNTS, TOP_100_QUESTION_COUNT } from "@/data/top100Data";

type StudentSession = StudentProfile & { roll_number: string };

function readStudentSession(): StudentSession | null {
  if (!hasAuthSession()) return null;
  try {
    const profile: StudentProfile = JSON.parse(
      localStorage.getItem("learniverse_student")
        || localStorage.getItem("learniverse_user")
        || "null"
    ) || {};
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
      setSession(current => (current?.roll_number === next?.roll_number ? current : next));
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
      <div className="min-h-screen bg-white text-ink-900 flex flex-col">
        <Navbar />
        <main className="flex-1 flex items-center justify-center px-5 pt-24 pb-20">
          <div className="max-w-md w-full rounded-xl border border-ink-200 bg-paper-deep p-8 space-y-4">
            <h1 className="font-display text-3xl font-semibold text-ink-950">Student dashboard</h1>
            <p className="font-sans text-sm text-ink-600 leading-relaxed">
              Sign in with your student account to view your assessments and learning progress.
            </p>
            <button type="button" onClick={() => setShowLogin(true)} className="btn-primary">
              Sign in
            </button>
          </div>
          <HitamLoginModal isOpen={showLogin} onClose={() => setShowLogin(false)} />
        </main>
        <Footer />
      </div>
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
  const [publishedState, setPublishedState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [publishedClockOffset, setPublishedClockOffset] = useState(0);
  const publishedRequest = useRef<AbortController | null>(null);

  const loadPublishedTests = useCallback(async () => {
    publishedRequest.current?.abort();
    const controller = new AbortController();
    publishedRequest.current = controller;
    setPublishedState("loading");
    try {
      const response = await authorizedFetch("/api/assessment/published-tests", { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401 && hasAuthSession()) {
        clearAuthSession();
        return;
      }
      if (!response.ok) throw new Error("Could not load published tests.");
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.items)) throw new Error("Could not load published tests.");
      setPublishedTests(data.items);
      setPublishedClockOffset(assessmentClockOffset(data.server_time));
      setPublishedState("ready");
    } catch {
      if (controller.signal.aborted) return;
      setPublishedTests([]);
      setPublishedState("error");
    }
  }, []);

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
  const hasLegacyScore = Boolean(
    dashboardData?.test_status && dashboardData.test_status !== "not_started" && dashboardData.max_marks > 0
  );
  const diagnostic = placement ?? (hasLegacyScore ? dashboardData : null);
  const profileName = student.name || student.student_name || dashboardData?.student_name || "Student";
  const studentIdLabel = displayStudentId(student);
  const profileBranch = student.branch || student.branch_name || dashboardData?.branch;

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
      doc.text("Generated by Learniverse AI · Placement Assessment & Proctoring System", 20, 128);

      doc.save(`HITAM_${roll}_Placement_Report.pdf`);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const mcqByTopic = analyticsData?.mcq_by_topic ?? [];
  const strongTopics = mcqByTopic.filter(t => t.accuracy_pct >= 80 && t.questions_attempted >= 3);
  const focusAreas = mcqByTopic
    .filter(t => t.accuracy_pct < 60 && t.questions_attempted >= 3)
    .sort((a, b) => a.accuracy_pct - b.accuracy_pct);

  const firstName = profileName !== "Student" ? profileName.split(" ")[0] : "";
  const facts = [
    studentIdLabel,
    profileBranch,
    student.batch ? `Batch ${student.batch}` : "",
    student.currentStudyYear || "",
  ].filter(Boolean);

  const subNavClass =
    "rounded-md px-2.5 py-1.5 font-sans text-sm font-medium text-ink-700 hover:bg-blue-50 hover:text-blue-800 transition-colors";

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50/60 via-white to-white text-ink-900">
      <Navbar />
      <main id="dashboard-top" className="mx-auto w-full max-w-[1240px] space-y-10 px-5 pb-24 pt-28 sm:px-8 sm:pt-32">
        <header className="rounded-xl border border-blue-200/80 bg-gradient-to-r from-blue-50/80 via-white to-indigo-50/50 p-6 shadow-2xs">
          <p className="font-sans text-sm font-semibold text-blue-700">
            Student workspace{facts.length ? ` · ${facts.join(" · ")}` : ""}
          </p>
          <div className="mt-2 grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.025em] text-ink-950">
              {firstName ? <>{firstName}&rsquo;s workspace</> : "Your workspace"}
            </h1>
            <div className="flex flex-wrap items-center gap-3">
              <label className="relative block w-full sm:w-72">
                <span className="sr-only">Search topics</span>
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500 pointer-events-none" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchSubmit}
                  placeholder="Search topics"
                  className="h-10 w-full rounded-md border border-ink-300 bg-white pl-9 pr-14 font-sans text-base text-ink-950 placeholder:text-ink-500 focus-visible:border-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 md:text-sm"
                />
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-ink-200 bg-paper-deep px-1.5 py-0.5 font-mono text-[10px] text-ink-600 md:block">
                  Ctrl K
                </kbd>
              </label>
              <button
                type="button"
                onClick={handleDownloadReport}
                disabled={!diagnostic || isGeneratingPdf}
                className="btn-ghost !min-h-[40px] !px-4 text-sm disabled:opacity-50 disabled:pointer-events-none"
                title="Download your placement scorecard as a PDF"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>{isGeneratingPdf ? "Preparing PDF…" : "Download report"}</span>
              </button>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-ink-200 pt-4">
            <nav aria-label="Student dashboard" className="flex flex-wrap gap-1.5 sm:gap-2">
              <a href="#my-assessments" className={subNavClass}>My assessments</a>
              <a href="#learning-progress-heading" className={subNavClass}>Progress</a>
              <a href="#learning-roadmap" className={subNavClass}>Learn</a>
              <Link to="/top-100-codes" className={subNavClass}>Coding practice</Link>
              <Link to="/topics" className={subNavClass}>Topics</Link>
              <a
                href="https://cdc-hitam.onrender.com/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="CDC Explorer (opens another site)"
                className={`${subNavClass} inline-flex items-center gap-1`}
              >
                <span>CDC Explorer</span>
                <ExternalLink className="w-3.5 h-3.5 text-ink-500" aria-hidden="true" />
              </a>
            </nav>
            <button
              type="button"
              onClick={onSignOut}
              className="press inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-sans text-sm font-semibold text-ink-600 hover:bg-redpen-50 hover:text-redpen-700 transition-colors"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <StudentPriority
          tests={publishedTests}
          clockOffset={publishedClockOffset}
          lastTopic={analyticsData?.recent_topics_visited?.[0]}
          loading={analyticsLoading || publishedState === "loading"}
        />

        <StudentAssessments
          tests={publishedTests}
          state={publishedState}
          clockOffset={publishedClockOffset}
          onRefresh={loadPublishedTests}
        />

        <section aria-labelledby="learning-progress-heading" className="space-y-4">
          <h2 id="learning-progress-heading" className="font-heading text-2xl font-semibold text-ink-950">
            Learning progress
          </h2>
          {analyticsLoading && <p role="status" className="text-sm text-ink-600">Loading learning progress…</p>}
          {analyticsError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-mark-200 bg-mark-100 px-4 py-3 text-sm text-mark-800">
              <p className="font-medium">Couldn’t load your learning progress.</p>
              <button type="button" className="font-semibold underline hover:text-ink-950" onClick={() => setAnalyticsReload(v => v + 1)}>
                Retry progress
              </button>
            </div>
          )}
          {analyticsData && !analyticsError && (
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg border border-tick-200 bg-tick-50 text-tick-700 flex items-center justify-center shrink-0">
                      <Target className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                        {(analyticsData?.mcq_attempts ?? analyticsData?.mcq_topics_attempted)
                          ? `${analyticsData.mcq_accuracy_pct ?? 0}%`
                          : "0%"}
                      </div>
                      <div className="font-sans text-xs font-medium text-ink-600">MCQ Accuracy</div>
                    </div>
                  </div>
                  <span className="rounded-md border border-tick-200 bg-tick-50 px-2 py-0.5 text-xs font-semibold text-tick-800 shrink-0 tabular">
                    {analyticsData?.mcq_attempts != null
                      ? `${analyticsData.mcq_attempts} attempts`
                      : `${analyticsData?.mcq_topics_attempted ?? 0} quiz topics`}
                  </span>
                </div>
                <div className="mt-4">
                  <Progress
                    value={Number(analyticsData?.mcq_accuracy_pct ?? 0)}
                    className="h-2 bg-ink-100 rounded-full [&>div]:bg-tick-700"
                  />
                </div>
              </div>

              <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                      <Code2 className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                        {analyticsData?.practice_examples_passed_total ?? 0}
                      </div>
                      <div className="font-sans text-xs font-medium text-ink-600">Coding practice completed</div>
                    </div>
                  </div>
                  <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800 shrink-0">
                    Examples passed
                  </span>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2 text-xs">
                  <span className="text-ink-600 tabular">{analyticsData?.verified_coding_solved ?? 0} verified assessment solutions</span>
                  <Link to="/top-100-codes" className="ink-link font-semibold whitespace-nowrap">View practice</Link>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-ink-200 p-5 flex flex-col justify-between shadow-2xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                      <Trophy className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <div className="font-display text-2xl font-semibold text-ink-950 tabular">
                        {analyticsData?.top100_solved ?? 0}{" "}
                        <span className="font-sans text-sm font-medium text-ink-500">/ {TOP_100_QUESTION_COUNT}</span>
                      </div>
                      <div className="font-sans text-xs font-medium text-ink-600">Coding practice</div>
                    </div>
                  </div>
                  <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800 shrink-0 tabular">
                    {Math.min(100, Math.round(((analyticsData?.top100_solved ?? 0) / TOP_100_QUESTION_COUNT) * 100))}%
                  </span>
                </div>
                <div className="mt-4">
                  <Progress
                    value={Math.min(100, (Number(analyticsData?.top100_solved ?? 0) / TOP_100_QUESTION_COUNT) * 100)}
                    className="h-2 bg-ink-100 rounded-full [&>div]:bg-blue-700"
                  />
                </div>
              </div>
            </div>
          )}

          {analyticsData && !analyticsError && (
            <p className="text-sm text-ink-600 tabular">
              {analyticsData.topics_viewed ?? 0} topics explored · {analyticsData.streak_days ?? 0} active days in the last 30 days
            </p>
          )}
        </section>

        {analyticsData && !analyticsError && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="bg-white rounded-xl border border-ink-200 p-5 sm:p-6 shadow-2xs">
              <div className="flex items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Trophy className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-heading text-base font-semibold text-ink-950 leading-snug">Coding practice by difficulty</h2>
                    <p className="text-xs text-ink-600 mt-0.5">Curated placement & technical interview problems</p>
                  </div>
                </div>
                <Link to="/top-100-codes" className="ink-link text-xs font-semibold inline-flex items-center gap-1 shrink-0">
                  <span>Practice now</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-5 items-center">
                <div className="sm:col-span-1 sm:border-r sm:border-ink-200 sm:pr-4">
                  <div className="font-display text-3xl font-semibold text-ink-950 tabular">
                    {analyticsData?.top100_summary?.solved_total ?? analyticsData?.top100_solved ?? 0}
                    <span className="font-sans text-sm font-medium text-ink-500"> / {TOP_100_QUESTION_COUNT}</span>
                  </div>
                  <div className="text-xs font-medium text-ink-600 mt-1">Total solved</div>
                  <div className="mt-2 text-xs text-ink-600 tabular">
                    Attempted: <strong className="text-ink-950">{analyticsData?.top100_summary?.attempted_total ?? 0}</strong>
                  </div>
                </div>

                <div className="sm:col-span-3 space-y-3">
                  {[
                    {
                      label: "Easy problems",
                      solved: analyticsData?.top100_summary?.easy_solved ?? 0,
                      total: TOP_100_DIFFICULTY_COUNTS.Easy,
                      text: "text-tick-800",
                      bar: "[&>div]:bg-tick-700",
                    },
                    {
                      label: "Medium problems",
                      solved: analyticsData?.top100_summary?.medium_solved ?? 0,
                      total: TOP_100_DIFFICULTY_COUNTS.Medium,
                      text: "text-blue-800",
                      bar: "[&>div]:bg-blue-700",
                    },
                    {
                      label: "Hard problems",
                      solved: analyticsData?.top100_summary?.hard_solved ?? 0,
                      total: TOP_100_DIFFICULTY_COUNTS.Hard,
                      text: "text-redpen-800",
                      bar: "[&>div]:bg-redpen-700",
                    },
                  ].map(tier => (
                    <div key={tier.label} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span className={tier.text}>{tier.label}</span>
                        <span className="text-ink-600 font-mono tabular">{tier.solved} solved</span>
                      </div>
                      <Progress
                        value={Math.min(100, (tier.solved / tier.total) * 100)}
                        className={`h-2 bg-ink-100 rounded-full ${tier.bar}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section aria-labelledby="mastery-heading" className="space-y-3 rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs">
              <h2 id="mastery-heading" className="font-heading text-base font-semibold text-ink-950">
                Strongest topics
              </h2>
              {strongTopics.length ? (
                <ul className="flex flex-wrap gap-2 pt-1">
                  {strongTopics.map(topic => (
                    <li key={topic.topic_slug}>
                      <Link
                        to={`/topics/${encodeURIComponent(topic.topic_slug)}`}
                        className="inline-flex rounded-md border border-tick-200 bg-tick-50 px-3 py-1.5 text-sm font-medium capitalize text-tick-800 hover:bg-tick-100 transition-colors"
                      >
                        {topic.topic_slug.replace(/-/g, " ")} · {topic.accuracy_pct}%
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-600 leading-relaxed">
                  Topics appear here once you reach 80% accuracy across at least three quiz attempts.
                </p>
              )}
            </section>
          </div>
        )}

        <section
          id="learning-roadmap"
          tabIndex={-1}
          aria-labelledby="learning-roadmap-heading"
          className="scroll-mt-20 rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
        >
          <h2 id="learning-roadmap-heading" className="font-heading text-xl font-semibold text-ink-950">
            What to practice next
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {focusAreas.slice(0, 2).map(topic => (
              <Link
                key={topic.topic_slug}
                to={`/topics/${encodeURIComponent(topic.topic_slug)}`}
                className="flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 p-4 hover:border-blue-500 hover:bg-blue-50 transition-colors"
              >
                <div>
                  <p className="font-heading font-semibold capitalize text-ink-950">
                    Review {topic.topic_slug.replace(/-/g, " ")}
                  </p>
                  <p className="mt-1 text-sm text-ink-600 tabular">
                    {topic.accuracy_pct}% accuracy across {topic.questions_attempted} attempts
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              </Link>
            ))}
            {focusAreas.length < 2 && (
              <Link
                to="/top-100-codes"
                className="flex items-center justify-between gap-3 rounded-lg border border-ink-200 bg-paper-deep p-4 hover:border-blue-400 hover:bg-blue-50/50 transition-colors"
              >
                <div>
                  <p className="font-heading font-semibold text-ink-950">Coding practice</p>
                  <p className="mt-1 text-sm text-ink-600">Pick a problem at your difficulty level.</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              </Link>
            )}
          </div>
        </section>

        {analyticsData && !analyticsError && (
          <section className="bg-white rounded-xl border border-ink-200 shadow-2xs overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-ink-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg border border-ink-200 bg-paper-deep text-ink-700 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-heading text-base font-semibold text-ink-950 leading-snug">
                    Practice activity &amp; evidence log
                  </h2>
                  <p className="text-xs text-ink-600 mt-0.5">Recorded code submissions, quiz attempts, and topic study sessions</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center p-1 bg-paper-deep rounded-lg border border-ink-200 text-xs font-semibold text-ink-600">
                <button
                  type="button"
                  onClick={() => setActivityTab("coding")}
                  className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
                    activityTab === "coding"
                      ? "bg-white text-blue-800 shadow-2xs"
                      : "hover:text-ink-950"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Coding ({analyticsData?.recent_submissions?.length ?? 0})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivityTab("mcq")}
                  className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
                    activityTab === "mcq"
                      ? "bg-white text-blue-800 shadow-2xs"
                      : "hover:text-ink-950"
                  }`}
                >
                  <Target className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Quizzes ({analyticsData?.recent_mcq_attempts?.length ?? 0})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivityTab("topics")}
                  className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5 ${
                    activityTab === "topics"
                      ? "bg-white text-blue-800 shadow-2xs"
                      : "hover:text-ink-950"
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Topics ({analyticsData?.recent_topics_visited?.length ?? 0})</span>
                </button>
              </div>
            </div>

            <div className="p-5 sm:p-6">
              {activityTab === "coding" && (
                <div>
                  {analyticsData?.recent_submissions?.length ? (
                    <div className="divide-y divide-ink-200">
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
                          <article key={sub.id ?? idx} className="py-3.5 first:pt-0 last:pb-0">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                                  completed ? "bg-tick-50 text-tick-700 border border-tick-200" : "bg-redpen-50 text-redpen-700 border border-redpen-200"
                                }`}>
                                  {completed ? <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> : <XCircle className="w-4 h-4" aria-hidden="true" />}
                                </div>
                                <div>
                                  <div className="text-sm font-semibold text-ink-950">
                                    {sub.problem_title || `Problem #${sub.problem_id}`}
                                  </div>
                                  <div className="text-xs text-ink-600 flex flex-wrap items-center gap-2 mt-0.5 tabular">
                                    <span>{practiceProblem || sub.completion_type === "practice_examples" ? "Examples" : "Tests"} passed {sub.passed ?? 0} / {sub.total ?? 0}</span>
                                    {!!sub.runtime_ms && <span>· {sub.runtime_ms}ms runtime</span>}
                                    {(sub.executed_at || sub.ts) && (
                                      <span>· {new Date((sub.executed_at || sub.ts)!).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <span className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${
                                  completed ? "bg-tick-50 text-tick-800 border-tick-200" : "bg-redpen-50 text-redpen-800 border-redpen-200"
                                }`}>
                                  {label}
                                </span>
                                <Link to={problemUrl} className="ink-link text-xs font-semibold inline-flex items-center gap-0.5">
                                  <span>Open question</span>
                                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                </Link>
                              </div>
                            </div>
                            {sub.code && (
                              <details className="mt-2.5 ml-11">
                                <summary className="cursor-pointer text-xs font-semibold text-blue-700 hover:text-blue-800">
                                  {completed ? "View saved solution" : "View submitted code"}{sub.language && ` (${sub.language})`}
                                </summary>
                                <pre className="code-editor mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg p-3.5 text-xs">{sub.code}</pre>
                              </details>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-ink-600 space-y-2">
                      <Code2 className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                      <p className="text-sm font-semibold text-ink-900">No coding submissions recorded yet.</p>
                      <p className="text-xs text-ink-600">Run code in Coding practice or topic sandboxes to build your submission record.</p>
                      <Link to="/top-100-codes" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                        <span>Start coding</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {activityTab === "mcq" && (
                <div>
                  {analyticsData?.recent_mcq_attempts?.length ? (
                    <div className="space-y-3">
                      {analyticsData.recent_mcq_attempts.map((mcq, idx) => {
                        const isExpanded = expandedMcqId === idx;
                        return (
                          <div key={idx} className="rounded-lg border border-ink-200 p-4 bg-white">
                            <div className="flex items-start justify-between gap-4">
                              <div className="space-y-1.5 flex-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 capitalize">
                                    {mcq.topic_slug?.replace(/-/g, " ") || "Quiz"}
                                  </span>
                                  <span className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                                    mcq.is_correct
                                      ? "bg-tick-50 text-tick-800 border-tick-200"
                                      : "bg-redpen-50 text-redpen-800 border-redpen-200"
                                  }`}>
                                    {mcq.is_correct ? "Correct Answer" : "Incorrect"}
                                  </span>
                                  {mcq.ts && (
                                    <span className="text-xs text-ink-500">
                                      {new Date(mcq.ts).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                                    </span>
                                  )}
                                </div>

                                <p className="text-sm font-semibold text-ink-950 leading-snug">
                                  {mcq.question_text || (mcq.question_id ? `Question ${mcq.question_id}` : "Quiz question")}
                                </p>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs">
                                  <div className={`p-2.5 rounded-md border flex items-center gap-2 ${
                                    mcq.is_correct
                                      ? "bg-tick-50 border-tick-200 text-tick-800"
                                      : "bg-redpen-50 border-redpen-200 text-redpen-800"
                                  }`}>
                                    <span className="font-semibold">Your Choice:</span>
                                    <span className="truncate">{mcq.selected_answer || "None"}</span>
                                  </div>

                                  {!mcq.is_correct && mcq.correct_answer && (
                                    <div className="p-2.5 rounded-md border bg-tick-50 border-tick-200 text-tick-800 flex items-center gap-2">
                                      <span className="font-semibold">Correct Solution:</span>
                                      <span className="truncate">{mcq.correct_answer}</span>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {mcq.explanation && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedMcqId(isExpanded ? null : idx)}
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? "Hide explanation" : "View explanation"}
                                  className="text-ink-500 hover:text-blue-700 p-1.5 rounded-md hover:bg-blue-50 transition-colors shrink-0"
                                  title={isExpanded ? "Hide Analysis" : "View Explanation"}
                                >
                                  {isExpanded ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
                                </button>
                              )}
                            </div>

                            {isExpanded && mcq.explanation && (
                              <div className="mt-3 pt-3 border-t border-ink-200 text-xs text-ink-700 bg-paper-deep p-3 rounded-md leading-relaxed">
                                <strong className="text-ink-950 font-semibold block mb-1">Concept explanation:</strong>
                                {mcq.explanation}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-ink-600 space-y-2">
                      <Target className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                      <p className="text-sm font-semibold text-ink-900">No quiz attempts recorded yet.</p>
                      <p className="text-xs text-ink-600">Take topic quizzes to view your selected answers and explanations here.</p>
                      <Link to="/topics" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                        <span>Explore quizzes</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {activityTab === "topics" && (
                <div>
                  {analyticsData?.recent_topics_visited?.length ? (
                    <div className="divide-y divide-ink-200">
                      {analyticsData.recent_topics_visited.map((top, idx) => (
                        <div key={idx} className="py-3.5 flex items-center justify-between gap-4 first:pt-0 last:pb-0">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-md border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                              <BookOpen className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div>
                              <div className="text-sm font-semibold text-ink-950 capitalize">
                                {top.topic_name || top.topic_slug.replace(/-/g, " ")}
                              </div>
                              <div className="text-xs text-ink-600 flex flex-wrap items-center gap-2 mt-0.5 tabular">
                                <span>Tab: <strong className="text-ink-800 capitalize">{top.tab || "Overview"}</strong></span>
                                {top.duration_seconds ? (
                                  <span>· {Math.floor(top.duration_seconds / 60)}m {top.duration_seconds % 60}s study time</span>
                                ) : null}
                                {top.started_at && (
                                  <span>· {new Date(top.started_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <Link
                            to={`/topics/${encodeURIComponent(top.topic_slug)}`}
                            className="ink-link text-xs font-semibold flex items-center gap-0.5 shrink-0"
                          >
                            <span>Resume</span>
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-ink-600 space-y-2">
                      <BookOpen className="w-8 h-8 mx-auto text-ink-400" aria-hidden="true" />
                      <p className="text-sm font-semibold text-ink-900">No topic sessions recorded yet.</p>
                      <p className="text-xs text-ink-600">Topics you study appear here with session durations.</p>
                      <Link to="/topics" className="ink-link inline-flex items-center gap-1 text-xs font-semibold mt-2">
                        <span>Browse curriculum</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        <section className="rounded-xl bg-white border border-ink-200 border-t-4 border-t-blue-700 p-5 sm:p-6 shadow-2xs">
          {placement ? (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200 text-xs font-semibold">
                    <ClipboardCheck className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                    <span>HITAM CDC Placement Assessment</span>
                  </span>
                  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-semibold ${
                    placement.proctoring_clearance === "PASSED"
                      ? "bg-tick-50 text-tick-800 border-tick-200"
                      : "bg-redpen-50 text-redpen-800 border-redpen-200"
                  }`}>
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {placement.proctoring_clearance === "PASSED"
                        ? "Proctoring passed"
                        : placement.proctoring_clearance === "DISQUALIFIED"
                          ? "Disqualified"
                          : "Proctoring flagged"}
                    </span>
                  </span>
                  {placement.submitted_at && (
                    <span className="text-xs font-medium text-ink-600">
                      Submitted on {new Date(placement.submitted_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                    </span>
                  )}
                </div>

                <div>
                  <div className="flex flex-wrap items-baseline gap-3">
                    <span className="font-display text-3xl sm:text-4xl font-semibold text-ink-950 tabular">
                      {placement.total_marks}
                      <span className="font-sans text-ink-500 text-lg font-medium"> / {placement.max_marks}</span>
                    </span>
                    <span className="text-sm font-semibold text-blue-800 bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200 tabular">
                      {placement.percentage}% Diagnostic Score
                    </span>
                    <span className="text-xs font-medium text-ink-700 bg-paper-deep px-2.5 py-1 rounded-md border border-ink-200">
                      Score-based readiness: <strong className="text-blue-800 font-semibold">{placement.placement_tier}</strong>
                    </span>
                  </div>
                  <p className="text-sm text-ink-600 mt-2">{placement.readiness_band}</p>
                </div>

                {Boolean(placement.target_recruiters?.length) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs font-semibold text-ink-600 mr-1">Preparation examples:</span>
                    {placement.target_recruiters.map((rec: string) => (
                      <span
                        key={rec}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border border-ink-200 bg-paper-deep text-ink-800 text-xs font-medium"
                      >
                        <Building2 className="w-3 h-3 text-ink-500" aria-hidden="true" />
                        <span>{rec}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap lg:flex-col gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadReport}
                  disabled={isGeneratingPdf}
                  className="btn-primary !min-h-[42px] !text-xs"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>{isGeneratingPdf ? "Generating Report..." : "Download Official CDC Report"}</span>
                </button>
                <Link to="/assessment" className="btn-ghost !min-h-[42px] !text-xs">
                  <ExternalLink className="w-4 h-4 text-ink-500" aria-hidden="true" />
                  <span>Review Assessment Breakdown</span>
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <p className="font-sans text-xs font-semibold text-blue-700">Diagnostic assessment</p>
                <h3 className="font-heading text-lg font-semibold text-ink-950">
                  {analyticsLoading
                    ? "Loading placement result…"
                    : diagnostic
                      ? "CDC Placement Assessment"
                      : analyticsError
                        ? "Placement result unavailable"
                        : "CDC Placement Assessment · Not attempted"}
                </h3>
                <p className="text-sm text-ink-600 max-w-xl">
                  {diagnostic
                    ? `${diagnostic.total_marks} / ${diagnostic.max_marks} (${diagnostic.percentage}%)`
                    : "Review your readiness across aptitude, verbal skills, computer fundamentals, and coding."}
                </p>
              </div>
              <Link to="/assessment" className="btn-primary shrink-0">
                <PlayCircle className="w-4 h-4" aria-hidden="true" />
                <span>{diagnostic ? "Open assessment" : "Go to placement assessment"}</span>
              </Link>
            </div>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
