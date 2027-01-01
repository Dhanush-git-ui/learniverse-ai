import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Award,
  BookOpen,
  Building2,
  ClipboardCheck,
  Download,
  ExternalLink,
  Flame,
  PlayCircle,
  Search,
  ShieldCheck,
} from "lucide-react";
import jsPDF from "jspdf";
import { HitamLoginModal } from "@/components/auth/HitamLoginModal";
import { ActivityLogSection } from "@/components/dashboard/ActivityLogSection";
import { CompanyPatternReadinessCard } from "@/components/dashboard/CompanyPatternReadinessCard";
import {
  TOTAL_DSA_TOPICS,
  computeReadinessSummary,
  formatIstDateTime,
  readLocalCurrentStreak,
  safeNumber,
  summarizeReadinessIndex,
} from "@/components/dashboard/dashboardHelpers";
import { LearningProgressSection } from "@/components/dashboard/LearningProgressSection";
import { PortfolioBadgeDialog } from "@/components/dashboard/PortfolioBadgeDialog";
import { ReadinessIndexCard } from "@/components/dashboard/ReadinessIndexCard";
import { RecommendedActionsSection } from "@/components/dashboard/RecommendedActionsSection";
import { StudentAssessments } from "@/components/dashboard/StudentAssessments";
import { StudentPriority } from "@/components/dashboard/StudentPriority";
import Footer from "@/components/layout/Footer";
import Navbar from "@/components/layout/Navbar";
import type { SessionSummary } from "@/types/interview";
import type { DashboardAnalytics, LegacyStudentDashboard, PortfolioSummary, StudentProfile } from "@/types/studentDashboard";
import { authorizedFetch, clearAuthSession, hasAuthSession } from "@/utils/apiAuth";
import { assessmentClockOffset, type PublishedAssessment } from "@/utils/scheduledAssessment";
import { displayStudentId } from "@/utils/studentIdentity";
import { useReadinessIndex } from "@/hooks/useReadinessIndex";
import { TodayPlan } from "@/components/plan/TodayPlan";

type StudentSession = StudentProfile & { roll_number: string };

function readStudentSession(): StudentSession | null {
  if (!hasAuthSession()) return null;
  try {
    const profile: StudentProfile =
      JSON.parse(
        localStorage.getItem("learniverse_student") || localStorage.getItem("learniverse_user") || "null",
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
        <main className="flex-1 mx-auto w-full max-w-[1240px] space-y-8 px-5 pt-28 pb-20 sm:px-8 sm:pt-32">
          <TodayPlan compact />
          <div className="rounded-xl border border-ink-200 bg-paper-deep p-6 sm:p-8 grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <h1 className="font-display text-3xl font-semibold text-ink-950">Student dashboard</h1>
              <p className="mt-2 font-sans text-sm text-ink-600 leading-relaxed">
                Your plan works without an account. Sign in with your college account to also see your placement test
                results, solved problems and mock interview scores.
              </p>
            </div>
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

  return <DashboardContent key={session.roll_number} student={session} />;
}

function DashboardContent({ student }: { student: StudentSession }) {
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [dashboardData, setDashboardData] = useState<LegacyStudentDashboard | null>(null);
  const [analyticsData, setAnalyticsData] = useState<DashboardAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [analyticsReload, setAnalyticsReload] = useState(0);
  const [interviewSessions, setInterviewSessions] = useState<SessionSummary[]>([]);
  const [interviewDailyLimit, setInterviewDailyLimit] = useState(5);
  const [interviewLoading, setInterviewLoading] = useState(true);
  const [portfolioData, setPortfolioData] = useState<PortfolioSummary | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [publishedTests, setPublishedTests] = useState<PublishedAssessment[]>([]);
  const [publishedState, setPublishedState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [publishedClockOffset, setPublishedClockOffset] = useState(0);
  const publishedRequest = useRef<AbortController | null>(null);
  const readinessIndex = useReadinessIndex(student.roll_number);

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
    setInterviewLoading(true);

    void Promise.allSettled([
      request<{ data?: DashboardAnalytics }>("/api/analytics/dashboard"),
      request<LegacyStudentDashboard>(
        `/api/student/dashboard/${encodeURIComponent(student.roll_number)}?include_analytics=false`,
      ),
      request<{ sessions?: SessionSummary[]; daily_limit?: number }>("/api/interview/sessions"),
      request<PortfolioSummary>(`/api/portfolio/${encodeURIComponent(student.roll_number)}`),
    ]).then(([summary, legacy, interviews, portfolio]) => {
      if (controller.signal.aborted) return;
      const legacyData = legacy.status === "fulfilled" ? legacy.value : null;
      const primary = summary.status === "fulfilled" ? summary.value.data : undefined;
      const hasPrimary = Boolean(primary && (primary.empty || Object.keys(primary).length > 0));
      const analytics = hasPrimary ? primary : legacyData?.analytics;

      setDashboardData(legacyData);
      setAnalyticsData(analytics ?? null);
      setAnalyticsError(!analytics || !Object.keys(analytics).length);
      setAnalyticsLoading(false);

      if (interviews.status === "fulfilled" && Array.isArray(interviews.value?.sessions)) {
        setInterviewSessions(interviews.value.sessions);
        if (typeof interviews.value.daily_limit === "number") {
          setInterviewDailyLimit(interviews.value.daily_limit);
        }
      } else {
        setInterviewSessions([]);
      }
      setInterviewLoading(false);

      if (portfolio.status === "fulfilled" && portfolio.value && typeof portfolio.value === "object") {
        setPortfolioData(portfolio.value);
      } else {
        setPortfolioData(null);
      }
    });

    return () => controller.abort();
  }, [student.roll_number, analyticsReload]);

  const placement = analyticsData?.placement;
  const hasLegacyScore = Boolean(
    dashboardData?.test_status && dashboardData.test_status !== "not_started" && dashboardData.max_marks > 0,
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
      const proctorStr = placement
        ? `${placement.proctoring_clearance} (${placement.violations_count} violations recorded)`
        : "Not available";

      doc.setFontSize(18);
      doc.text("HITAM - CDC Placement Assessment Report", 20, 22);

      doc.setFontSize(11);
      doc.text(`Candidate Name: ${name}`, 20, 36);
      doc.text(`Roll Number: ${roll}`, 20, 44);
      doc.text(`Department: ${branch}`, 20, 52);
      doc.text(
        `Academic Year: ${student.currentStudyYear || "Not available"}${student.batch ? ` (Batch ${student.batch})` : ""}`,
        20,
        60,
      );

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

  const firstName = profileName !== "Student" ? profileName.split(" ")[0] : "";
  const facts = [
    studentIdLabel,
    profileBranch,
    student.batch ? `Batch ${student.batch}` : "",
    student.currentStudyYear || "",
  ].filter(Boolean);

  const streakDays = safeNumber(analyticsData?.streak_days, 0);
  const currentStreak = readLocalCurrentStreak();
  const topicsViewed = safeNumber(analyticsData?.topics_viewed, 0);
  const readiness = readinessIndex.data
    ? summarizeReadinessIndex(readinessIndex.data)
    : computeReadinessSummary(placement, diagnostic, analyticsData, interviewSessions);

  const readinessPillClass =
    readiness.tone === "emerald"
      ? "border-tick-200 bg-tick-50 text-tick-800"
      : readiness.tone === "amber"
        ? "border-mark-200 bg-mark-50 text-mark-800"
        : readiness.tone === "blue"
          ? "border-blue-200 bg-blue-50 text-blue-800"
          : "border-ink-200 bg-white text-ink-700";

  const placementTimestamp = formatIstDateTime(placement?.submitted_at);
  const hasPlacementBreakdown =
    placement &&
    (placement.total_questions != null ||
      placement.attempted != null ||
      placement.correct_count != null ||
      placement.wrong_count != null);

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50/60 via-white to-white text-ink-900">
      <Navbar />
      <main id="dashboard-top" className="mx-auto w-full max-w-[1240px] space-y-8 px-5 pb-24 pt-28 sm:px-8 sm:pt-32">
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
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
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

          <div
            aria-label="Readiness summary"
            className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-blue-200/70 pt-4 text-xs"
          >
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold tabular ${readinessPillClass}`}
              title={readiness.detail}
            >
              <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Readiness: {readiness.scoreLabel} · {readiness.statusLabel}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-md border border-mark-200 bg-mark-50 px-2.5 py-1 font-semibold text-mark-800 tabular">
              <Flame className="w-3.5 h-3.5 shrink-0 text-mark-700" aria-hidden="true" />
              <span>
                {currentStreak != null ? `${currentStreak}d streak · ` : ""}
                {streakDays} active {streakDays === 1 ? "day" : "days"} (30d)
              </span>
            </span>

            <Link
              to="/topics"
              className="inline-flex items-center gap-1.5 rounded-md border border-ink-200 bg-white px-2.5 py-1 font-semibold text-ink-800 hover:border-blue-400 hover:text-blue-800 transition-colors tabular"
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
              <span>
                {topicsViewed} / {TOTAL_DSA_TOPICS} topics explored
              </span>
            </Link>

            <PortfolioBadgeDialog
              profileName={profileName}
              studentId={studentIdLabel}
              recordKey={student.roll_number}
              branch={profileBranch}
              placement={placement}
              diagnostic={diagnostic}
              analyticsData={analyticsData}
              portfolio={portfolioData}
            />

            {diagnostic ? (
              <a
                href="#cdc-placement-outcome"
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:bg-blue-50 transition-colors tabular"
              >
                <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>CDC Diagnostic: {diagnostic.percentage}%</span>
              </a>
            ) : (
              <Link
                to="/assessment"
                className="inline-flex items-center gap-1.5 rounded-md border border-ink-200 bg-white px-2.5 py-1 font-semibold text-ink-700 hover:border-blue-400 hover:text-blue-800 transition-colors"
              >
                <ClipboardCheck className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
                <span>Take CDC diagnostic</span>
              </Link>
            )}
          </div>
        </header>

        <TodayPlan compact />

        <StudentPriority
          tests={publishedTests}
          clockOffset={publishedClockOffset}
          lastTopic={analyticsData?.recent_topics_visited?.[0]}
          loading={analyticsLoading || publishedState === "loading"}
        />

        <ReadinessIndexCard {...readinessIndex} />

        <StudentAssessments
          tests={publishedTests}
          state={publishedState}
          clockOffset={publishedClockOffset}
          onRefresh={loadPublishedTests}
        />

        <LearningProgressSection
          analyticsData={analyticsData}
          analyticsLoading={analyticsLoading}
          analyticsError={analyticsError}
          onRetryAnalytics={() => setAnalyticsReload(v => v + 1)}
          interviewSessions={interviewSessions}
          interviewDailyLimit={interviewDailyLimit}
          interviewLoading={interviewLoading}
        />

        <RecommendedActionsSection
          analyticsData={analyticsData}
          placement={placement}
          diagnostic={diagnostic}
          interviewSessions={interviewSessions}
        />

        {analyticsData && !analyticsError && (
          <ActivityLogSection analyticsData={analyticsData} interviewSessions={interviewSessions} />
        )}

        <CompanyPatternReadinessCard
          placement={placement}
          analyticsData={analyticsData}
          publishedTests={publishedTests}
        />

        <section
          id="cdc-placement-outcome"
          aria-labelledby="cdc-outcome-heading"
          className="scroll-mt-20 rounded-xl bg-white border border-ink-200 border-t-4 border-t-blue-700 p-5 sm:p-6 shadow-2xs"
        >
          {placement ? (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3 min-w-0">
                <h2 id="cdc-outcome-heading" className="sr-only">
                  HITAM CDC Placement Assessment
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200 text-xs font-semibold">
                    <ClipboardCheck className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                    <span>HITAM CDC Placement Assessment</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-semibold ${
                      placement.proctoring_clearance === "PASSED"
                        ? "bg-tick-50 text-tick-800 border-tick-200"
                        : "bg-redpen-50 text-redpen-800 border-redpen-200"
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {placement.proctoring_clearance === "PASSED"
                        ? "Proctoring passed"
                        : placement.proctoring_clearance === "DISQUALIFIED"
                          ? "Disqualified"
                          : "Proctoring flagged"}
                    </span>
                  </span>
                  <span className="text-xs font-medium text-ink-600 tabular">
                    {safeNumber(placement.violations_count, 0) === 0
                      ? "0 proctoring flags"
                      : `${placement.violations_count} violation${placement.violations_count === 1 ? "" : "s"} recorded`}
                  </span>
                  {placementTimestamp && (
                    <span className="text-xs font-medium text-ink-600 tabular">
                      · Submitted {placementTimestamp}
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
                      Score-based readiness:{" "}
                      <strong className="text-blue-800 font-semibold">{placement.placement_tier}</strong>
                    </span>
                  </div>
                  <p className="text-sm text-ink-600 mt-2">
                    {placement.readiness_band}
                    {placement.role ? ` · Track: ${placement.role}` : ""}
                  </p>
                </div>

                {hasPlacementBreakdown && (
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular">
                    {placement.total_questions != null && (
                      <span className="rounded border border-ink-200 bg-paper-deep px-2.5 py-1 font-medium text-ink-700">
                        {placement.total_questions} questions
                      </span>
                    )}
                    {placement.attempted != null && (
                      <span className="rounded border border-ink-200 bg-paper-deep px-2.5 py-1 font-medium text-ink-700">
                        {placement.attempted} attempted
                      </span>
                    )}
                    {placement.correct_count != null && (
                      <span className="rounded border border-tick-200 bg-tick-50 px-2.5 py-1 font-semibold text-tick-800">
                        {placement.correct_count} correct
                      </span>
                    )}
                    {placement.wrong_count != null && (
                      <span className="rounded border border-redpen-200 bg-redpen-50 px-2.5 py-1 font-semibold text-redpen-800">
                        {placement.wrong_count} wrong
                      </span>
                    )}
                    {placement.unanswered_count != null && placement.unanswered_count > 0 && (
                      <span className="rounded border border-ink-200 bg-paper-deep px-2.5 py-1 font-medium text-ink-600">
                        {placement.unanswered_count} unanswered
                      </span>
                    )}
                  </div>
                )}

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
                <h3 id="cdc-outcome-heading" className="font-heading text-lg font-semibold text-ink-950">
                  {analyticsLoading
                    ? "Loading placement result…"
                    : diagnostic
                      ? "CDC Placement Assessment"
                      : analyticsError
                        ? "Placement result unavailable"
                        : "CDC Placement Assessment · Not attempted"}
                </h3>
                <p className="text-sm text-ink-600 max-w-xl tabular">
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
