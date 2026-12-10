import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PanelGroup, Panel, PanelResizeHandle, type ImperativePanelGroupHandle } from 'react-resizable-panels';
import { useIsMobile } from '@/hooks/use-mobile';
import Editor from '@monaco-editor/react';
import { 
  BookOpen, 
  Lightbulb, 
  Play, 
  Eye, 
  CheckCircle2, 
  XCircle, 
  Terminal, 
  ChevronDown, 
  ChevronRight, 
  Search, 
  Code,
  Sparkles,
  Info,
  RotateCcw,
  Copy,
  Check,
  Folder,
  FolderOpen,
  Award,
  Unlock,
  Lock,
  Clock,
  Building2,
  Filter,
  GraduationCap
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import Navbar from '@/components/Navbar';
import { useToast } from "@/hooks/use-toast";
import { TOP_100_QUESTIONS, TOP_100_QUESTION_COUNT, Top100Question } from '@/data/top100Data';
import { runAndEvaluate } from '@/services/codeExecutionService';
import AlgorithmStepPanel from '@/components/coding/AlgorithmStepPanel';
import PythonTerminal from '@/components/coding/PythonTerminal';
import { PATTERN_BLUEPRINTS, formatExampleOutput, getQuestionTutorial } from '@/data/top100Tutorials';
import { authorizedFetch, getAuthSessionVersion, hasAuthSession } from '@/utils/apiAuth';
import { ToastAction } from '@/components/ui/toast';
import { fetchFeatureReadiness } from '@/utils/featureReadiness';

function getCodeDraftStorageKey(signedIn: boolean) {
  if (!signedIn) return 'learniverse_top100_code_drafts:guest';
  try {
    const student = JSON.parse(localStorage.getItem('learniverse_student') || '{}');
    const user = JSON.parse(localStorage.getItem('learniverse_user') || '{}');
    const principal = student?.principal_id || user?.id;
    return `learniverse_top100_code_drafts:${principal || 'authenticated'}`;
  } catch {
    return 'learniverse_top100_code_drafts:guest';
  }
}

function loadCodeDrafts(storageKey: string): Record<string, Record<string, string>> {
  try {
    const saved = localStorage.getItem(storageKey);
    return saved ? JSON.parse(saved) : {};
  } catch {
    return {};
  }
}

export default function Top100Codes() {
  const [session, setSession] = useState(readPracticeSession);
  useEffect(() => {
    const refreshSession = () => setSession(readPracticeSession());
    window.addEventListener('learniverse_auth_change', refreshSession);
    window.addEventListener('storage', refreshSession);
    return () => {
      window.removeEventListener('learniverse_auth_change', refreshSession);
      window.removeEventListener('storage', refreshSession);
    };
  }, []);
  return <Top100Workspace key={session.storageKey} {...session} />;
}

function readPracticeSession() {
  const signedIn = hasAuthSession();
  return { signedIn, storageKey: getCodeDraftStorageKey(signedIn) };
}

type PracticeProgress = Record<string, { status: string }>;
type ExampleRun = Awaited<ReturnType<typeof runAndEvaluate>>;

function Top100Workspace({ signedIn, storageKey }: { signedIn: boolean; storageKey: string }) {
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  
  // State
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedQuestion, setSelectedQuestion] = useState<Top100Question>(TOP_100_QUESTIONS[0]);
  // Phones show one pane at a time instead of three squeezed columns (LV2-032).
  const isMobile = useIsMobile();
  const [mobilePane, setMobilePane] = useState<0 | 1 | 2>(0);
  const workspaceRef = useRef<ImperativePanelGroupHandle>(null);
  useEffect(() => {
    if (!isMobile) return;
    workspaceRef.current?.setLayout(mobilePane === 0 ? [100, 0, 0] : mobilePane === 1 ? [0, 100, 0] : [0, 0, 100]);
  }, [isMobile, mobilePane]);
  const [selectedLang, setSelectedLang] = useState<string>('python');
  
  // Filtering states
  const [selectedDifficulty, setSelectedDifficulty] = useState<string>('All');
  const [selectedStatus, setSelectedStatus] = useState<string>('All');
  const [selectedCompany, setSelectedCompany] = useState<string>('All');
  
  // User progress from Neon
  const [userProgress, setUserProgress] = useState<PracticeProgress>({});
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressLoadError, setProgressLoadError] = useState(false);
  const [progressReload, setProgressReload] = useState(0);
  
  // Track user code edits per question per language
  const [userCodes, setUserCodes] = useState(() => loadCodeDrafts(storageKey));
  
  // UI Panels / tabs
  const [activeLeftTab, setActiveLeftTab] = useState<'description' | 'hints' | 'solution'>('description');
  
  // Multi-Method Tutorial and Pattern Blueprint
  const tutorial = getQuestionTutorial(selectedQuestion.title, selectedQuestion.category);
  const patternInfo = PATTERN_BLUEPRINTS[selectedQuestion.title];
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({
    "Getting Started": true,
    "Working with Numbers": false,
    "Arrays": false,
    "Matrix": false,
    "Pattern Printing": false
  });
  
  // Hint reveal states
  const [revealHint1, setRevealHint1] = useState(false);
  const [revealHint2, setRevealHint2] = useState(false);
  
  // Execution states
  const [exampleRun, setExampleRun] = useState<{
    questionId: number;
    language: string;
    result: Partial<ExampleRun>;
  } | null>(null);
  const [runningCode, setRunningCode] = useState(false);
  const [activeConsoleTab, setActiveConsoleTab] = useState<'testcases' | 'output' | 'terminal'>('testcases');
  const [copied, setCopied] = useState(false);
  const [runnerUnavailableMessage, setRunnerUnavailableMessage] = useState<string | null>(null);
  const draftSaveWarningShown = useRef(false);

  useEffect(() => {
    let active = true;
    void fetchFeatureReadiness().then((payload) => {
      if (active && payload?.features?.code_execution?.available === false) {
        setRunnerUnavailableMessage(payload.features.code_execution.message);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(userCodes));
    } catch {
      if (!draftSaveWarningShown.current) {
        draftSaveWarningShown.current = true;
        toast({ title: 'Draft not saved', description: 'Browser storage is unavailable. Keep this page open to preserve your code.', variant: 'destructive' });
      }
    }
  }, [storageKey, userCodes, toast]);

  // Algorithm states
  const [algorithmText, setAlgorithmText] = useState('');
  const [timeComplexity, setTimeComplexity] = useState('');
  const [spaceComplexity, setSpaceComplexity] = useState('');

  // Categories list
  const categories = ["Getting Started", "Working with Numbers", "Recursion", "Arrays", "Strings", "Advanced Arrays", "Matrix", "Pattern Printing"];

  // Toggle categories
  const toggleCategory = (cat: string) => {
    setExpandedCategories(prev => ({ ...prev, [cat]: !prev[cat] }));
  };

  // Company tag generator helper
  const getCompanyTags = (id: number): string[] => {
    const tags: string[] = [];
    if (id % 2 === 1 || id <= 25) tags.push("TCS");
    if (id % 3 === 0 || (id >= 10 && id <= 40)) tags.push("Infosys");
    if (id % 4 === 0 || (id >= 20 && id <= 60)) tags.push("Wipro");
    if (id % 5 === 0 || (id >= 35 && id <= 75)) tags.push("Cognizant");
    if (id % 2 === 0 && (id >= 25)) tags.push("Amazon");
    if (tags.length === 0) tags.push("Accenture");
    return tags;
  };

  // Direct link loading from query params: ?problem=X or ?id=X
  useEffect(() => {
    const pId = searchParams.get('problem') || searchParams.get('id');
    if (pId) {
      const num = Number(pId);
      const found = TOP_100_QUESTIONS.find(q => q.id === num);
      if (found) {
        setSelectedQuestion(found);
        setExpandedCategories(prev => ({ ...prev, [found.category]: true }));
      }
    }
  }, [searchParams]);

  // Load user's Top 100 progress from Neon
  useEffect(() => {
    if (!signedIn) {
      setProgressLoading(false);
      setProgressLoadError(false);
      return;
    }
    const controller = new AbortController();
    setProgressLoading(true);
    setProgressLoadError(false);
    authorizedFetch('/api/analytics/top100-progress', {
      signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      })
      .then((data: { progress?: PracticeProgress } | null) => {
        if (controller.signal.aborted) return;
        setProgressLoadError(false);
        if (!data?.progress) return;
        setUserProgress(current => {
          const merged = { ...data.progress };
          for (const [id, progress] of Object.entries(current)) {
            if (merged[id]?.status !== 'solved') merged[id] = progress;
          }
          return merged;
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProgressLoadError(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setProgressLoading(false);
        }
      });
    return () => controller.abort();
  }, [signedIn, progressReload]);

  // Reset states when selected question changes
  useEffect(() => {
    setRevealHint1(false);
    setRevealHint2(false);
    setActiveConsoleTab('testcases');
    setActiveLeftTab('description');
  }, [selectedQuestion]);

  // Load code from state or default to boilerplate template
  const boilerplate = selectedQuestion.boilerplate[selectedLang as keyof typeof selectedQuestion.boilerplate].replace(/\\n/g, '\n');
  const currentCode = userCodes[selectedQuestion.id]?.[selectedLang] ?? boilerplate;
  const compilationResult = exampleRun?.questionId === selectedQuestion.id && exampleRun.language === selectedLang
    ? exampleRun.result : null;

  const handleCodeChange = (val: string | undefined) => {
    if (val === undefined) return;
    setUserCodes(prev => ({
      ...prev,
      [selectedQuestion.id]: {
        ...(prev[selectedQuestion.id] || {}),
        [selectedLang]: val
      }
    }));
  };

  // Reset current question's code to default template
  const handleResetCode = () => {
    setUserCodes(prev => ({
      ...prev,
      [selectedQuestion.id]: {
        ...(prev[selectedQuestion.id] || {}),
        [selectedLang]: boilerplate
      }
    }));
    toast({
      title: "Code Reset",
      description: "Restored default solution template.",
    });
  };

  // Trigger server-verified example runner
  const handleRunCode = async () => {
    setRunningCode(true);
    setExampleRun(null);
    setActiveConsoleTab('output');

    const questionId = selectedQuestion.id;
    const showResult = (result: Partial<ExampleRun>) => setExampleRun({ questionId, language: selectedLang, result });

    try {
      if (signedIn && hasAuthSession()) {
        const session = getAuthSessionVersion();
        const runResp = await authorizedFetch('/api/code/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            problemId: String(questionId),
            language: selectedLang,
            code: currentCode,
          }),
        });
        if (runResp.status === 401) {
          toast({
            title: 'Session expired',
            description: 'Sign in again and rerun the examples to save this attempt.',
            variant: 'destructive',
          });
          return;
        }
        const runBody = await runResp.json().catch(() => null);
        if (!runResp.ok || !runBody || runBody.providerError) {
          const msg = runBody?.detail || runBody?.error || 'Compiler unavailable. Retry shortly.';
          showResult({ providerError: true, error: msg });
          toast({ title: 'Compiler unavailable', description: msg, variant: 'destructive' });
          return;
        }

        const passed = Number(runBody.passed_cases ?? (Array.isArray(runBody.results) ? runBody.results.filter((r: any) => r.passed).length : 0));
        const total = Number(runBody.total_cases ?? (Array.isArray(runBody.results) ? runBody.results.length : selectedQuestion.examples.length));
        const allPassed = Boolean(runBody.passed);
        showResult({
          status: runBody.status,
          passed: allPassed,
          passed_cases: passed,
          total_cases: total,
          results: runBody.results ?? [],
          runtime: runBody.runtime ?? 'N/A',
        } as Partial<ExampleRun>);

        if (!runBody.execution_attempt_id) {
          toast({
            title: 'Practice result not recorded',
            description: 'Server verification receipt missing. Please sign in and retry.',
            variant: 'destructive',
          });
          return;
        }

        const attempt = JSON.stringify({
          problem_id: String(questionId),
          problem_title: selectedQuestion.title,
          difficulty: selectedQuestion.difficulty,
          language: selectedLang,
          code: currentCode,
          execution_attempt_id: runBody.execution_attempt_id,
        });
        const saveAttempt = async () => {
          if (session !== getAuthSessionVersion()) return;
          const saveResp = await authorizedFetch('/api/analytics/top100-progress', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: attempt,
          }).catch(() => null);
          if (session !== getAuthSessionVersion() || saveResp?.status === 401) {
            toast({ title: 'Session expired', description: 'Sign in and rerun the examples to save this attempt.', variant: 'destructive' });
            return;
          }
          if (!(saveResp?.ok || saveResp?.status === 409)) {
            const canRetry = !saveResp || saveResp.status === 503 || saveResp.status === 429;
            toast({
              title: 'Dashboard progress could not be saved',
              description: canRetry ? 'Retry to save this attempt.' : 'Run the examples again to save a new attempt.',
              action: canRetry ? <ToastAction altText="Retry saving progress" onClick={() => void saveAttempt()}>Retry</ToastAction> : undefined,
              variant: 'destructive',
            });
            return;
          }

          const status = allPassed ? 'solved' : 'attempted';
          setUserProgress(prev => ({
            ...prev,
            [questionId]: { status: prev[questionId]?.status === 'solved' ? 'solved' : status },
          }));
          toast({
            title: allPassed ? 'Practice examples passed' : 'Some examples failed',
            description: `${passed} / ${total} examples checked by the server.`,
            variant: allPassed ? 'default' : 'destructive',
          });
        };
        await saveAttempt();
        return;
      }

      // Guest preview path (progress is never recorded server-side without sign-in)
      const result = await runAndEvaluate(currentCode, selectedLang, selectedQuestion.examples);
      showResult(result);
      if (result.providerError) {
        toast({ title: 'Compiler unavailable', description: result.error, variant: 'destructive' });
        return;
      }
      toast({ title: 'Sign in to save progress', description: 'Rerun the examples after signing in to save this attempt to your dashboard.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Retry when the compiler is available.';
      showResult({ providerError: true, error: message });
      toast({
        title: 'Compiler unavailable',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setRunningCode(false);
    }
  };

  const handleCopySolution = () => {
    const codeText = selectedQuestion.solution[selectedLang as keyof typeof selectedQuestion.solution] ?? '';
    navigator.clipboard.writeText(codeText);
    setCopied(true);
    toast({
      title: "Copied!",
      description: "Optimal solution code copied to clipboard.",
    });
    setTimeout(() => setCopied(false), 2000);
  };

  // Filtered questions based on search input + difficulty + status + company
  const filteredQuestions = TOP_100_QUESTIONS.filter(q => {
    const matchesSearch = q.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
      q.statement.toLowerCase().includes(searchQuery.toLowerCase());
    if (!matchesSearch) return false;

    if (selectedDifficulty !== 'All' && q.difficulty !== selectedDifficulty) return false;

    if (selectedCompany !== 'All') {
      const companies = getCompanyTags(q.id);
      if (!companies.includes(selectedCompany)) return false;
    }

    if (selectedStatus !== 'All') {
      const prog = userProgress[String(q.id)];
      const qStatus = prog?.status || 'not_started';
      if (selectedStatus === 'Solved' && qStatus !== 'solved') return false;
      if (selectedStatus === 'Attempted' && qStatus !== 'attempted') return false;
      if (selectedStatus === 'Not Started' && (qStatus === 'solved' || qStatus === 'attempted')) return false;
    }

    return true;
  });

  return (
    <div className="flex flex-col h-screen bg-white text-slate-800 overflow-hidden font-sans select-none">
      <Navbar />
      
      {/* Spacer below Navbar */}
      <div className="h-16 flex-none" />

      {runnerUnavailableMessage && (
        <div className="flex-none border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800">
          {runnerUnavailableMessage}
        </div>
      )}

      {/* Main Workspace Dashboard */}
      {isMobile && (
        <div role="tablist" aria-label="Practice workspace" className="flex border-b border-slate-200 bg-white">
          {(['Problems', 'Problem', 'Code'] as const).map((label, index) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={mobilePane === index}
              onClick={() => setMobilePane(index as 0 | 1 | 2)}
              className={`flex-1 py-2.5 text-sm font-semibold ${mobilePane === index ? 'text-emerald-800 border-b-2 border-emerald-700' : 'text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <PanelGroup ref={workspaceRef} direction="horizontal">
          
          {/* Panel 1: Sidebar List of 100 Questions */}
          <Panel id="practice-list-panel" order={1} defaultSize={22} minSize={isMobile ? 0 : 18} maxSize={isMobile ? 100 : 32}>
            <div className="h-full flex flex-col border-r border-slate-200 bg-slate-50">
              
              {/* Premium Branding Header */}
              <div className="p-4 border-b border-slate-200 bg-white">
                <div className="flex items-center space-x-2 mb-3">
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center border border-emerald-200">
                    <Sparkles className="w-4 h-4 text-emerald-600 animate-pulse" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block font-medium">{TOP_100_QUESTION_COUNT} Coding Practice Questions</span>
                  </div>
                </div>
                
                {/* Custom Search Box */}
                <div className="relative mb-3">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search challenges by title..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:border-emerald-500 text-slate-700 transition-colors focus:ring-1 focus:ring-emerald-400/30"
                  />
                </div>

                {/* Multi-facet Filter Selectors */}
                <div className="space-y-2 text-xs">
                  {/* Status & Difficulty row */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block mb-1">Status</label>
                      <select
                        aria-label="Filter by status"
                        value={selectedStatus}
                        onChange={(e) => setSelectedStatus(e.target.value)}
                        className="w-full py-1.5 px-2 bg-slate-50 border border-slate-300 rounded-md text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="All">All Status</option>
                        <option value="Solved">✓ Solved</option>
                        <option value="Attempted">⏳ Attempted</option>
                        <option value="Not Started">Not Started</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block mb-1">Difficulty</label>
                      <select
                        aria-label="Filter by difficulty"
                        value={selectedDifficulty}
                        onChange={(e) => setSelectedDifficulty(e.target.value)}
                        className="w-full py-1.5 px-2 bg-slate-50 border border-slate-300 rounded-md text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="All">All Difficulties</option>
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                      </select>
                    </div>
                  </div>

                  {/* Company Tag Filter */}
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block mb-1">Company Tag</label>
                    <select
                      aria-label="Filter by company"
                      value={selectedCompany}
                      onChange={(e) => setSelectedCompany(e.target.value)}
                      className="w-full py-1.5 px-2 bg-slate-50 border border-slate-300 rounded-md text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-500"
                    >
                      <option value="All">All Companies</option>
                      <option value="TCS">TCS</option>
                      <option value="Infosys">Infosys</option>
                      <option value="Wipro">Wipro</option>
                      <option value="Cognizant">Cognizant</option>
                      <option value="Amazon">Amazon</option>
                      <option value="Accenture">Accenture</option>
                    </select>
                  </div>
                </div>
              </div>
              {progressLoading && (
                <div role="status" className="px-4 py-2 text-xs text-slate-500 border-b border-slate-100 bg-slate-50">
                  Loading saved progress…
                </div>
              )}
              {progressLoadError && (
                <div role="alert" className="px-4 py-2 text-xs bg-amber-50 text-amber-900 border-b border-amber-200 flex items-center justify-between gap-2">
                  <span>Couldn’t load saved progress.</span>
                  <button
                    type="button"
                    onClick={() => setProgressReload(v => v + 1)}
                    className="font-semibold underline shrink-0"
                  >
                    Retry progress
                  </button>
                </div>
              )}
              
              {/* Scrollable folder-like Categories */}
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 custom-scrollbar">
                {categories.map(cat => {
                  const catQuestions = filteredQuestions.filter(q => q.category === cat);
                  if (catQuestions.length === 0) return null;
                  const isExpanded = expandedCategories[cat];
                  
                  return (
                    <div key={cat} className="space-y-1.5 bg-white rounded-xl p-1 border border-slate-200">
                      <button
                        onClick={() => toggleCategory(cat)}
                        className="w-full flex items-center justify-between px-3 py-2 hover:bg-slate-100 rounded-lg transition-colors text-left"
                      >
                        <div className="flex items-center space-x-2">
                          {isExpanded ? (
                            <FolderOpen className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Folder className="w-4 h-4 text-slate-400" />
                          )}
                          <span className="font-bold text-xs uppercase tracking-wider text-slate-700">{cat}</span>
                        </div>
                        <span className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full font-mono font-bold">
                          {catQuestions.length}
                        </span>
                      </button>
                      
                      {isExpanded && (
                        <div className="pl-1.5 space-y-1 pr-1 animate-fade-in max-h-[350px] overflow-y-auto custom-scrollbar">
                          {catQuestions.map(q => {
                            const isSelected = selectedQuestion.id === q.id;
                            const prog = userProgress[String(q.id)];
                            const isSolved = prog?.status === 'solved';
                            const isAttempted = prog?.status === 'attempted';
                            
                            return (
                              <button
                                key={q.id}
                                onClick={() => { setSelectedQuestion(q); if (isMobile) setMobilePane(1); }}
                                className={`w-full flex items-center space-x-2.5 px-3 py-2.5 text-left rounded-lg text-sm transition-all relative ${
                                  isSelected 
                                    ? 'bg-emerald-50 border-l-2 border-emerald-500 text-emerald-700 font-semibold shadow-sm shadow-emerald-100' 
                                    : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {isSolved ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-label="Solved" />
                                ) : isAttempted ? (
                                  <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-label="Attempted" />
                                ) : (
                                  <span className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span className="font-mono text-xs text-slate-600 w-5">{q.id}.</span>
                                <span className="truncate flex-1 text-sm">{q.title}</span>
                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase font-mono ${
                                  q.difficulty === 'Easy' 
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                                    : q.difficulty === 'Medium' 
                                    ? 'bg-amber-50 text-amber-700 border border-amber-200' 
                                    : 'bg-red-50 text-red-700 border border-red-200'
                                }`}>
                                  {q.difficulty[0]}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </Panel>
          
          {/* Custom Resize Grip */}
          <PanelResizeHandle className="hidden md:flex w-1.5 bg-slate-100 border-x border-slate-200 hover:bg-emerald-200 transition-colors cursor-col-resize items-center justify-center">
            <div className="h-4 w-0.5 bg-slate-300 rounded" />
          </PanelResizeHandle>
          
          {/* Panel 2: Problem Description / Hints / Solutions */}
          <Panel id="practice-problem-panel" order={2} defaultSize={36} minSize={isMobile ? 0 : 25}>
            <div className="h-full flex flex-col bg-white border-r border-slate-200">
              
              {/* Premium Navigation Tabs */}
              <div className="flex border-b border-slate-200 bg-white text-sm px-2 flex-none justify-between items-center pr-4">
                <div className="flex">
                  <button
                    onClick={() => setActiveLeftTab('description')}
                    className={`flex items-center space-x-2 py-3 px-3.5 border-b-2 font-bold transition-all text-xs cursor-pointer ${
                      activeLeftTab === 'description' 
                        ? 'border-emerald-500 text-emerald-700 bg-emerald-50' 
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Problem</span>
                  </button>
                  
                  <button
                    onClick={() => setActiveLeftTab('hints')}
                    className={`flex items-center space-x-2 py-3 px-4 border-b-2 font-bold transition-all ${
                      activeLeftTab === 'hints' 
                        ? 'border-amber-500 text-amber-700 bg-amber-50' 
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Lightbulb className="w-4 h-4 text-amber-500" />
                    <span>Double Hints</span>
                  </button>
                  
                  <button
                    onClick={() => setActiveLeftTab('solution')}
                    className={`flex items-center space-x-2 py-3 px-4 border-b-2 font-bold transition-all ${
                      activeLeftTab === 'solution' 
                        ? 'border-sky-500 text-sky-700 bg-sky-50' 
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Eye className="w-4 h-4 text-sky-500" />
                    <span>Optimal Solution</span>
                  </button>
                </div>
                
                {activeLeftTab === 'solution' && (
                  <button
                    onClick={handleCopySolution}
                    className="p-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-md text-slate-500 hover:text-slate-900 transition-colors"
                    title="Copy Solution Code"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
              
              {/* Tab Contents */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar bg-slate-50">
                {activeLeftTab === 'description' && (
                  <div className="space-y-6 animate-fade-in">
                    <div>
                      <div className="flex items-center space-x-3 mb-2">
                        <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          {selectedQuestion.category}
                        </span>
                        <span className={`text-xs font-bold px-2 py-0.5 rounded border uppercase ${
                          selectedQuestion.difficulty === 'Easy' 
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                            : selectedQuestion.difficulty === 'Medium' 
                            ? 'bg-amber-50 text-amber-700 border-amber-200' 
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}>
                          {selectedQuestion.difficulty}
                        </span>
                      </div>
                      <h2 className="text-2xl font-bold text-slate-900 tracking-tight leading-tight">
                        {selectedQuestion.id}. {selectedQuestion.title}
                      </h2>
                      {/* Company Tags */}
                      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                        <span className="text-[11px] font-bold text-slate-600 mr-1 flex items-center gap-1 uppercase tracking-wider">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" /> Asked in:
                        </span>
                        {getCompanyTags(selectedQuestion.id).map(comp => (
                          <span
                            key={comp}
                            className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px] border border-slate-200/80 shadow-2xs"
                          >
                            {comp}
                          </span>
                        ))}
                      </div>
                    </div>

                    <AlgorithmStepPanel
                      key={selectedQuestion.id}
                      algorithmText={algorithmText}
                      setAlgorithmText={setAlgorithmText}
                      timeComplexity={timeComplexity}
                      setTimeComplexity={setTimeComplexity}
                      spaceComplexity={spaceComplexity}
                      setSpaceComplexity={setSpaceComplexity}
                    />

                    {/* Visual Pattern Blueprint for Pattern Printing */}
                    {patternInfo && (
                      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white shadow-md space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2 text-emerald-400 font-bold text-sm">
                            <Sparkles className="w-4 h-4 text-emerald-400" />
                            <span>Visual Pattern Blueprint</span>
                          </div>
                          <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            Geometry Shape
                          </span>
                        </div>
                        <pre className="font-mono text-xs text-emerald-300 bg-slate-950 p-4 rounded-xl border border-slate-800 whitespace-pre leading-relaxed overflow-x-auto shadow-inner">
                          {patternInfo.shapeDiagram}
                        </pre>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs font-mono text-slate-300">
                          <div className="bg-slate-800/80 p-2.5 rounded-lg border border-slate-700/60">
                            <span className="text-slate-400 text-[10px] uppercase block font-bold mb-0.5">Row Loop (i):</span>
                            {patternInfo.rowRule}
                          </div>
                          <div className="bg-slate-800/80 p-2.5 rounded-lg border border-slate-700/60">
                            <span className="text-slate-400 text-[10px] uppercase block font-bold mb-0.5">Star / Content Rule:</span>
                            {patternInfo.contentRule}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Problem Statement Card */}
                    <div className="text-slate-950 font-medium text-base leading-relaxed whitespace-pre-line bg-white p-5 rounded-2xl border border-slate-300 shadow-sm">
                      {selectedQuestion.statement}
                    </div>

                    {/* Multi-Method Quick Link Banner */}
                    <button
                      type="button"
                      onClick={() => setActiveLeftTab('solution')}
                      className="w-full text-left bg-gradient-to-r from-sky-50 via-indigo-50 to-blue-50 border border-sky-200/80 rounded-xl p-3.5 flex items-center justify-between group hover:border-sky-300 transition-all cursor-pointer shadow-xs"
                    >
                      <div className="flex items-center space-x-3">
                        <div className="w-8 h-8 rounded-lg bg-sky-100 flex items-center justify-center text-sky-700 flex-shrink-0">
                          <Eye className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="text-xs font-bold text-sky-900 block group-hover:text-sky-700">
                            Optimal Solution & Alternative Approaches Available
                          </span>
                          <span className="text-[11px] text-sky-600 block">
                            Explore Brute Force, Optimal, and Mathematical approaches with Big-O complexity breakdown
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-sky-400 group-hover:translate-x-0.5 transition-transform" />
                    </button>
                    
                    {/* Input / Output Format */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-4 bg-white rounded-xl border border-slate-200">
                        <span className="font-bold text-slate-600 uppercase tracking-widest text-xs block mb-1">Input Format</span>
                        <span className="font-mono text-sm text-slate-700">{selectedQuestion.inputFormat}</span>
                      </div>
                      <div className="p-4 bg-white rounded-xl border border-slate-200">
                        <span className="font-bold text-slate-600 uppercase tracking-widest text-xs block mb-1">Output Format</span>
                        <span className="font-mono text-sm text-slate-700">{selectedQuestion.outputFormat}</span>
                      </div>
                    </div>
                    
                    {/* Examples Section */}
                    <div className="space-y-3">
                      <h4 className="font-bold text-sm uppercase tracking-wider text-slate-500">Examples & Test Cases</h4>
                      <div className="space-y-3">
                        {selectedQuestion.examples.map((ex, idx) => {
                          const fmt = formatExampleOutput(ex.output);
                          return (
                            <div key={idx} className="p-4 bg-white border border-slate-200 rounded-xl space-y-2 text-sm font-mono shadow-xs">
                              <div className="flex">
                                <span className="text-slate-400 w-16 select-none font-bold">Input:</span>
                                <span className="text-slate-800">{ex.input}</span>
                              </div>
                              {fmt.isMultiline ? (
                                <div className="space-y-1.5 pt-1">
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-400 font-bold select-none text-xs">Output (Visual Shape):</span>
                                    <span className="text-[10px] bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded font-mono font-semibold border border-emerald-200">
                                      Multi-line Pattern
                                    </span>
                                  </div>
                                  <pre className="font-mono text-xs bg-slate-900 text-emerald-400 p-3.5 rounded-xl whitespace-pre leading-relaxed border border-slate-800 overflow-x-auto shadow-inner">
                                    {fmt.text}
                                  </pre>
                                </div>
                              ) : (
                                <div className="flex">
                                  <span className="text-slate-400 w-16 select-none font-bold">Output:</span>
                                  <span className="text-emerald-600 font-bold">{ex.output}</span>
                                </div>
                              )}
                              {ex.explanation && (
                                <div className="text-xs font-sans text-slate-500 pt-1 border-t border-slate-100 flex items-start gap-1.5">
                                  <Info className="w-3.5 h-3.5 text-slate-400 flex-shrink-0 mt-0.5" />
                                  <span>{ex.explanation}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {activeLeftTab === 'hints' && (
                  <div className="space-y-6 animate-fade-in">
                    <div className="flex items-center space-x-2.5">
                      <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center border border-amber-200">
                        <Lightbulb className="w-4.5 h-4.5 text-amber-600" />
                      </div>
                      <h3 className="font-bold text-slate-900 text-base">Step-by-Step Hints</h3>
                    </div>
                    <p className="text-sm text-slate-500">If you are stuck, unlock the logical roadmap sequentially. Try to formulate a solution with Hint 1 first!</p>
                    
                    {/* Hint 1 Card */}
                    <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
                      <div className="flex justify-between items-center">
                        <div className="flex items-center space-x-2">
                          <Unlock className="w-4 h-4 text-emerald-600" />
                          <span className="font-bold text-sm text-slate-800">💡 Hint 1: Logical Foundation</span>
                        </div>
                        {!revealHint1 && (
                          <Button 
                            size="sm" 
                            className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 text-[11px]"
                            onClick={() => setRevealHint1(true)}
                          >
                            Reveal Hint 1
                          </Button>
                        )}
                      </div>
                      {revealHint1 && (
                        <p className="text-slate-600 text-sm leading-relaxed border-t border-slate-200 pt-4">
                          {selectedQuestion.hint1}
                        </p>
                      )}
                    </div>
                    
                    {/* Hint 2 Card */}
                    <div className={`bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm transition-all ${!revealHint1 ? 'opacity-40' : 'opacity-100'}`}>
                      <div className="flex justify-between items-center">
                        <div className="flex items-center space-x-2">
                          {revealHint2 ? <Unlock className="w-4 h-4 text-amber-600" /> : <Lock className="w-4 h-4 text-slate-400" />}
                          <span className="font-bold text-sm text-slate-800">💡 Hint 2: Implementation Details</span>
                        </div>
                        {revealHint1 && !revealHint2 && (
                          <Button 
                            size="sm" 
                            className="bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-300 text-[11px]"
                            onClick={() => setRevealHint2(true)}
                          >
                            Reveal Hint 2
                          </Button>
                        )}
                        {!revealHint1 && (
                          <span className="text-[10px] text-slate-400 italic font-medium">Unlock Hint 1 First</span>
                        )}
                      </div>
                      {revealHint2 && (
                        <p className="text-slate-600 text-sm leading-relaxed border-t border-slate-200 pt-4">
                          {selectedQuestion.hint2}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                
                {activeLeftTab === 'solution' && (
                  <div className="space-y-6 animate-fade-in">
                    {/* Optimal Solution Banner */}
                    <div className="flex items-start space-x-3 text-sky-800 bg-sky-50 p-4 rounded-xl border border-sky-200">
                      <Sparkles className="w-5 h-5 flex-shrink-0 mt-0.5 text-sky-600" />
                      <div className="text-xs leading-relaxed">
                        <strong className="block text-sky-950 text-sm font-semibold mb-0.5">Optimal Solution & Deep-Dive Guide</strong>
                        Review the optimal implementation below, then explore the underlying mathematical concepts, visual logic diagrams, and step-by-step algorithms across all alternative approaches.
                      </div>
                    </div>
                    
                    {/* Code Implementation Box */}
                    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm">
                      <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex justify-between items-center text-xs">
                        <div className="flex items-center space-x-2">
                          <Code className="w-4 h-4 text-slate-500" />
                          <span className="font-mono text-slate-700 font-bold capitalize">{selectedLang} Implementation</span>
                        </div>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                          Optimal approach
                        </span>
                      </div>
                      <div className="p-5 overflow-x-auto max-h-[480px] custom-scrollbar bg-slate-900">
                        <pre className="font-mono text-sm text-slate-200 whitespace-pre">
                          {selectedQuestion.solution[selectedLang as keyof typeof selectedQuestion.solution] ?? '// Solution code not loaded'}
                        </pre>
                      </div>
                    </div>

                    {/* Concept Overview Card */}
                    <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 rounded-2xl shadow-md space-y-2 border border-slate-800">
                      <div className="flex items-center space-x-2 text-indigo-300 font-bold text-xs uppercase tracking-wider">
                        <BookOpen className="w-4 h-4" />
                        <span>Core Concept & Mathematical Logic</span>
                      </div>
                      <h3 className="text-lg font-bold tracking-tight text-white">
                        {tutorial.conceptTitle}
                      </h3>
                      <p className="text-sm text-slate-200 leading-relaxed font-sans">
                        {tutorial.conceptExplanation}
                      </p>
                    </div>

                    {/* Concept Visual / Diagram if available */}
                    {tutorial.conceptVisual && (
                      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-sm space-y-2">
                        <div className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Visual Logic & Concept Diagram</span>
                        </div>
                        <pre className="font-mono text-xs text-emerald-300 bg-slate-950 p-4 rounded-xl border border-slate-800/80 whitespace-pre overflow-x-auto leading-relaxed shadow-inner">
                          {tutorial.conceptVisual}
                        </pre>
                      </div>
                    )}

                    {/* Multiple Methods Breakdown */}
                    <div className="space-y-4">
                      <h4 className="font-bold text-sm uppercase tracking-wider text-slate-700 flex items-center gap-2">
                        <span>Solution Approaches & Step-by-Step Algorithms ({tutorial.methods.length})</span>
                      </h4>

                      {tutorial.methods.map((method, mIdx) => (
                        <div key={mIdx} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5 shadow-xs">
                          <div className="flex items-center justify-between">
                            <h5 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                              <span className="w-6 h-6 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center text-xs font-bold font-mono">
                                {mIdx + 1}
                              </span>
                              <span>{method.name}</span>
                            </h5>
                            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                              {method.badge}
                            </span>
                          </div>

                          <p className="text-xs text-slate-600 leading-relaxed font-sans">
                            {method.summary}
                          </p>

                          {/* Step-by-step algorithm list */}
                          <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block font-mono">
                              Step-by-Step Algorithm:
                            </span>
                            <ol className="list-decimal list-inside text-xs text-slate-700 space-y-1 font-sans">
                              {method.algorithm.map((step, sIdx) => (
                                <li key={sIdx} className="leading-relaxed">{step}</li>
                              ))}
                            </ol>
                          </div>

                          {/* Complexities */}
                          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-mono">
                            <div className="flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-800 rounded-lg border border-emerald-200">
                              <Clock className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Time: {method.timeComplexity}</span>
                            </div>
                            <div className="flex items-center gap-1.5 px-3 py-1 bg-blue-50 text-blue-800 rounded-lg border border-blue-200">
                              <Terminal className="w-3.5 h-3.5 text-blue-600" />
                              <span>Space: {method.spaceComplexity}</span>
                            </div>
                          </div>

                          {/* Optional Code Snippet */}
                          {method.codeSnippet && (
                            <div className="pt-2">
                              <div className="bg-slate-900 rounded-xl overflow-hidden border border-slate-800">
                                <div className="bg-slate-800/80 px-3 py-1.5 text-[11px] font-mono text-slate-400 flex items-center justify-between border-b border-slate-700">
                                  <span>{method.name} Snippet (Python)</span>
                                </div>
                                <pre className="p-3 text-xs font-mono text-emerald-300 whitespace-pre overflow-x-auto">
                                  {method.codeSnippet.python}
                                </pre>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Interview Tips Card */}
                    {tutorial.interviewTips && (
                      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4.5 text-xs text-amber-900 space-y-1.5 flex items-start gap-3">
                        <Award className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                        <div>
                          <span className="font-bold block text-amber-950 uppercase tracking-wider text-[11px]">
                            Technical Interview & Recruiter Insight:
                          </span>
                          <p className="leading-relaxed text-amber-800">
                            {tutorial.interviewTips}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </Panel>
          
          {/* Custom Resize Grip */}
          <PanelResizeHandle className="hidden md:flex w-1.5 bg-slate-100 border-x border-slate-200 hover:bg-emerald-200 transition-colors cursor-col-resize items-center justify-center">
            <div className="h-4 w-0.5 bg-slate-300 rounded" />
          </PanelResizeHandle>
          
          {/* Panel 3: Code Editor & Console Drawer */}
          <Panel id="practice-code-panel" order={3} defaultSize={42} minSize={isMobile ? 0 : 30}>
            <PanelGroup direction="vertical">
              
              {/* Monaco Code Editor Workspace */}
              <Panel id="practice-editor-panel" order={1} defaultSize={65} minSize={40}>
                <div className="h-full flex flex-col bg-white">
                  
                  {/* Editor Header Tools */}
                  <div className="flex items-center justify-between gap-2 px-2 sm:px-4 py-3 bg-white border-b border-slate-200 flex-none text-xs">
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                      <div className="w-6 h-6 rounded-md bg-emerald-50 flex items-center justify-center border border-emerald-200">
                        <Code className="w-3.5 h-3.5 text-emerald-600" />
                      </div>
                      
                      {/* Language Selection */}
                      <select
                        aria-label="Programming language"
                        value={selectedLang}
                        onChange={(e) => setSelectedLang(e.target.value)}
                        className="min-w-0 max-w-[8.5rem] sm:max-w-none bg-white border border-slate-300 rounded-lg py-1 px-2 sm:px-3 focus:outline-none focus:border-emerald-500 text-slate-700 cursor-pointer font-medium hover:bg-slate-50 transition-colors text-sm"
                      >
                        <option value="python">Python 3</option>
                        <option value="cpp">C++ (GCC)</option>
                        <option value="java">Java (OpenJDK)</option>
                        <option value="javascript">JavaScript (NodeJS)</option>
                      </select>
                    </div>
                    
                    <div className="flex items-center gap-1.5 sm:gap-2.5 flex-none">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={handleResetCode}
                        aria-label="Reset code"
                        className="text-slate-600 hover:text-slate-900 text-xs flex items-center space-x-1.5 hover:bg-slate-100 px-2.5 py-1.5 rounded-lg transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Reset</span>
                      </Button>
                      
                      <Button
                        size="sm"
                        onClick={handleRunCode}
                        disabled={runningCode}
                        className="bg-gradient-to-r from-emerald-700 to-teal-700 hover:from-emerald-800 hover:to-teal-800 text-white font-bold px-3 sm:px-4 py-1.5 whitespace-nowrap flex items-center space-x-1.5 transition-transform active:scale-95 shadow-md shadow-emerald-500/10 text-xs rounded-lg hover:shadow-lg hover:shadow-emerald-500/15"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{runningCode ? 'Running…' : 'Run Examples'}</span>
                      </Button>
                    </div>
                  </div>
                  
                  {/* Monaco Editor Canvas */}
                  <div className="flex-1 min-h-0">
                    <Editor
                      height="100%"
                      language={selectedLang === 'cpp' ? 'cpp' : selectedLang === 'java' ? 'java' : selectedLang === 'javascript' ? 'javascript' : 'python'}
                      theme="vs-light"
                      value={currentCode}
                      onChange={handleCodeChange}
                      options={{
                        fontSize: 13,
                        minimap: { enabled: false },
                        automaticLayout: true,
                        scrollbar: { vertical: 'visible', horizontal: 'visible' },
                        scrollBeyondLastLine: false,
                        padding: { top: 12 }
                      }}
                    />
                  </div>
                </div>
              </Panel>
              
              {/* Custom Resize Grip */}
              <PanelResizeHandle className="h-1.5 bg-slate-100 border-y border-slate-200 hover:bg-emerald-200 transition-colors cursor-row-resize flex items-center justify-center">
                <div className="w-8 h-0.5 bg-slate-300 rounded" />
              </PanelResizeHandle>
              
              {/* Bottom: Console Panel */}
              <Panel id="practice-console-panel" order={2} defaultSize={35} minSize={20}>
                <div className="h-full flex flex-col bg-white overflow-hidden border-t border-slate-200">
                  
                  {/* Console Tabs */}
                  <div className="flex border-b border-slate-200 bg-white px-3 flex-none justify-between items-center pr-4">
                    <div className="flex text-xs">
                      <button
                        onClick={() => setActiveConsoleTab('testcases')}
                        className={`flex items-center space-x-1.5 py-3 px-4 border-b-2 font-bold transition-all ${
                          activeConsoleTab === 'testcases' 
                            ? 'border-emerald-500 text-emerald-700' 
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <span>Test Cases</span>
                      </button>
                      
                      <button
                        onClick={() => setActiveConsoleTab('output')}
                        className={`flex items-center space-x-1.5 py-3 px-4 border-b-2 font-bold transition-all ${
                          activeConsoleTab === 'output' 
                            ? 'border-emerald-500 text-emerald-700' 
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <span>Execution Results</span>
                        {compilationResult?.total_cases !== undefined && (
                          <span className={`w-2 h-2 rounded-full ${
                            compilationResult.passed_cases === compilationResult.total_cases ? 'bg-green-500 animate-ping' : 'bg-red-500'
                          }`} />
                        )}
                      </button>

                      {selectedLang === 'python' && (
                        <button
                          onClick={() => setActiveConsoleTab('terminal')}
                          className={`flex items-center space-x-1.5 py-3 px-4 border-b-2 font-bold transition-all ${
                            activeConsoleTab === 'terminal'
                              ? 'border-emerald-500 text-emerald-700'
                              : 'border-transparent text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          <Terminal className="w-3.5 h-3.5" />
                          <span>Terminal</span>
                        </button>
                      )}
                    </div>
                  </div>
                  
                  {/* Console body content */}
                  <div tabIndex={0} role="region" aria-label="Run output" className="flex-1 overflow-y-auto p-5 font-mono text-sm custom-scrollbar bg-slate-50">
                    {selectedLang === 'python' && (
                      <div hidden={activeConsoleTab !== 'terminal'}>
                        <PythonTerminal key={selectedQuestion.id} code={currentCode} />
                      </div>
                    )}
                    {(activeConsoleTab === 'testcases' || (activeConsoleTab === 'terminal' && selectedLang !== 'python')) && (
                      <div className="space-y-4">
                        <div className="text-slate-600 text-xs uppercase font-bold tracking-wider select-none">Example parameters for validation:</div>
                        {selectedQuestion.examples.map((ex, idx) => (
                          <div key={idx} className="p-4 bg-white rounded-xl border border-slate-200 space-y-2">
                            <span className="text-slate-600 font-bold block text-sm">Case {idx + 1}:</span>
                            <div className="text-slate-600 text-sm">Input: <code className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">{ex.input}</code></div>
                            <div className="text-slate-600 text-sm">Expected Output: <code className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">{ex.output}</code></div>
                          </div>
                        ))}
                      </div>
                    )}
                    {activeConsoleTab === 'output' && (
                      <div className="space-y-4">
                        {runningCode && (
                          <div className="flex flex-col items-center justify-center text-slate-500 py-12 space-y-3">
                            <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
                            <span className="text-xs font-semibold animate-pulse text-emerald-600">Submitting to Judge0 Compiler Engine...</span>
                          </div>
                        )}
                        
                        {!runningCode && !compilationResult && (
                          <div className="text-slate-400 text-center py-12 select-none">Run your code above to view the test case execution details.</div>
                        )}
                        
                        {!runningCode && compilationResult && (
                          <div className="space-y-5">
                            
                            {/* Summary Card */}
                            <div className="p-4 bg-white border border-slate-200 rounded-xl flex items-center justify-between shadow-sm">
                              <div>
                                <span className="font-bold text-sm text-slate-800">
                                  {compilationResult.providerError ? 'Compiler unavailable' : `Example run: ${compilationResult.passed_cases !== undefined 
                                    ? `${compilationResult.passed_cases} / ${compilationResult.total_cases} Passed` 
                                    : 'Finished'}`}
                                </span>
                              </div>
                              <span className="text-slate-500 text-sm font-mono font-medium">Time: {compilationResult.runtime ?? 'N/A'}</span>
                            </div>
                            
                            {/* Victory Card */}
                            {compilationResult.passed_cases !== undefined && compilationResult.passed_cases > 0 && compilationResult.passed_cases === compilationResult.total_cases && (
                              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center space-x-3.5 animate-bounce-subtle">
                                <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center border border-emerald-200">
                                  <Award className="w-5.5 h-5.5 text-emerald-600" />
                                </div>
                                <div>
                                  <h4 className="font-bold text-xs text-emerald-800 uppercase tracking-wider">Practice completed</h4>
                                  <p className="text-[11px] text-slate-600 mt-0.5">All examples passed.</p>
                                </div>
                              </div>
                            )}
                            
                            {/* Compile & Runtime Errors */}
                            {compilationResult.error && (
                              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 space-y-2">
                                <div className="flex items-center space-x-2">
                                  <XCircle className="w-4.5 h-4.5 text-red-600" />
                                  <span className="font-bold text-xs">{compilationResult.providerError ? 'Compiler service error:' : 'Compilation or Runtime Exception:'}</span>
                                </div>
                                <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-red-700 bg-red-100/60 p-3 rounded-lg border border-red-200">{compilationResult.error}</pre>
                              </div>
                            )}
                            
                            {/* Detailed List of Test Cases */}
                            {compilationResult.results && compilationResult.results.length > 0 && (
                              <div className="space-y-3">
                                <div className="text-slate-600 text-xs uppercase font-bold tracking-wider">Individual Case Evaluation:</div>
                                {compilationResult.results.map((c, idx) => (
                                  <div key={idx} className={`p-4 rounded-xl border transition-all ${c.passed ? 'bg-emerald-50/70 border-emerald-200' : 'bg-red-50/70 border-red-200'} space-y-2`}>
                                    <div className="flex items-center justify-between">
                                      <span className="font-bold text-xs text-slate-800">Case {idx + 1}</span>
                                      {c.passed ? (
                                        <span className="flex items-center space-x-1.5 text-green-700 text-[10px] font-bold bg-green-100 px-2.5 py-0.5 rounded-full border border-green-200">
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                          <span>PASSED</span>
                                        </span>
                                      ) : (
                                        <span className="flex items-center space-x-1.5 text-red-600 text-[10px] font-bold bg-red-100 px-2.5 py-0.5 rounded-full border border-red-200">
                                          <XCircle className="w-3.5 h-3.5" />
                                          <span>FAILED</span>
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-600 space-y-1.5">
                                      <div>Input: <code className="text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">{c.input}</code></div>
                                      <div>Expected: <code className="text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">{c.expected}</code></div>
                                      <div>Output: <code className={`${c.passed ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-rose-700 bg-rose-50 border-rose-200'} px-1.5 py-0.5 rounded border font-semibold`}>{c.actual !== undefined && c.actual !== '' ? String(c.actual) : 'None'}</code></div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Panel>
            </PanelGroup>
          </Panel>
        </PanelGroup>
      </div>
    </div>
  );
}
