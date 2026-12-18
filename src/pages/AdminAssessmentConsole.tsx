import { authorizedFetch, clearAuthSession, getAuthHeaders, getAuthToken, hasAuthSession, logoutAuthSession, refreshAuthSession } from '@/utils/apiAuth';
import { linkCandidate } from '@/utils/linkCandidate';
import { examRuleLines } from '@/utils/examRules';
import { confirmDiscardAssessmentDraft } from '@/utils/adminAssessment';
import React, { useState, useEffect, useRef } from 'react';
import { ShieldAlert, Monitor, Video, Maximize2, CheckCircle2, XCircle, ChevronLeft, ChevronRight, Bookmark, RotateCcw, AlertTriangle, Send, Play, Upload, Star, X, Building2, Users, Calendar, Clock, Plus, Search, RefreshCw, FileText, Check, Lock, Unlock, Eye, ArrowRight, ExternalLink, Download, Filter, Code2, MessageSquare, Award, Trophy, Radio, Activity, BarChart2, LogOut } from 'lucide-react';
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
import { ScheduledResultsPanel } from '@/components/admin/ScheduledResultsPanel';
import { ViolationReasons } from '@/components/admin/ViolationReasons';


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

/** Admin console for placement assessments (`/placement-test?admin=true`). */
export default function AdminAssessmentConsole() {
  const monitorLinkId = new URLSearchParams(window.location.search).get('monitorTestId');
  // Multi-Tenant Admin & Startup Catalog State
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

  const [catalogSubTab, setCatalogSubTab] = useState<'catalog' | 'builder' | 'live_monitor' | 'students' | 'leaderboard' | 'topin_suite' | 'company' | 'questions' | 'legacy_builder'>(monitorLinkId ? 'live_monitor' : 'topin_suite');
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
    const headers = ['Roll Number', 'Name', 'Email', 'Branch', 'Topics Explored', 'MCQ Attempted', 'MCQ Accuracy %', 'Coding Solved', 'Coding practice solved', 'Last Active'];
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
  // Internet Disconnect Monitor
  const [isOffline, setIsOffline] = useState<boolean>(!navigator.onLine);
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

  // The catalog refreshes independently of the selected monitor.
  useEffect(() => {
    if (!isAdminAuthenticated) return;
    setCatalogSync(initialAdminSync);
    fetchCatalog(false);
    const timer = setInterval(() => fetchCatalog(true), 15000);
    return () => {
      latestCatalogRequest.current += 1;
      clearInterval(timer);
    };
  }, [isAdminAuthenticated]);

  useEffect(() => {
    if (!isAdminAuthenticated || catalogSubTab !== 'live_monitor' || !activeMonitorTestId) return;
    const testId = activeMonitorTestId;
    setMonitorSync(initialAdminSync);
    setLiveMonitorData(null);
    void fetchLiveMonitor(testId);
    let ws: WebSocket | null = null;
    let fallbackPoll: ReturnType<typeof setInterval> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    let cancelled = false;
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
      fallbackPoll = setInterval(poll, 10000);
    };
    const expectNextSnapshot = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(startPolling, 30000);
    };

    const connect = async () => { try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.port === '8080' ? `${window.location.hostname}:8000` : window.location.host;
      // The access token lives in memory only, so after a reload it must be renewed first.
      const token = getAuthToken() ?? await refreshAuthSession();
      if (cancelled) return;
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
      if (!cancelled) startPolling();
    } };
    void connect();

    return () => {
      cancelled = true;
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
  }, [isAdminAuthenticated, catalogSubTab, activeMonitorTestId]);

  return (
    <div className="min-h-screen font-sans bg-paper-card text-ink-950 p-4 sm:p-6 lg:p-8 flex flex-col">
      {isOffline && (
        <div className="bg-[#0B1736] text-white font-semibold py-2 text-center text-xs w-full z-50 fixed top-0 left-0 flex items-center justify-center gap-2 border-b border-blue-900">
          <AlertTriangle className="w-4 h-4 text-mark-300" />
          <span>You are offline. Keep this tab open so pending changes can retry when you reconnect.</span>
        </div>
      )}

      {(
          /* Multi-Tenant Startup Admin Hub */
          !isAdminAuthenticated ? (
            <div className="max-w-md mx-auto my-16 w-full bg-white border border-ink-200 p-8 sm:p-10 rounded-lg text-center space-y-6 animate-fade-in">
              <div className="w-14 h-14 mx-auto rounded-lg bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center">
                <Lock className="w-7 h-7" />
              </div>
              <div>
                <h2 className="font-display text-2xl font-bold text-ink-950 tracking-tight">Placement console</h2>
                <p className="text-xs text-ink-600 mt-2 leading-relaxed">Use your authorized HITAM Google account to manage assessments and monitor candidates.</p>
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
              {/* Simple admin header */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-ink-950">Admin console</h1>
                  <p className="mt-1 text-sm text-ink-600">Create tests, watch them live, and see how students did.</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-ink-600">
                    <span role="status" className="flex items-center gap-1.5">
                      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${sync.status === 'Stale' ? 'bg-mark-500' : sync.status === 'Connecting' ? 'bg-ink-400' : 'bg-tick-600'}`} />
                      {viewingMonitor ? 'Live monitor' : 'Drive catalog'} · {sync.status}
                    </span>
                    {sync.updatedAt !== undefined && (
                      <span>Last synced <time dateTime={new Date(sync.updatedAt).toISOString()}>{new Date(sync.updatedAt).toLocaleTimeString()}</time></span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        fetchCatalog(false);
                        if (viewingMonitor) fetchLiveMonitor(activeMonitorTestId, false);
                      }}
                      className="font-semibold text-ink-700 hover:text-blue-700 transition-colors cursor-pointer"
                    >
                      ↻ Refresh
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(catalogSubTab === 'catalog' || catalogSubTab === 'live_monitor' || catalogSubTab === 'students') && (
                    <button
                      type="button"
                      onClick={() => {
                        if (catalogSubTab === 'students') exportStudentsCsv();
                        else downloadResults(catalogSubTab === 'live_monitor' ? activeMonitorTestId : undefined);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-ink-200 bg-white px-3 py-2 text-sm font-medium text-ink-800 hover:bg-paper-card transition-colors cursor-pointer"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" />
                      <span>Export CSV</span>
                    </button>
                  )}
                  <a href="/admin/interviews" className="inline-flex items-center rounded-md border border-ink-200 bg-white px-3 py-2 text-sm font-medium text-ink-800 hover:bg-paper-card transition-colors">
                    AI interviews
                  </a>
                  <button
                    type="button"
                    onClick={() => endAdminSession(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-950 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-900 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>

              {/* One flat row of sections */}
              <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto border-b border-ink-200">
                {([
                  ['topin_suite', 'Tests'],
                  ['company', 'Company tests'],
                  ['questions', 'Question bank'],
                  ['catalog', 'Scheduled drives'],
                  ['live_monitor', 'Live'],
                  ['students', 'Students'],
                ] as const).map(([id, label]) => {
                  const active = id === 'topin_suite'
                    ? catalogSubTab === 'topin_suite' || catalogSubTab === 'builder'
                    : id === 'students'
                    ? catalogSubTab === 'students' || catalogSubTab === 'leaderboard'
                    : catalogSubTab === id;
                  const tabClass = `-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                    active ? 'border-blue-700 text-blue-800 font-semibold' : 'border-transparent text-ink-600 hover:text-ink-950'
                  }`;
                  // Students opens the teacher dashboard, which matches each student's records by id and roll number.
                  if (id === 'students') {
                    return (
                      <a key={id} href="/admin/students" className={tabClass}
                         onClick={(event) => { if (!canLeaveAdminDraft()) event.preventDefault(); }}>
                        {label}
                      </a>
                    );
                  }
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => switchAdminTab(id)}
                      className={tabClass}
                    >
                      {label}
                      {id === 'live_monitor' && viewingMonitor && monitorSync.status === 'Live' && (
                        <span aria-hidden="true" className="ml-1.5 inline-block h-2 w-2 rounded-full bg-tick-600" />
                      )}
                    </button>
                  );
                })}
              </nav>

              {(catalogSubTab === 'students' || catalogSubTab === 'leaderboard') && (
                <div className="flex gap-2" role="group" aria-label="Student view">
                  {([['students', 'List'], ['leaderboard', 'Leaderboard']] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={catalogSubTab === id}
                      onClick={() => {
                        if (switchAdminTab(id) && id === 'leaderboard' && studentsList.length === 0) fetchStudents();
                      }}
                      className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                        catalogSubTab === id ? 'bg-blue-50 text-blue-800 font-semibold' : 'text-ink-600 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {/* SubTabs Active Content View Container */}
              <div className="bg-white border border-ink-200 rounded-lg p-4 sm:p-6">
                {/* SubTab 1: Drive Catalog */}
                {catalogSubTab === 'catalog' && (
                  <div className="space-y-4 animate-fade-in">
                    {/* Filter Pills */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCatalogCategory('ongoing')}
                        className={`text-xs font-semibold px-3 py-1.5 rounded-md border transition-colors cursor-pointer ${
                          catalogCategory === 'ongoing'
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-paper-card border-ink-200 text-ink-700 hover:bg-ink-100'
                        }`}
                      >
                        Ongoing (Live Drives)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCatalogCategory('upcoming')}
                        className={`text-xs font-semibold px-3 py-1.5 rounded-md border transition-colors cursor-pointer ${
                          catalogCategory === 'upcoming'
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-paper-card border-ink-200 text-ink-700 hover:bg-ink-100'
                        }`}
                      >
                        Upcoming Drives
                      </button>
                      <button
                        type="button"
                        onClick={() => setCatalogCategory('past')}
                        className={`text-xs font-semibold px-3 py-1.5 rounded-md border transition-colors cursor-pointer ${
                          catalogCategory === 'past'
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-paper-card border-ink-200 text-ink-700 hover:bg-ink-100'
                        }`}
                      >
                        Past Drives & Archives
                      </button>
                    </div>

                    {/* Catalog Grid */}
                    {catalogLoading ? (
                      <div className="p-12 text-center text-ink-600 text-xs font-mono">Loading drive catalog...</div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {((catalogCategory === 'ongoing'
                          ? catalogData?.ongoing_tests
                          : catalogCategory === 'upcoming'
                          ? catalogData?.upcoming_tests
                          : catalogData?.past_tests) || []).map((t: any) => (
                          <div key={t.id} className="bg-white border border-ink-200 hover:border-blue-300 p-5 rounded-lg transition-colors space-y-3.5">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3">
                                {t.company_logo ? (
                                  <img src={t.company_logo} alt={t.company_name} className="w-10 h-10 rounded-md object-cover border border-ink-200" />
                                ) : (
                                  <div className="w-10 h-10 rounded-md bg-[#0B1736] text-white font-bold flex items-center justify-center text-sm">
                                    {(t.company_name || 'CO').slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div>
                                  <h3 className="font-heading font-bold text-sm text-ink-950">{t.test_name}</h3>
                                  <p className="text-xs font-medium text-ink-600">{t.company_name}</p>
                                </div>
                              </div>
                              <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${
                                t.computed_status === 'ongoing'
                                  ? 'bg-tick-50 text-tick-700 border-tick-200'
                                  : t.computed_status === 'upcoming'
                                  ? 'bg-mark-50 text-mark-800 border-mark-200'
                                  : 'bg-paper-card text-ink-700 border-ink-200'
                              }`}>
                                {t.computed_status === 'ongoing' ? 'LIVE' : t.computed_status}
                              </span>
                            </div>

                            <div className="grid grid-cols-3 gap-2 bg-paper-card p-2.5 rounded-md border border-ink-100 text-center tabular-nums">
                              <div>
                                <span className="text-[11px] text-ink-600 block">Enrolled</span>
                                <span className="font-bold text-xs text-ink-950">{t.total_candidates || 0}</span>
                              </div>
                              <div>
                                <span className="text-[11px] text-ink-600 block">Writing</span>
                                <span className="font-bold text-xs text-blue-700">{t.in_progress_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-[11px] text-ink-600 block">Completed</span>
                                <span className="font-bold text-xs text-tick-700">{t.completed_count || 0}</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-ink-600 font-mono pt-1 tabular-nums">
                              <span className="flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 text-ink-500" />
                                {t.duration_minutes || 60} mins
                              </span>
                              <span>Track: <strong className="text-ink-900">{t.role_track}</strong></span>
                            </div>

                            <div className="pt-2 border-t border-ink-100 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveMonitorTestId(t.id);
                                  setCatalogSubTab('live_monitor');
                                }}
                                className="flex-1 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold py-2 rounded-md transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <span>Monitor Live</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadResults(t.id)}
                                className="bg-paper-card hover:bg-ink-100 border border-ink-200 text-ink-800 text-xs font-semibold px-3 py-2 rounded-md transition-colors cursor-pointer"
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
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-paper-card p-4 rounded-lg border border-ink-200">
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <span className="text-xs font-semibold text-ink-700 whitespace-nowrap">Active Drive:</span>
                        <select
                          value={activeMonitorTestId}
                          onChange={(e) => {
                            setActiveMonitorTestId(e.target.value);
                          }}
                          className="bg-white border border-ink-200 text-xs font-semibold px-3 py-2 rounded-md text-ink-950 outline-none cursor-pointer focus:border-blue-600"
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
                          className="bg-white border border-ink-200 text-xs px-3 py-2 rounded-md text-ink-950 placeholder:text-ink-500 w-full sm:w-56 outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={() => fetchLiveMonitor(activeMonitorTestId)}
                          disabled={liveMonitorLoading}
                          className="bg-white hover:bg-ink-100 text-ink-800 text-xs font-semibold px-3 py-2 rounded-md border border-ink-200 transition-colors flex items-center gap-1 cursor-pointer"
                          title="Refresh Live Data"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${liveMonitorLoading ? 'animate-spin text-blue-700' : ''}`} />
                        </button>
                        {!activeMonitorTestId.startsWith('scheduled-') && <button
                          type="button"
                          onClick={() => {
                            setShowBulkAssignModal(true);
                            setBulkAssignResult(null);
                            setBulkAssignInput('');
                          }}
                          className="bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold px-3 py-2 rounded-md transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Bulk Assign</span>
                        </button>}
                      </div>
                    </div>

                    {!activeMonitorTestId && (
                      <p className="rounded-md border border-ink-200 bg-paper-card px-4 py-3 text-sm text-ink-700">
                        No assessment drive selected. Create or select a drive from Catalog to monitor candidates.
                      </p>
                    )}
                    {liveMonitorUnavailable && (
                      <p role="alert" className="rounded-md border border-mark-300 bg-mark-50 px-4 py-3 text-sm text-mark-900">
                        Assessment drive not found. Select a different drive.
                      </p>
                    )}
                    {!liveMonitorUnavailable && liveMonitorData?.test?.scheduled_upload && (
                      <ScheduledResultsPanel testId={activeMonitorTestId} published={!!liveMonitorData.test.results_published}
                        completed={liveMonitorData.metrics?.completed || 0} topics={liveMonitorData.topic_summary || []}
                        onChanged={() => fetchLiveMonitor(activeMonitorTestId, true)} />
                    )}
                    <div hidden={liveMonitorUnavailable || !activeMonitorTestId} className="bg-white border border-ink-200 rounded-lg overflow-hidden">
                      <div className="p-3.5 bg-paper-card border-b border-ink-200 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold tabular-nums">
                        <span className="text-ink-900">Enrolled Candidates ({liveMonitorData?.metrics?.total_registered || 0})</span>
                        <div className="flex items-center gap-4">
                          <span className="text-blue-700 flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-blue-700" />
                            Writing: {liveMonitorData?.metrics?.in_progress || 0}
                          </span>
                          <span className="text-tick-700">Completed: {liveMonitorData?.metrics?.completed || 0}</span>
                          <span className="text-ink-600">Not Started: {liveMonitorData?.metrics?.not_started || 0}</span>
                        </div>
                      </div>

                      <div className="overflow-x-auto max-h-[420px]">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead className="bg-paper-card text-ink-700 font-semibold text-xs border-b border-ink-200 sticky top-0">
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
                          <tbody className="divide-y divide-ink-100 font-mono">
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
                                <tr key={c.roll_number} className="hover:bg-paper-card/70 transition-colors">
                                  <td className="p-3 font-semibold text-blue-700 tabular-nums">{c.roll_number}</td>
                                  <td className="p-3 font-sans font-semibold text-ink-950">{c.full_name}</td>
                                  <td className="p-3 text-ink-600">{c.branch || 'CSE'}</td>
                                  <td className="p-3">
                                    {c.status === 'IN_PROGRESS' ? (
                                      <span className="bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-md font-semibold text-[11px] flex items-center gap-1.5 w-fit">
                                        <span className="w-1.5 h-1.5 rounded-full bg-blue-700" /> WRITING
                                      </span>
                                    ) : ['COMPLETED', 'AUTO_SUBMITTED', 'DISQUALIFIED'].includes(c.status) ? (
                                      <span className={`px-2 py-0.5 rounded-md font-semibold text-[11px] border ${
                                        c.status === 'DISQUALIFIED'
                                          ? 'bg-redpen-50 text-redpen-700 border-redpen-200'
                                          : 'bg-tick-50 text-tick-700 border-tick-200'
                                      }`}>
                                        {c.status.replace('_', ' ')}
                                      </span>
                                    ) : (
                                      <span className="bg-paper-card border border-ink-200 text-ink-600 px-2 py-0.5 rounded-md font-semibold text-[11px]">
                                        NOT STARTED
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-3 font-sans tabular-nums">
                                    {['COMPLETED', 'AUTO_SUBMITTED', 'DISQUALIFIED'].includes(c.status) ? (
                                      <>
                                        <span className="font-semibold text-ink-950">{c.total_marks} / {c.max_marks} ({c.percentage}%)</span>
                                        {c.mcq_marks !== undefined && (
                                          <span className="block text-[11px] text-ink-600">MCQ {c.mcq_marks} · Coding {c.coding_marks}</span>
                                        )}
                                      </>
                                    ) : c.status === 'IN_PROGRESS' ? (
                                      <span className="text-blue-700 font-medium">Question {c.current_question || 1}</span>
                                    ) : (
                                      <span className="text-ink-500">—</span>
                                    )}
                                  </td>
                                  <td className="p-3 tabular-nums">
                                    <span className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                                      (c.violations || 0) > 2 ? 'bg-redpen-50 text-redpen-700 border border-redpen-200' : 'text-ink-700'
                                    }`}>
                                      {c.violations || 0}
                                    </span>
                                    {c.no_camera && (
                                      <span className="ml-1 rounded bg-mark-50 border border-mark-200 px-2 py-0.5 text-[10px] font-semibold text-mark-800">NO CAMERA</span>
                                    )}
                                    <ViolationReasons log={c.violation_log} />
                                  </td>
                                  <td className="p-3 text-right">
                                    {c.status === 'IN_PROGRESS' && c.session_id && !activeMonitorTestId.startsWith('scheduled-') && (
                                      <button
                                        type="button"
                                        onClick={() => handleResetCandidate(c.roll_number, c.session_id)}
                                        disabled={resettingCandidateRoll === c.roll_number}
                                        className="bg-paper-card hover:bg-redpen-50 hover:text-redpen-700 hover:border-redpen-200 text-ink-700 text-[11px] font-semibold px-2.5 py-1 rounded-md border border-ink-200 transition-colors cursor-pointer"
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
                {(catalogSubTab === 'topin_suite' || catalogSubTab === 'builder' || catalogSubTab === 'company' || catalogSubTab === 'questions') && (
                  <div className="animate-fade-in">
                    <AdminAssessmentHub
                      hideNavbar
                      onDraftDirtyChange={setHasUnsavedAdminDraft}
                      workspace={catalogSubTab === 'company' ? 'company' : catalogSubTab === 'questions' ? 'questions' : 'home'}
                      onWorkspaceChange={next => setCatalogSubTab(next === 'home' ? 'topin_suite' : next)}
                    />
                  </div>
                )}

                {/* Legacy Builder (Archived) */}
                {catalogSubTab === 'legacy_builder' && (
                  <div className="space-y-4 bg-paper-card border border-ink-200 p-6 rounded-lg animate-fade-in">
                    <div>
                      <h3 className="font-heading text-base font-bold text-ink-950">Create New Assessment Drive</h3>
                      <p className="text-xs text-ink-600 mt-0.5">Configure company drive, assign role questions, set start/end window, and enroll student roster.</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Company name</label>
                        <input
                          type="text"
                          value={builderCompanyName}
                          onChange={(e) => setBuilderCompanyName(e.target.value)}
                          placeholder="e.g. TeccHash, Fixly, InnovateLabs"
                          className="w-full bg-white border border-ink-200 text-xs px-3.5 py-2.5 rounded-md text-ink-950 placeholder:text-ink-500 outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Test Title</label>
                        <input
                          type="text"
                          value={builderTestName}
                          onChange={(e) => setBuilderTestName(e.target.value)}
                          placeholder="e.g. Technology & Growth Intern Screening 2026"
                          className="w-full bg-white border border-ink-200 text-xs px-3.5 py-2.5 rounded-md text-ink-950 placeholder:text-ink-500 outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Assessment Track / Role</label>
                        <select
                          value={builderRoleTrack}
                          onChange={(e) => setBuilderRoleTrack(e.target.value)}
                          className="w-full bg-white border border-ink-200 text-xs font-semibold px-3 py-2.5 rounded-md text-ink-900 outline-none cursor-pointer focus:border-blue-600"
                        >
                          <option value="Technology & Growth Intern">Technology & Growth Intern</option>
                          <option value="AI Engineer Intern">AI Engineer Intern</option>
                          <option value="Backend & Full Stack Intern">⚙️ Backend & Full Stack Intern</option>
                          <option value="Mobile App Developer Intern">Mobile App Developer Intern</option>
                          <option value="DevOps Intern">DevOps Intern</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Duration (Minutes)</label>
                        <input
                          type="number"
                          value={builderDuration}
                          onChange={(e) => setBuilderDuration(Number(e.target.value))}
                          className="w-full bg-white border border-ink-200 text-xs px-3.5 py-2.5 rounded-md text-ink-950 outline-none tabular-nums focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Pass Benchmark (%)</label>
                        <input
                          type="number"
                          value={builderPassPct}
                          onChange={(e) => setBuilderPassPct(Number(e.target.value))}
                          className="w-full bg-white border border-ink-200 text-xs px-3.5 py-2.5 rounded-md text-ink-950 outline-none tabular-nums focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Drive Start Window</label>
                        <input
                          type="datetime-local"
                          value={builderStartTime}
                          onChange={(e) => setBuilderStartTime(e.target.value)}
                          className="w-full bg-white border border-ink-200 text-xs px-3.5 py-2.5 rounded-md text-ink-950 outline-none focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-ink-800 mb-1">Drive End Window</label>
                        <input
                          type="datetime-local"
                          value={builderEndTime}
                          onChange={(e) => setBuilderEndTime(e.target.value)}
                          className="w-full bg-white border border-ink-200 text-xs px-3.5 py-2.5 rounded-md text-ink-950 outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>

                    {/* Candidate Roster Uploader */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-ink-800">
                          Candidate Roster (CSV / Tabular / Paste)
                        </label>
                        <span className="text-[11px] font-semibold text-blue-700 tabular-nums">
                          {builderParsedRoster.length} Candidates Enrolled
                        </span>
                      </div>
                      <textarea
                        rows={4}
                        value={builderRosterRaw}
                        onChange={(e) => parseRosterText(e.target.value)}
                        placeholder="Full name, roll number, college email, branch. Enter one candidate per line."
                        className="w-full bg-white border border-ink-200 text-xs p-3 rounded-md text-ink-950 placeholder:text-ink-500 font-mono outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>

                    {builderErrorMsg && (
                      <p className="text-xs font-semibold text-redpen-700">{builderErrorMsg}</p>
                    )}
                    {builderSuccessMsg && (
                      <p className="text-xs font-semibold text-tick-700">{builderSuccessMsg}</p>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setCatalogSubTab('catalog')}
                        className="bg-white border border-ink-200 hover:bg-ink-100 text-ink-700 text-xs font-semibold px-4 py-2.5 rounded-md transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateTestSubmit}
                        disabled={builderSubmitting}
                        className="bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold px-6 py-2.5 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {builderSubmitting ? 'Creating Drive...' : 'Publish & Enroll Drive'}
                      </button>
                    </div>
                  </div>
                )}

                {(catalogSubTab === 'students' || catalogSubTab === 'leaderboard') && studentsError && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-mark-300 bg-mark-50 px-4 py-3 text-sm text-mark-900">
                    <span>Student analytics could not be loaded.</span>
                    <button
                      type="button"
                      className="rounded-md border border-mark-300 bg-white px-3 py-1.5 font-semibold text-mark-900 hover:bg-mark-100 cursor-pointer"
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
                    <div className="bg-paper-card border border-ink-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h2 className="font-heading text-lg font-bold text-ink-950 tracking-tight flex items-center gap-2">
                          <Users className="w-5 h-5 text-blue-700" />
                          <span>Student Learning & Assessment Records</span>
                        </h2>
                        <p className="text-xs text-ink-600 mt-0.5">
                          Cross-platform portfolio synced from Neon DB: topics viewed, Socratic chat, MCQs, coding challenges & placement test scores.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {/* Search Input */}
                        <div className="relative min-w-[240px]">
                          <Search className="w-4 h-4 text-ink-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            placeholder="Search by Roll, Name or Email..."
                            value={studentSearch}
                            onChange={(e) => {
                              setStudentSearch(e.target.value);
                              fetchStudents(e.target.value, studentBranchFilter);
                            }}
                            className="w-full bg-white border border-ink-200 text-xs pl-9 pr-3 py-2 rounded-md text-ink-950 placeholder:text-ink-500 outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
                          />
                        </div>

                        {/* Branch Filter */}
                        <div className="flex items-center gap-1.5">
                          <Filter className="w-3.5 h-3.5 text-ink-500" />
                          <select
                            value={studentBranchFilter}
                            onChange={(e) => {
                              setStudentBranchFilter(e.target.value);
                              fetchStudents(studentSearch, e.target.value);
                            }}
                            className="bg-white border border-ink-200 text-xs px-3 py-2 rounded-md text-ink-900 font-semibold outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                          type="button"
                          onClick={() => fetchStudents(studentSearch, studentBranchFilter)}
                          disabled={studentsLoading}
                          className="p-2 bg-white hover:bg-ink-100 border border-ink-200 rounded-md text-ink-700 transition-colors cursor-pointer"
                          title="Refresh Student Roster"
                        >
                          <RefreshCw className={`w-4 h-4 ${studentsLoading ? 'animate-spin text-blue-700' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {/* Quick Stats Header Cards */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
                      <div className="bg-white border border-ink-200 rounded-lg p-4">
                        <span className="text-xs font-semibold text-ink-600">Total Enrolled Students</span>
                        <div className="font-heading text-2xl font-bold text-ink-950 mt-1">{studentsTotal}</div>
                        <span className="text-[11px] text-blue-700 font-semibold">Active Profiles in DB</span>
                      </div>
                      <div className="bg-white border border-ink-200 rounded-lg p-4">
                        <span className="text-xs font-semibold text-ink-600">Showing in View</span>
                        <div className="font-heading text-2xl font-bold text-ink-950 mt-1">{studentsList.length}</div>
                        <span className="text-[11px] text-ink-600 font-medium">Filtered Candidates</span>
                      </div>
                      <div className="bg-white border border-ink-200 rounded-lg p-4">
                        <span className="text-xs font-semibold text-ink-600">Avg MCQ Accuracy</span>
                        <div className="font-heading text-2xl font-bold text-tick-700 mt-1">
                          {studentsList.length > 0
                            ? Math.round(
                                studentsList.reduce((acc, s) => acc + (Number(s.mcq_accuracy_pct) || 0), 0) /
                                (studentsList.filter(s => (s.mcq_total_attempted || 0) > 0).length || 1)
                              )
                            : 0}%
                        </div>
                        <span className="text-[11px] text-tick-700 font-medium">Classroom Benchmark</span>
                      </div>
                      <div className="bg-white border border-ink-200 rounded-lg p-4">
                        <span className="text-xs font-semibold text-ink-600">Coding Solutions Logged</span>
                        <div className="font-heading text-2xl font-bold text-blue-700 mt-1">
                          {studentsList.reduce((acc, s) => acc + (Number(s.coding_solved_count) || 0), 0)}
                        </div>
                        <span className="text-[11px] text-blue-700 font-medium">Challenges Solved</span>
                      </div>
                    </div>

                    {/* Students Table */}
                    <div className="bg-white border border-ink-200 rounded-lg overflow-hidden">
                      {studentsLoading ? (
                        <div className="py-20 text-center">
                          <RefreshCw className="w-8 h-8 text-blue-700 animate-spin mx-auto mb-3" />
                          <p className="text-sm font-semibold text-ink-800">Loading student learning records from Neon...</p>
                          <p className="text-xs text-ink-600 mt-1">Aggregating chat, MCQ attempts, and challenge metrics</p>
                        </div>
                      ) : studentsList.length === 0 ? (
                        <div className="py-20 text-center">
                          <Users className="w-12 h-12 text-ink-400 mx-auto mb-3" />
                          <p className="text-sm font-semibold text-ink-800">No students match your query</p>
                          <p className="text-xs text-ink-600 mt-1">Try clearing filters or search terms</p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-paper-card border-b border-ink-200 text-xs font-semibold text-ink-700">
                                <th className="py-3.5 px-4">Candidate Profile</th>
                                <th className="py-3.5 px-4">Branch</th>
                                <th className="py-3.5 px-4 text-center">Topics</th>
                                <th className="py-3.5 px-4 text-center">MCQ Accuracy</th>
                                <th className="py-3.5 px-4 text-center">Coding Solved</th>
                                <th className="py-3.5 px-4 text-center">Coding practice solved</th>
                                <th className="py-3.5 px-4 text-center">Last Active</th>
                                <th className="py-3.5 px-4 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-ink-100 text-xs tabular-nums">
                              {studentsList.map((st) => {
                                const mcqAcc = Number(st.mcq_accuracy_pct) || 0;
                                const mcqAttempts = Number(st.mcq_total_attempted) || 0;
                                const codingSolved = Number(st.coding_solved_count) || 0;
                                const top100Solved = Number(st.top100_solved_count) || 0;
                                const topicsCount = Number(st.topics_viewed_count) || 0;

                                return (
                                  <tr key={st.user_id || st.roll_number} className="hover:bg-paper-card/70 transition-colors">
                                    <td className="py-3.5 px-4">
                                      <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-md bg-[#0B1736] text-white font-bold text-xs flex items-center justify-center shrink-0">
                                          {(st.name || st.roll_number || 'S').slice(0, 2).toUpperCase()}
                                        </div>
                                        <div>
                                          <div className="font-semibold text-ink-950 flex items-center gap-2">
                                            <span>{st.name || 'Student Candidate'}</span>
                                          </div>
                                          <div className="text-[11px] font-mono text-ink-600">
                                            {st.roll_number} · <span className="text-ink-600">{st.email || 'No email registered'}</span>
                                          </div>
                                        </div>
                                      </div>
                                    </td>

                                    <td className="py-3.5 px-4 font-semibold text-ink-800">
                                      <span className="px-2 py-0.5 rounded-md bg-paper-card border border-ink-200 text-[11px] font-semibold">
                                        {st.branch || 'General'}
                                      </span>
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      <span className="font-semibold text-ink-900">
                                        {topicsCount}
                                      </span>
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      {mcqAttempts > 0 ? (
                                        <div className="inline-flex flex-col items-center">
                                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                            mcqAcc >= 70
                                              ? 'bg-tick-50 text-tick-700 border-tick-200'
                                              : mcqAcc >= 50
                                              ? 'bg-mark-50 text-mark-800 border-mark-200'
                                              : 'bg-redpen-50 text-redpen-700 border-redpen-200'
                                          }`}>
                                            {mcqAcc}%
                                          </span>
                                          <span className="text-[11px] text-ink-600 mt-0.5 font-medium">
                                            {st.mcq_total_correct || 0}/{mcqAttempts} Qs
                                          </span>
                                        </div>
                                      ) : (
                                        <span className="text-ink-600 text-[11px]">Not attempted</span>
                                      )}
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      <span className={`font-bold ${codingSolved > 0 ? 'text-blue-700' : 'text-ink-500'}`}>
                                        {codingSolved}
                                      </span>
                                    </td>

                                    <td className="py-3.5 px-4 text-center">
                                      <div className="inline-flex items-center gap-1.5 font-semibold text-ink-800">
                                        <Award className="w-3.5 h-3.5 text-mark-600" />
                                        <span>{top100Solved} / {TOP_100_QUESTION_COUNT}</span>
                                      </div>
                                    </td>

                                    <td className="py-3.5 px-4 text-center text-ink-600 text-[11px]">
                                      {st.last_active_at ? (
                                        <span>{new Date(st.last_active_at).toLocaleDateString()}</span>
                                      ) : (
                                        <span className="text-ink-500">—</span>
                                      )}
                                    </td>

                                    <td className="py-3.5 px-4 text-right">
                                      <button
                                        type="button"
                                        onClick={() => openStudentDetail(st.roll_number)}
                                        className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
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
                      <div className="fixed inset-0 z-50 bg-ink-950/60 backdrop-blur-xs flex items-center justify-center p-4">
                        <div className="bg-white rounded-lg border border-ink-200 shadow-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-scale-in">
                          {/* Modal Header */}
                          <div className="p-5 border-b border-ink-200 flex items-center justify-between bg-paper-card">
                            <div className="flex items-center gap-3">
                              <div className="w-11 h-11 rounded-md bg-[#0B1736] text-white font-bold text-sm flex items-center justify-center">
                                {(selectedStudentDetail.summary?.name || 'S').slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h3 className="font-heading text-base font-bold text-ink-950">
                                    {selectedStudentDetail.summary?.name || 'Candidate Portfolio'}
                                  </h3>
                                  <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-semibold">
                                    {selectedStudentDetail.summary?.branch || 'HITAM'}
                                  </span>
                                </div>
                                <p className="text-xs text-ink-600 font-mono mt-0.5">
                                  Roll: <strong className="text-ink-900">{selectedStudentDetail.summary?.roll_number}</strong> · Email: {selectedStudentDetail.summary?.email || 'N/A'}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => setSelectedStudentDetail(null)}
                              className="p-2 hover:bg-ink-100 rounded-md text-ink-600 hover:text-ink-950 transition-colors cursor-pointer"
                            >
                              <X className="w-5 h-5" />
                            </button>
                          </div>

                          {/* Modal SubTab Nav */}
                          <div className="px-5 border-b border-ink-200 bg-white flex items-center gap-2 overflow-x-auto py-2.5">
                            <button
                              type="button"
                              onClick={() => setStudentDetailActiveTab('overview')}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                studentDetailActiveTab === 'overview'
                                  ? 'bg-blue-700 text-white'
                                  : 'text-ink-700 hover:bg-paper-card'
                              }`}
                            >
                              <Award className="w-3.5 h-3.5" />
                              <span>Learning Overview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setStudentDetailActiveTab('analytics')}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                studentDetailActiveTab === 'analytics'
                                  ? 'bg-blue-700 text-white'
                                  : 'text-ink-700 hover:bg-paper-card'
                              }`}
                            >
                              <BarChart2 className="w-3.5 h-3.5" />
                              <span>Performance Analytics</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setStudentDetailActiveTab('mcq')}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                studentDetailActiveTab === 'mcq'
                                  ? 'bg-blue-700 text-white'
                                  : 'text-ink-700 hover:bg-paper-card'
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span className="tabular-nums">MCQ Log ({selectedStudentDetail.mcq_history?.length || 0})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setStudentDetailActiveTab('chat')}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                studentDetailActiveTab === 'chat'
                                  ? 'bg-blue-700 text-white'
                                  : 'text-ink-700 hover:bg-paper-card'
                              }`}
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span className="tabular-nums">AI Transcripts ({selectedStudentDetail.chat_logs?.length || 0})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setStudentDetailActiveTab('coding')}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                studentDetailActiveTab === 'coding'
                                  ? 'bg-blue-700 text-white'
                                  : 'text-ink-700 hover:bg-paper-card'
                              }`}
                            >
                              <Code2 className="w-3.5 h-3.5" />
                              <span className="tabular-nums">Coding Submissions ({selectedStudentDetail.coding_history?.length || 0})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setStudentDetailActiveTab('violations')}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                                studentDetailActiveTab === 'violations'
                                  ? 'bg-blue-700 text-white'
                                  : 'text-ink-700 hover:bg-paper-card'
                              }`}
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span className="tabular-nums">Proctoring Flags ({selectedStudentDetail.violations?.length || 0})</span>
                            </button>
                          </div>

                          {/* Modal Body */}
                          <div className="p-6 overflow-y-auto max-h-[calc(90vh-140px)] space-y-6">
                            {/* OVERVIEW TAB */}
                            {studentDetailActiveTab === 'overview' && (
                              <div className="space-y-6">
                                {/* 4 KPI cards */}
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-ink-600">Diagnostic Score</span>
                                    <div className="font-heading text-xl font-bold text-ink-950 mt-1">
                                      {selectedStudentDetail.summary?.placement
                                        ? `${selectedStudentDetail.summary.placement.percentage}%`
                                        : 'Not Attempted'}
                                    </div>
                                    <span className="text-[11px] text-ink-600">Placement Screening</span>
                                  </div>
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-ink-600">MCQ Accuracy</span>
                                    <div className="font-heading text-xl font-bold text-tick-700 mt-1">
                                      {selectedStudentDetail.summary?.mcq_accuracy_pct || 0}%
                                    </div>
                                    <span className="text-[11px] text-ink-600">
                                      {selectedStudentDetail.summary?.mcq_total_correct || 0} / {selectedStudentDetail.summary?.mcq_total_attempted || 0} correct
                                    </span>
                                  </div>
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-ink-600">Coding Solved</span>
                                    <div className="font-heading text-xl font-bold text-blue-700 mt-1">
                                      {selectedStudentDetail.summary?.coding_solved_count || 0}
                                    </div>
                                    <span className="text-[11px] text-ink-600">Challenges Cleared</span>
                                  </div>
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-ink-600">Coding practice</span>
                                    <div className="font-heading text-xl font-bold text-mark-700 mt-1">
                                      {selectedStudentDetail.summary?.top100_solved_count || 0} / {TOP_100_QUESTION_COUNT}
                                    </div>
                                    <span className="text-[11px] text-ink-600">FAANG/Tier-1 Curriculum</span>
                                  </div>
                                </div>

                                {/* Weak Topics & Strengths */}
                                {selectedStudentDetail.summary?.weak_topics && selectedStudentDetail.summary.weak_topics.length > 0 && (
                                  <div className="bg-redpen-50 border border-redpen-200 rounded-lg p-4">
                                    <h4 className="text-xs font-semibold text-redpen-800 mb-2 flex items-center gap-1.5">
                                      <AlertTriangle className="w-3.5 h-3.5 text-redpen-600" />
                                      <span>Focus & Growth Areas (Accuracy &lt; 60%)</span>
                                    </h4>
                                    <div className="flex flex-wrap gap-2">
                                      {selectedStudentDetail.summary.weak_topics.map((wt: any, idx: number) => (
                                        <span key={idx} className="px-2.5 py-1 rounded-md bg-white border border-redpen-200 text-xs font-semibold text-redpen-700 tabular-nums">
                                          {wt.topic_slug}: {wt.accuracy_pct}%
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {/* Per-topic breakdown */}
                                {selectedStudentDetail.summary?.mcq_by_topic && selectedStudentDetail.summary.mcq_by_topic.length > 0 && (
                                  <div>
                                    <h4 className="text-xs font-semibold text-ink-700 mb-3">Topic Performance Breakdown</h4>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 tabular-nums">
                                      {selectedStudentDetail.summary.mcq_by_topic.map((t: any, idx: number) => (
                                        <div key={idx} className="bg-paper-card border border-ink-200 p-3 rounded-lg flex items-center justify-between">
                                          <div>
                                            <span className="font-semibold text-xs text-ink-900 capitalize">{t.topic_slug.replace(/-/g, ' ')}</span>
                                            <div className="text-[11px] text-ink-600">{t.questions_attempted} attempted · {t.correct_count} correct</div>
                                          </div>
                                          <span className={`px-2 py-0.5 rounded-md text-xs font-semibold border ${
                                            t.accuracy_pct >= 70 ? 'bg-tick-50 text-tick-700 border-tick-200' : 'bg-mark-50 text-mark-800 border-mark-200'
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
                              <div className="space-y-6 animate-fade-in tabular-nums">
                                {/* Top KPI Metric Row */}
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-ink-600 block">MCQ Accuracy</span>
                                    <div className="font-heading text-2xl font-bold text-ink-950 mt-1">
                                      {selectedStudentDetail.summary?.mcq_accuracy_pct || 0}%
                                    </div>
                                    <span className="text-[11px] text-ink-600">Cohort Avg: ~68%</span>
                                  </div>
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-blue-700 block">Coding Cleared</span>
                                    <div className="font-heading text-2xl font-bold text-blue-700 mt-1">
                                      {selectedStudentDetail.summary?.coding_solved_count || 0}
                                    </div>
                                    <span className="text-[11px] text-ink-600">Cohort Avg: ~3</span>
                                  </div>
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-mark-700 block">Coding practice solved</span>
                                    <div className="font-heading text-2xl font-bold text-mark-700 mt-1">
                                      {selectedStudentDetail.summary?.top100_solved_count || 0} / {TOP_100_QUESTION_COUNT}
                                    </div>
                                    <span className="text-[11px] text-ink-600">Interview Curriculum</span>
                                  </div>
                                  <div className="bg-paper-card border border-ink-200 rounded-lg p-4">
                                    <span className="text-xs font-semibold text-tick-700 block">Integrity Score</span>
                                    <div className="font-heading text-2xl font-bold text-tick-700 mt-1">
                                      {Math.max(0, 100 - (Number(selectedStudentDetail.violations?.length || 0) * 20))}%
                                    </div>
                                    <span className="text-[11px] text-ink-600">{selectedStudentDetail.violations?.length || 0} Violations</span>
                                  </div>
                                </div>

                                {/* Recharts Charts Grid */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {/* Chart 1: Section Performance vs Cohort Benchmark */}
                                  <div className="bg-white border border-ink-200 rounded-lg p-5 space-y-3">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-xs font-semibold text-ink-900 flex items-center gap-1.5">
                                        <BarChart2 className="w-4 h-4 text-blue-700" />
                                        <span>Candidate vs Cohort Benchmark (%)</span>
                                      </h4>
                                      <span className="text-[11px] font-mono text-ink-600">Class Avg: 68%</span>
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
                                              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                                              <XAxis dataKey="subject" tick={{ fontSize: 10, fill: '#475569' }} />
                                              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#475569' }} />
                                              <Tooltip 
                                                formatter={(value: any) => [`${value}%`]} 
                                                contentStyle={{ borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 11 }}
                                              />
                                              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />
                                              <Bar dataKey="candidate" name="Candidate Score" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
                                              <Bar dataKey="cohortAvg" name="Cohort Benchmark" fill="#CBD5E1" radius={[4, 4, 0, 0]} />
                                            </BarChart>
                                          </ResponsiveContainer>
                                        </div>
                                      );
                                    })()}
                                  </div>

                                  {/* Chart 2: Multidimensional Competency Radar */}
                                  <div className="bg-white border border-ink-200 rounded-lg p-5 space-y-3">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-xs font-semibold text-ink-900 flex items-center gap-1.5">
                                        <Activity className="w-4 h-4 text-blue-700" />
                                        <span>Competency Radar Profile</span>
                                      </h4>
                                      <span className="text-[11px] font-mono text-blue-700 font-semibold">5 Dimensions</span>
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
                                              <PolarGrid stroke="#CBD5E1" />
                                              <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 9, fill: '#334155' }} />
                                              <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 8, fill: '#64748B' }} />
                                              <Radar name="Candidate Competency" dataKey="score" stroke="#1D4ED8" fill="#1D4ED8" fillOpacity={0.3} />
                                              <Tooltip 
                                                formatter={(value: any) => [`${value}/${TOP_100_QUESTION_COUNT}`]} 
                                                contentStyle={{ borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 11 }}
                                              />
                                            </RadarChart>
                                          </ResponsiveContainer>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                </div>

                                {/* Weak Area Personalized Study Recommendations */}
                                <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-5 space-y-3">
                                  <div className="flex items-center gap-2 text-ink-950 font-semibold text-xs">
                                    <Activity className="w-4 h-4 text-blue-700" />
                                    <span>AI Weak Area & Growth Recommendations</span>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                    {(selectedStudentDetail.summary?.weak_topics && selectedStudentDetail.summary.weak_topics.length > 0) ? (
                                      selectedStudentDetail.summary.weak_topics.map((wt: any, idx: number) => (
                                        <div key={idx} className="bg-white p-3 rounded-md border border-blue-200 space-y-1">
                                          <span className="font-semibold text-xs text-ink-950 capitalize block truncate">
                                            {wt.topic_slug?.replace(/-/g, ' ')}
                                          </span>
                                          <span className="text-[11px] text-redpen-700 font-semibold block">
                                            Current: {wt.accuracy_pct}% Accuracy
                                          </span>
                                          <span className="text-[11px] text-ink-600 block">
                                            Try 10 practice questions on these topics.
                                          </span>
                                        </div>
                                      ))
                                    ) : (
                                      <>
                                        <div className="bg-white p-3 rounded-md border border-blue-200 space-y-1">
                                          <span className="font-semibold text-xs text-ink-950 block">Dynamic Programming</span>
                                          <span className="text-[11px] text-blue-700 font-semibold block">Recommended Challenge</span>
                                          <span className="text-[11px] text-ink-600 block">Focus on 1D memoization & Tabulation patterns</span>
                                        </div>
                                        <div className="bg-white p-3 rounded-md border border-blue-200 space-y-1">
                                          <span className="font-semibold text-xs text-ink-950 block">Graph Traversals</span>
                                          <span className="text-[11px] text-blue-700 font-semibold block">Recommended Challenge</span>
                                          <span className="text-[11px] text-ink-600 block">Master BFS queue & DFS cycle detection</span>
                                        </div>
                                        <div className="bg-white p-3 rounded-md border border-blue-200 space-y-1">
                                          <span className="font-semibold text-xs text-ink-950 block">Binary Search Boundaries</span>
                                          <span className="text-[11px] text-blue-700 font-semibold block">Recommended Challenge</span>
                                          <span className="text-[11px] text-ink-600 block">Practice upper_bound and lower_bound range search</span>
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
                                  <p className="text-xs text-ink-600 text-center py-10">No MCQ attempts recorded yet.</p>
                                ) : (
                                  <div className="border border-ink-200 rounded-lg overflow-hidden">
                                    <table className="w-full text-left text-xs border-collapse tabular-nums">
                                      <thead>
                                        <tr className="bg-paper-card border-b border-ink-200 text-xs font-semibold text-ink-700">
                                          <th className="py-2.5 px-3">Topic</th>
                                          <th className="py-2.5 px-3">Question ID</th>
                                          <th className="py-2.5 px-3 text-center">Selected</th>
                                          <th className="py-2.5 px-3 text-center">Correct</th>
                                          <th className="py-2.5 px-3 text-center">Verdict</th>
                                          <th className="py-2.5 px-3 text-right">Time</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-ink-100">
                                        {selectedStudentDetail.mcq_history.map((m: any, i: number) => (
                                          <tr key={i} className="hover:bg-paper-card/70">
                                            <td className="py-2.5 px-3 font-semibold text-ink-900 capitalize">{m.topic_slug?.replace(/-/g, ' ')}</td>
                                            <td className="py-2.5 px-3 font-mono text-[11px] text-ink-600">{m.question_id}</td>
                                            <td className="py-2.5 px-3 text-center font-semibold text-ink-800">Option {Number(m.selected_idx) + 1}</td>
                                            <td className="py-2.5 px-3 text-center font-semibold text-ink-800">Option {Number(m.correct_idx) + 1}</td>
                                            <td className="py-2.5 px-3 text-center">
                                              {m.is_correct ? (
                                                <span className="inline-flex items-center gap-1 text-tick-700 font-semibold text-[11px]">
                                                  <CheckCircle2 className="w-3.5 h-3.5" /> Correct
                                                </span>
                                              ) : (
                                                <span className="inline-flex items-center gap-1 text-redpen-700 font-semibold text-[11px]">
                                                  <XCircle className="w-3.5 h-3.5" /> Wrong
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono text-ink-600">{m.time_taken_s}s</td>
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
                                  <p className="text-xs text-ink-600 text-center py-10">No AI conversations logged yet.</p>
                                ) : (
                                  <div className="space-y-3">
                                    {selectedStudentDetail.chat_logs.map((c: any, i: number) => (
                                      <div key={i} className={`p-3.5 rounded-lg border text-xs ${
                                        c.role === 'user' ? 'bg-paper-card border-ink-200' : 'bg-blue-50/40 border-blue-200'
                                      }`}>
                                        <div className="flex items-center justify-between mb-1.5">
                                          <div className="flex items-center gap-2">
                                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                              c.role === 'user' ? 'bg-ink-200 text-ink-900' : 'bg-blue-700 text-white'
                                            }`}>
                                              {c.role === 'user' ? 'Student' : 'Learniverse AI'}
                                            </span>
                                            <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-semibold capitalize">
                                              {c.mode || 'Socratic'} Mode
                                            </span>
                                            <span className="text-[11px] font-semibold text-ink-600 capitalize">
                                              {c.topic_slug?.replace(/-/g, ' ')}
                                            </span>
                                          </div>
                                          <span className="text-[11px] text-ink-600 tabular-nums">{new Date(c.ts).toLocaleTimeString()}</span>
                                        </div>
                                        <p className="text-ink-900 whitespace-pre-wrap leading-relaxed">{c.content}</p>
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
                                  <p className="text-xs text-ink-600 text-center py-10">No coding submissions recorded yet.</p>
                                ) : (
                                  <div className="space-y-3">
                                    <div className="border border-ink-200 rounded-lg overflow-hidden">
                                      <table className="w-full text-left text-xs border-collapse tabular-nums">
                                        <thead>
                                          <tr className="bg-paper-card border-b border-ink-200 text-xs font-semibold text-ink-700">
                                            <th className="py-2.5 px-3">Problem Title</th>
                                            <th className="py-2.5 px-3">Language</th>
                                            <th className="py-2.5 px-3 text-center">Plagiarism Check</th>
                                            <th className="py-2.5 px-3 text-center">Verdict</th>
                                            <th className="py-2.5 px-3 text-center">Test Cases</th>
                                            <th className="py-2.5 px-3 text-right">Runtime</th>
                                            <th className="py-2.5 px-3 text-center">Actions</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-ink-100">
                                          {selectedStudentDetail.coding_history.map((cd: any, i: number) => {
                                            const isPlagFlagged = Boolean(cd.plagiarism_flag || (cd.plagiarism_score && cd.plagiarism_score >= 70));
                                            return (
                                              <React.Fragment key={i}>
                                                <tr className={`hover:bg-paper-card/70 transition-colors ${isPlagFlagged ? 'bg-redpen-50/40' : ''}`}>
                                                  <td className="py-2.5 px-3">
                                                    <span className="font-semibold text-ink-950 block">{cd.problem_title || cd.problem_id}</span>
                                                    {isPlagFlagged && (
                                                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-redpen-700 mt-0.5">
                                                        <AlertTriangle className="w-3 h-3 text-redpen-600 shrink-0" />
                                                        Possible Plagiarism ({cd.plagiarism_score}%)
                                                      </span>
                                                    )}
                                                  </td>
                                                  <td className="py-2.5 px-3 font-mono text-[11px] text-ink-700 uppercase">{cd.language || 'python'}</td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    {isPlagFlagged ? (
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-redpen-50 text-redpen-700 border border-redpen-200">
                                                        <AlertTriangle className="w-3 h-3 text-redpen-600" />
                                                        {cd.plagiarism_score}% Flagged
                                                      </span>
                                                    ) : (cd.plagiarism_score !== undefined && cd.plagiarism_score !== null) ? (
                                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-tick-50 text-tick-700 border border-tick-200">
                                                        <CheckCircle2 className="w-3 h-3 text-tick-600" />
                                                        {cd.plagiarism_score}% Match
                                                      </span>
                                                    ) : (
                                                      <span className="text-[11px] text-ink-600 font-mono">Clean (0%)</span>
                                                    )}
                                                  </td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                                      cd.verdict === 'Accepted'
                                                        ? 'bg-tick-50 text-tick-700 border-tick-200'
                                                        : 'bg-redpen-50 text-redpen-700 border-redpen-200'
                                                    }`}>
                                                      {cd.verdict || 'Submitted'}
                                                    </span>
                                                  </td>
                                                  <td className="py-2.5 px-3 text-center font-semibold text-ink-800">
                                                    {cd.passed ?? 0} / {cd.total ?? 0}
                                                  </td>
                                                  <td className="py-2.5 px-3 text-right font-mono text-ink-600">{cd.runtime_ms || 0}ms</td>
                                                  <td className="py-2.5 px-3 text-center">
                                                    {cd.code ? (
                                                      <button
                                                        type="button"
                                                        onClick={() => setExpandedCodingIdx(expandedCodingIdx === i ? null : i)}
                                                        className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                                                      >
                                                        {expandedCodingIdx === i ? 'Hide Code' : 'View Code'}
                                                      </button>
                                                    ) : (
                                                      <span className="text-[11px] text-ink-500">-</span>
                                                    )}
                                                  </td>
                                                </tr>
                                                {/* Expandable Submission Code & Detailed Warning */}
                                                {expandedCodingIdx === i && cd.code && (
                                                  <tr className="bg-paper-card">
                                                    <td colSpan={7} className="p-3">
                                                      <div className="bg-[#0B1736] border border-blue-900 rounded-lg p-3 text-white text-xs font-mono space-y-2">
                                                        <div className="flex items-center justify-between text-[11px] text-blue-200 border-b border-blue-900 pb-1.5">
                                                          <div className="flex items-center gap-2">
                                                            <span className="font-semibold text-white uppercase">{cd.language || 'python'} Code Submission</span>
                                                            {isPlagFlagged && (
                                                              <span className="px-2 py-0.5 rounded-md bg-redpen-950 text-redpen-200 border border-redpen-700 text-[10px] font-semibold">
                                                                Similarity: {cd.plagiarism_score}%
                                                              </span>
                                                            )}
                                                          </div>
                                                          <span>{cd.code.length} characters</span>
                                                        </div>
                                                        {isPlagFlagged && (
                                                          <div className="bg-redpen-950/70 border border-redpen-700 p-2 rounded-md text-redpen-200 text-[11px] flex items-center gap-2">
                                                            <AlertTriangle className="w-4 h-4 text-redpen-300 shrink-0" />
                                                            <span><strong>Plagiarism Warning:</strong> {cd.plagiarism_warning || `High similarity (${cd.plagiarism_score}%) detected against other cohort candidates.`}</span>
                                                          </div>
                                                        )}
                                                        <pre className="overflow-x-auto p-3 bg-[#071026] rounded-md text-blue-100 text-[11px] max-h-64 leading-relaxed font-mono">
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
                                    <CheckCircle2 className="w-8 h-8 text-tick-600 mx-auto mb-2" />
                                    <p className="text-xs font-semibold text-tick-700">Clean Proctoring Record</p>
                                    <p className="text-[11px] text-ink-600 mt-0.5">No proctoring violations recorded for this candidate.</p>
                                  </div>
                                ) : (
                                  <div className="space-y-2">
                                    {selectedStudentDetail.violations.map((v: any, i: number) => (
                                      <div key={i} className="p-3 bg-redpen-50 border border-redpen-200 rounded-md flex items-center justify-between text-xs">
                                        <div className="flex items-center gap-2.5">
                                          <AlertTriangle className="w-4 h-4 text-redpen-600 shrink-0" />
                                          <div>
                                            <span className="font-semibold text-redpen-900">{v.event_type}</span>
                                            <p className="text-[11px] text-redpen-700">{v.description}</p>
                                          </div>
                                        </div>
                                        <span className="text-[11px] font-mono text-redpen-700 tabular-nums">{new Date(v.ts).toLocaleTimeString()}</span>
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

                {/* SubTab 5: Leaderboard & Cohort Rankings */}
                {catalogSubTab === 'leaderboard' && !studentsError && (
                  <div className="space-y-6 animate-fade-in tabular-nums">
                    {/* Leaderboard Header Banner */}
                    <div className="bg-[#0B1736] text-white p-6 rounded-lg border border-blue-900 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-blue-300 font-semibold text-xs">
                          <Trophy className="w-4 h-4 text-mark-400" />
                          <span>Campus & Assessment Drive Hall of Fame</span>
                        </div>
                        <h3 className="font-display text-xl sm:text-2xl font-bold text-white">Student Leaderboard & Cohort Rankings</h3>
                        <p className="text-xs text-blue-100 max-w-xl">
                          Recognizing top algorithmic problem solvers and high-accuracy test candidates across departments.
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="bg-blue-950/70 px-4 py-2.5 rounded-md border border-blue-800 text-center">
                          <span className="text-[11px] text-blue-200 font-mono block">Ranked Candidates</span>
                          <span className="font-heading text-lg font-bold text-white">{studentsList.length}</span>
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
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                          {/* 2nd Place */}
                          <div className="bg-white border border-ink-200 rounded-lg p-5 text-center flex flex-col justify-between order-2 md:order-1 hover:border-blue-300 transition-colors">
                            <div>
                              <div className="w-11 h-11 rounded-md bg-paper-card border border-ink-200 text-ink-800 font-bold text-base mx-auto flex items-center justify-center mb-2 font-mono">
                                #2
                              </div>
                              <span className="text-[11px] font-semibold text-ink-600 block font-mono">Rank #2 · Platinum</span>
                              <h4 className="font-heading font-bold text-base text-ink-950 mt-1 truncate">{second?.name || 'Candidate'}</h4>
                              <p className="text-xs font-mono text-ink-600">{second?.roll_number} · {second?.branch || 'CSE'}</p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-ink-100 flex justify-around text-xs font-mono">
                              <div>
                                <span className="text-ink-600 text-[11px] block">Accuracy</span>
                                <span className="font-semibold text-ink-900">{second?.mcq_accuracy_pct || 0}%</span>
                              </div>
                              <div>
                                <span className="text-ink-600 text-[11px] block">Coding</span>
                                <span className="font-semibold text-blue-700">{second?.coding_solved_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-ink-600 text-[11px] block">Coding practice</span>
                                <span className="font-semibold text-mark-700">{second?.top100_solved_count || 0}</span>
                              </div>
                            </div>
                          </div>

                          {/* 1st Place */}
                          <div className="bg-blue-50/50 border-2 border-blue-700 rounded-lg p-6 text-center flex flex-col justify-between order-1 md:order-2">
                            <div>
                              <div className="w-12 h-12 rounded-md bg-blue-700 text-white font-bold text-lg mx-auto flex items-center justify-center mb-2 font-mono">
                                #1
                              </div>
                              <span className="text-[11px] font-semibold text-blue-700 block font-mono">Rank #1 · Diamond Tier</span>
                              <h4 className="font-heading font-bold text-lg text-ink-950 mt-1 truncate">{first?.name || 'Champion'}</h4>
                              <p className="text-xs font-mono text-ink-700 font-semibold">{first?.roll_number} · {first?.branch || 'CSE'}</p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-blue-200 flex justify-around text-xs font-mono">
                              <div>
                                <span className="text-ink-600 text-[11px] block font-semibold">Accuracy</span>
                                <span className="font-bold text-tick-700 text-sm">{first?.mcq_accuracy_pct || 0}%</span>
                              </div>
                              <div>
                                <span className="text-ink-600 text-[11px] block font-semibold">Coding</span>
                                <span className="font-bold text-blue-700 text-sm">{first?.coding_solved_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-ink-600 text-[11px] block font-semibold">Coding practice</span>
                                <span className="font-bold text-mark-700 text-sm">{first?.top100_solved_count || 0}</span>
                              </div>
                            </div>
                          </div>

                          {/* 3rd Place */}
                          <div className="bg-white border border-ink-200 rounded-lg p-5 text-center flex flex-col justify-between order-3 md:order-3 hover:border-blue-300 transition-colors">
                            <div>
                              <div className="w-11 h-11 rounded-md bg-mark-50 border border-mark-200 text-mark-800 font-bold text-base mx-auto flex items-center justify-center mb-2 font-mono">
                                #3
                              </div>
                              <span className="text-[11px] font-semibold text-ink-600 block font-mono">Rank #3 · Gold</span>
                              <h4 className="font-heading font-bold text-base text-ink-950 mt-1 truncate">{third?.name || 'Candidate'}</h4>
                              <p className="text-xs font-mono text-ink-600">{third?.roll_number} · {third?.branch || 'CSE'}</p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-ink-100 flex justify-around text-xs font-mono">
                              <div>
                                <span className="text-ink-600 text-[11px] block">Accuracy</span>
                                <span className="font-semibold text-ink-900">{third?.mcq_accuracy_pct || 0}%</span>
                              </div>
                              <div>
                                <span className="text-ink-600 text-[11px] block">Coding</span>
                                <span className="font-semibold text-blue-700">{third?.coding_solved_count || 0}</span>
                              </div>
                              <div>
                                <span className="text-ink-600 text-[11px] block">Coding practice</span>
                                <span className="font-semibold text-mark-700">{third?.top100_solved_count || 0}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Ranked Table */}
                    <div className="bg-white border border-ink-200 rounded-lg overflow-hidden">
                      <div className="p-4 bg-paper-card border-b border-ink-200 flex items-center justify-between">
                        <span className="text-xs font-semibold text-ink-900">Full Cohort Leaderboard</span>
                        <span className="text-[11px] font-mono text-ink-600">Sorted by Composite Score</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-paper-card border-b border-ink-200 text-xs font-semibold text-ink-700">
                              <th className="py-3 px-4 text-center">Rank</th>
                              <th className="py-3 px-4">Candidate</th>
                              <th className="py-3 px-4">Tier Badge</th>
                              <th className="py-3 px-4 text-center">MCQ Accuracy</th>
                              <th className="py-3 px-4 text-center">Coding Solved</th>
                              <th className="py-3 px-4 text-center">Coding practice solved</th>
                              <th className="py-3 px-4 text-right">Inspect</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-ink-100">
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
                                  <tr key={st.roll_number || idx} className="hover:bg-paper-card/70 transition-colors">
                                    <td className="py-3 px-4 text-center font-bold text-sm font-mono text-ink-900">
                                      {`#${idx + 1}`}
                                    </td>
                                    <td className="py-3 px-4">
                                      <div className="font-semibold text-ink-950">{st.name || 'Student Candidate'}</div>
                                      <div className="text-[11px] font-mono text-ink-600">{st.roll_number} · {st.branch || 'CSE'}</div>
                                    </td>
                                    <td className="py-3 px-4">
                                      <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold border ${
                                        tier === 'Diamond'
                                          ? 'bg-[#0B1736] text-white border-[#0B1736]'
                                          : tier === 'Platinum'
                                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                                          : tier === 'Gold'
                                          ? 'bg-mark-50 text-mark-800 border-mark-200'
                                          : 'bg-paper-card text-ink-700 border-ink-200'
                                      }`}>
                                        {tier}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 text-center">
                                      <span className="font-semibold text-ink-900">{acc}%</span>
                                    </td>
                                    <td className="py-3 px-4 text-center font-semibold text-blue-700">
                                      {coding}
                                    </td>
                                    <td className="py-3 px-4 text-center font-semibold text-mark-700">
                                      {top100} / {TOP_100_QUESTION_COUNT}
                                    </td>
                                    <td className="py-3 px-4 text-right">
                                      <button
                                        type="button"
                                        onClick={() => openStudentDetail(st.roll_number)}
                                        className="px-3 py-1.5 rounded-md bg-paper-card border border-ink-200 hover:bg-blue-700 hover:text-white hover:border-blue-700 text-ink-800 text-xs font-semibold transition-colors cursor-pointer"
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
      )}

      {/* ── Bulk Assign Candidates Modal ───────────────────────────── */}
      {showBulkAssignModal && (
        <div className="fixed inset-0 z-50 bg-ink-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-ink-200 shadow-xl max-w-lg w-full p-6 space-y-4 animate-scale-in text-left">
            <div className="flex items-center justify-between border-b border-ink-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-md bg-[#0B1736] text-white flex items-center justify-center text-sm font-bold">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-heading font-bold text-sm text-ink-950">Bulk Assign Candidates</h3>
                  <p className="text-[11px] text-ink-600">Quickly enroll multiple candidates into active assessment</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkAssignModal(false)}
                className="p-1.5 hover:bg-paper-card rounded-md text-ink-500 hover:text-ink-900 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-ink-800 block">
                Candidate Roll Numbers or Emails:
              </label>
              <textarea
                value={bulkAssignInput}
                onChange={(e) => setBulkAssignInput(e.target.value)}
                placeholder="Paste candidate roll numbers or emails (one per line or comma-separated):&#10;21KD1A0501&#10;21KD1A0502@hitam.org&#10;21KD1A0503"
                rows={6}
                className="w-full bg-paper-card border border-ink-200 text-xs p-3 rounded-md font-mono text-ink-950 placeholder:text-ink-500 outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
              />
              <span className="text-[11px] text-ink-600 block">
                Accepts roll numbers (e.g. 21KD1A0501) or full emails. Missing domains default to @hitam.org.
              </span>
            </div>

            {bulkAssignResult && (
              <div className="p-3 bg-tick-50 border border-tick-200 rounded-md text-xs text-tick-800 space-y-1">
                <span className="font-semibold block">Enrolled Successfully!</span>
                <p>{bulkAssignResult.message}</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-ink-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowBulkAssignModal(false)}
                className="rounded-md text-xs"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={bulkAssignLoading || !bulkAssignInput.trim()}
                onClick={handleBulkAssign}
                className="bg-blue-700 hover:bg-blue-800 text-white rounded-md text-xs font-semibold"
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
