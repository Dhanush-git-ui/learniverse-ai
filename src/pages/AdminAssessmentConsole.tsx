import { authorizedFetch, getAuthHeaders, getAuthToken, hasAuthSession, logoutAuthSession, refreshAuthSession } from '@/utils/apiAuth';
import { confirmDiscardAssessmentDraft } from '@/utils/adminAssessment';
import { useState, useEffect, useRef } from 'react';
import { AlertTriangle, X, Users, Clock, Plus, RefreshCw, Lock, Download, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import AdminAssessmentHub from './AdminAssessmentHub';
import { ScheduledResultsPanel } from '@/components/admin/ScheduledResultsPanel';
import { listTrainerTests } from '@/services/adminQuestionBankService';
import type { AdminAssessment } from '@/types/adminAssessment';
import { AttemptReview } from '@/components/admin/AttemptReview';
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

  const [catalogSubTab, setCatalogSubTab] = useState<'catalog' | 'live_monitor' | 'topin_suite' | 'company' | 'questions'>(monitorLinkId ? 'live_monitor' : 'topin_suite');
  const switchAdminTab = (next: typeof catalogSubTab) => {
    if (next === catalogSubTab || !canLeaveAdminDraft()) return false;
    setCatalogSubTab(next);
    return true;
  };
  const [catalogCategory, setCatalogCategory] = useState<'ongoing' | 'upcoming' | 'past'>('ongoing');
  const [catalogData, setCatalogData] = useState<any>(null);
  // Published tests made in the Tests tab, so the Live tab can switch between them.
  const [scheduledTests, setScheduledTests] = useState<AdminAssessment[]>([]);
  // The newest published test (null when there is none; undefined until loaded) and the first legacy
  // drive: the Live tab opens on a published test, and on a legacy drive only when there is none.
  const firstScheduledTest = useRef<string | null | undefined>(undefined);
  const firstLegacyDrive = useRef('');
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);

  // Real-Time WebSocket and Bulk Assign State
  const [showBulkAssignModal, setShowBulkAssignModal] = useState<boolean>(false);
  const [bulkAssignInput, setBulkAssignInput] = useState<string>('');
  const [bulkAssignLoading, setBulkAssignLoading] = useState<boolean>(false);
  const [bulkAssignResult, setBulkAssignResult] = useState<any>(null);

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
        firstLegacyDrive.current = firstAvailableDriveId;
        if (firstAvailableDriveId && firstScheduledTest.current === null) {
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

  // The catalog refreshes independently of the selected monitor, only while a tab that shows it is open.
  const catalogInUse = catalogSubTab === 'catalog' || catalogSubTab === 'live_monitor';
  useEffect(() => {
    if (!isAdminAuthenticated || !catalogInUse) return;
    setCatalogSync(initialAdminSync);
    fetchCatalog(false);
    const timer = setInterval(() => fetchCatalog(true), 15000);
    return () => {
      latestCatalogRequest.current += 1;
      clearInterval(timer);
    };
  }, [isAdminAuthenticated, catalogInUse]);

  useEffect(() => {
    if (!isAdminAuthenticated || catalogSubTab !== 'live_monitor') return;
    let cancelled = false;
    listTrainerTests().then(({ items }) => {
      if (cancelled) return;
      const published = items.filter(test => test.id.startsWith('scheduled-') && test.status !== 'Archived');
      setScheduledTests(published);
      firstScheduledTest.current = published[0]?.id ?? null;
      // Open on the newest published test when nothing else was chosen.
      setActiveMonitorTestId(current => current || published[0]?.id || firstLegacyDrive.current);
    }).catch(() => { /* The legacy drives still list; the next visit retries. */ });
    return () => { cancelled = true; };
  }, [isAdminAuthenticated, catalogSubTab]);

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
                  {/* Sync status belongs to the tabs that poll the drive catalog or a live monitor. */}
                  {catalogInUse && <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-ink-600">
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
                  </div>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(catalogSubTab === 'catalog' || catalogSubTab === 'live_monitor') && (
                    <button
                      type="button"
                      onClick={() => downloadResults(catalogSubTab === 'live_monitor' ? activeMonitorTestId : undefined)}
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
                  const active = catalogSubTab === id;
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
                          {activeMonitorTestId.startsWith('scheduled-') && !scheduledTests.some(test => test.id === activeMonitorTestId) && (
                            <option value={activeMonitorTestId}>{liveMonitorData?.test?.test_name || 'Uploaded assessment'}</option>
                          )}
                          {scheduledTests.length > 0 && (
                            <optgroup label="Tests">
                              {scheduledTests.map(test => (
                                <option key={test.id} value={test.id}>{test.title}{test.status === 'On Hold' ? ' (on hold)' : ''}</option>
                              ))}
                            </optgroup>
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
                        writing={liveMonitorData.metrics?.in_progress || 0}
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
                                          <span className="block text-[11px] text-ink-600">
                                            MCQ {c.mcq_marks}{c.written_marks ? ` · Written/SQL ${c.written_marks}` : ''} · Coding {c.coding_marks}
                                          </span>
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
                                    <AttemptReview testId={activeMonitorTestId} sessionId={c.session_id} state={c.review}
                                      student={`${c.roll_number} ${c.full_name || ''}`.trim()} finished={c.status !== 'IN_PROGRESS'}
                                      onChanged={() => fetchLiveMonitor(activeMonitorTestId, true)} />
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
                {(catalogSubTab === 'topin_suite' || catalogSubTab === 'company' || catalogSubTab === 'questions') && (
                  <div className="animate-fade-in">
                    <AdminAssessmentHub
                      hideNavbar
                      onDraftDirtyChange={setHasUnsavedAdminDraft}
                      workspace={catalogSubTab === 'company' ? 'company' : catalogSubTab === 'questions' ? 'questions' : 'home'}
                      onWorkspaceChange={next => setCatalogSubTab(next === 'home' ? 'topin_suite' : next)}
                    />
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
