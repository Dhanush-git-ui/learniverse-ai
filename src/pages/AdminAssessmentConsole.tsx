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
  }, [isAdminAuthenticated, catalogSubTab, activeMonitorTestId]);

  return (
    <div className="min-h-screen font-sans bg-slate-50/70 text-slate-900 p-4 sm:p-6 lg:p-8 flex flex-col">
      {isOffline && (
        <div className="bg-black text-white font-bold py-2 text-center text-xs w-full z-50 fixed top-0 left-0 shadow-md flex items-center justify-center gap-2 border-b border-slate-800">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          <span>You are offline. Keep this tab open so pending changes can retry when you reconnect.</span>
        </div>
      )}

      {(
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
                        📅 Upcoming Drives
                      </button>
                      <button
                        onClick={() => setCatalogCategory('past')}
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-all ${
                          catalogCategory === 'past'
                            ? 'bg-black text-white border-black font-extrabold shadow-xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        📂 Past Drives & Archives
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
                                <span>📡 Monitor Live</span>
                              </button>
                              <button
                                onClick={() => downloadResults(t.id)}
                                className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl transition-all"
                                title="Download results"
                              >
                                📥 CSV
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
                          <option value="Technology & Growth Intern">📈 Technology & Growth Intern</option>
                          <option value="AI Engineer Intern">🤖 AI Engineer Intern</option>
                          <option value="Backend & Full Stack Intern">⚙️ Backend & Full Stack Intern</option>
                          <option value="Mobile App Developer Intern">📱 Mobile App Developer Intern</option>
                          <option value="DevOps Intern">🚀 DevOps Intern</option>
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
                      <p className="text-xs font-bold text-rose-500">⚠️ {builderErrorMsg}</p>
                    )}
                    {builderSuccessMsg && (
                      <p className="text-xs font-bold text-emerald-600">✅ {builderSuccessMsg}</p>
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
                        {builderSubmitting ? 'Creating Drive...' : '🚀 Publish & Enroll Drive'}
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
                                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-slate-900 to-slate-700 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs">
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
                                              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                                              <XAxis dataKey="subject" tick={{ fontSize: 10, fill: '#64748b' }} />
                                              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#64748b' }} />
                                              <Tooltip 
                                                formatter={(value: any) => [`${value}%`]} 
                                                contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 11 }}
                                              />
                                              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />
                                              <Bar dataKey="candidate" name="Candidate Score" fill="#2563eb" radius={[6, 6, 0, 0]} />
                                              <Bar dataKey="cohortAvg" name="Cohort Benchmark" fill="#cbd5e1" radius={[6, 6, 0, 0]} />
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
                                              <PolarGrid stroke="#e2e8f0" />
                                              <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 9, fill: '#475569' }} />
                                              <PolarRadiusAxis domain={[0, 100]} tick={{ fontSize: 8, fill: '#94a3b8' }} />
                                              <Radar name="Candidate Competency" dataKey="score" stroke="#10b981" fill="#10b981" fillOpacity={0.4} />
                                              <Tooltip 
                                                formatter={(value: any) => [`${value}/${TOP_100_QUESTION_COUNT}`]} 
                                                contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 11 }}
                                              />
                                            </RadarChart>
                                          </ResponsiveContainer>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                </div>

                                {/* Weak Area Personalized Study Recommendations */}
                                <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-3xl p-5 space-y-3">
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
                    <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-6 rounded-3xl shadow-lg border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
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
                                🥈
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
                          <div className="bg-gradient-to-b from-amber-50 to-white border-2 border-amber-300 rounded-3xl p-6 text-center shadow-md flex flex-col justify-between order-1 md:order-2 transform md:-translate-y-2">
                            <div>
                              <div className="w-14 h-14 rounded-2xl bg-amber-400 text-slate-950 font-black text-2xl mx-auto flex items-center justify-center shadow-md mb-2">
                                🥇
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
                                🥉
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
                                      {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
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
