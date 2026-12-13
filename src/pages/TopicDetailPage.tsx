import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Book, Code, Award, Sparkles, Lightbulb } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import ConversationBox from '@/components/ConversationBox';
import { getTopicBySlug } from '@/services/TopicService';
import { useToast } from "@/hooks/use-toast";
import CodingWorkspace from '@/components/coding/CodingWork';
import GenealogyCard from '@/components/GenealogyCard';
import { runAndEvaluate } from '@/services/codeExecutionService';
import { authorizedFetch, getAuthSessionVersion, hasAuthSession } from '@/utils/apiAuth';
import { ToastAction } from '@/components/ui/toast';
import MCQSummaryScreen from '@/components/MCQSummaryScreen';
import { getStableQuestionId, resolveCorrectOption } from '@/utils/mcq';
import { fetchFeatureReadiness, type FeatureReadinessPayload } from '@/utils/featureReadiness';

export const LEETCODE_MAP: Record<string, { id: number; url: string }> = {
  "Two Sum": { id: 1, url: "https://leetcode.com/problems/two-sum/" },
  "Subarray Sum Equals K": { id: 560, url: "https://leetcode.com/problems/subarray-sum-equals-k/" },
  "Sort Binary Array": { id: 905, url: "https://leetcode.com/problems/sort-array-by-parity/" },
  "Sort an Array": { id: 912, url: "https://leetcode.com/problems/sort-an-array/" },
  "Binary Search in a Sorted Array": { id: 704, url: "https://leetcode.com/problems/binary-search/" },
  "Search in Rotated Sorted Array": { id: 33, url: "https://leetcode.com/problems/search-in-rotated-sorted-array/" },
  "Reverse Linked List": { id: 206, url: "https://leetcode.com/problems/reverse-linked-list/" },
  "Linked List Cycle": { id: 141, url: "https://leetcode.com/problems/linked-list-cycle/" },
  "Search in a Binary Search Tree": { id: 700, url: "https://leetcode.com/problems/search-in-a-binary-search-tree/" },
  "Kth Smallest Element in a BST": { id: 230, url: "https://leetcode.com/problems/kth-smallest-element-in-a-bst/" },
  "Maximum Depth of Binary Tree": { id: 104, url: "https://leetcode.com/problems/maximum-depth-of-binary-tree/" },
  "Validate Binary Search Tree": { id: 98, url: "https://leetcode.com/problems/validate-binary-search-tree/" },
  "Valid Parentheses": { id: 20, url: "https://leetcode.com/problems/valid-parentheses/" },
  "Next Greater Element I": { id: 496, url: "https://leetcode.com/problems/next-greater-element-i/" },
  "Sliding Window Maximum": { id: 239, url: "https://leetcode.com/problems/sliding-window-maximum/" },
  "Number of Islands": { id: 200, url: "https://leetcode.com/problems/number-of-islands/" },
  "Network Delay Time": { id: 743, url: "https://leetcode.com/problems/network-delay-time/" },
  "Binary Tree Level Order Traversal": { id: 102, url: "https://leetcode.com/problems/binary-tree-level-order-traversal/" },
  "Validate AVL Tree": { id: 110, url: "https://leetcode.com/problems/balanced-binary-tree/" }
};

// Interface for tracking user answers and performance
interface UserAnswer {
  questionId: string;
  userAnswer: string;
  isCorrect: boolean;
  timeTaken: number; // in seconds
  attemptedAt: Date;
  hintsUsed: number;
}

function readTopicCodeDraft(topicSlug: string, challengeId: string, language: string): string | null {
  try {
    return localStorage.getItem(`learniverse_topic_code:${topicSlug}:${challengeId}:${language}`);
  } catch {
    return null;
  }
}

const TopicDetailPage = () => {
  const { slug } = useParams<{ slug: string }>();
  return <TopicLesson key={slug} slug={slug || ''} />;
};

const TopicLesson = ({ slug }: { slug: string }) => {
  const navigate = useNavigate();
  const { toast } = useToast();

  // 1. Declare all Hooks at the very top level
  const [activeTab, setActiveTab] = useState<'overview' | 'socratic' | 'mcq' | 'coding'>('overview');
  const [_overviewMarkdown, _setOverviewMarkdown] = useState('');
  const [topicData, setTopicData] = useState<any>(null);
  const [mcqs, setMcqs] = useState<any[]>([]);
  const [codingChallenges, setCodingChallenges] = useState<any[]>([]);
  const [loadingContent, setLoadingContent] = useState(true);
  const [contentLoadError, setContentLoadError] = useState(false);

  // Analytics: track time on topic
  const topicStartTime = useState<number>(() => Date.now())[0];

  // MCQ challenge interactive states
  const [selectedAnswers, setSelectedAnswers] = useState<{ [key: string]: string }>({});
  const [submittedMCQs, setSubmittedMCQs] = useState<{ [key: string]: boolean }>({});
  const [mcqHintMode, setMcqHintMode] = useState<{ [key: string]: 'teacher' | 'peer' }>({});
  const [mcqRevealHint, setMcqRevealHint] = useState<{ [key: string]: boolean }>({});
  const [mcqScore, setMcqScore] = useState(0);
  const [mcqFinished, setMcqFinished] = useState(false);
  const [mcqQuizStartTime, setMcqQuizStartTime] = useState<number>(Date.now());
  const [mcqTotalTimeTaken, setMcqTotalTimeTaken] = useState(0);


  // Coding problem states
  const [selectedProblemIdx, setSelectedProblemIdx] = useState(0); // 0 = Easy, 1 = Medium
  const [selectedLang, setSelectedLang] = useState('cpp');
  const [userCode, setUserCode] = useState('');
  const draftSaveWarningShown = useRef(false);
  const [compilationResult, setCompilationResult] = useState<any>(null);
  const [submittingCode, setSubmittingCode] = useState(false);
  const [runningCode, setRunningCode] = useState(false);
  const [codingHintMode, setCodingHintMode] = useState<'teacher' | 'peer'>('teacher');
  const [revealCodingHint1, setRevealCodingHint1] = useState(false);
  const [revealCodingHint2, setRevealCodingHint2] = useState(false);
  const [_revealOptimalSolutions, setRevealOptimalSolutions] = useState(false);

  // Existing Socratic practice state
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [completedQuestions, setCompletedQuestions] = useState<number[]>([]);
  const [userAnswers, setUserAnswers] = useState<UserAnswer[]>([]);
  const [startTime, setStartTime] = useState<Date | null>(null);
  const [_showFeedback, setShowFeedback] = useState(false);
  const [_feedbackType, setFeedbackType] = useState<'correct' | 'incorrect' | null>(null);
  const [hintsUsedForCurrentQuestion, setHintsUsedForCurrentQuestion] = useState(0);
  const [sessionProgress, setSessionProgress] = useState({
    totalCorrect: 0,
    totalAttempted: 0,
    averageTime: 0
  });
  const [mcqSummary, setMcqSummary] = useState<{ strong: string[]; improve: string[] } | null>(null);
  const [genealogyResult, setGenealogyResult] = useState<any>(null);
  const [featureReadiness, setFeatureReadiness] = useState<FeatureReadinessPayload | null>(null);

  const topic = getTopicBySlug(slug);
  const topicTitle = topic?.title;

  useEffect(() => {
    let active = true;
    void fetchFeatureReadiness().then((payload) => {
      if (active && payload) setFeatureReadiness(payload);
    });
    return () => {
      active = false;
    };
  }, []);

  // ── Analytics helper with durable failure detection ──────────────────────
  const logAnalytics = useCallback(async (path: string, body: object, { durable = false }: { durable?: boolean } = {}) => {
    if (!hasAuthSession()) return;
    const session = getAuthSessionVersion();
    const payload = JSON.stringify(body);
    const save = async () => {
      if (session !== getAuthSessionVersion()) return;
      const res = await authorizedFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => null);
      if (!durable || res?.ok || (path === '/api/analytics/code-submit' && res?.status === 409)) return;
      const canRetry = session === getAuthSessionVersion() && (!res || res.status === 503 || res.status === 429);
      toast({
        title: 'Progress save failed',
        description: canRetry ? 'Retry to save this result to your dashboard.' : 'Sign in and try again to save your progress.',
        action: canRetry ? <ToastAction altText="Retry saving progress" onClick={() => void save()}>Retry</ToastAction> : undefined,
        variant: 'destructive',
      });
    };
    await save();
  }, [toast]);

  // Log topic view when loaded and when tab changes
  useEffect(() => {
    if (!topicTitle || !activeTab) return;
    // Immediate visit entry
    logAnalytics('/api/analytics/topic-view', {
      topic_slug: slug || '',
      topic_name: topicTitle,
      tab: activeTab,
      duration_seconds: 1,
    });

    const t = Date.now();
    return () => {
      const elapsed = Math.max(1, Math.round((Date.now() - t) / 1000));
      logAnalytics('/api/analytics/topic-view', {
        topic_slug: slug || '',
        topic_name: topicTitle,
        tab: activeTab,
        duration_seconds: elapsed,
      });
    };
  }, [activeTab, logAnalytics, slug, topicTitle]);

  const normalize = (s: string | undefined | null) => {
    if (!s) return '';
    return s.toString().trim().replace(/\s+/g, ' ').toLowerCase();
  }
  const topicContentUnavailable = Boolean(topicData?.overview && (
    normalize(topicData.overview.what_is_it).includes('currently being preloaded') ||
    normalize(topicData.overview.why_it_matters) === 'check back soon.' ||
    normalize(topicData.overview.core_idea) === 'no description available.' ||
    normalize(topicData.pseudocode).includes('code coming soon')
  ));
  // Effect to load data from backend preloaded endpoints
  useEffect(() => {
    if (!topicTitle) return;

    const controller = new AbortController();
    fetch(`/api/topic/all-content?topic=${encodeURIComponent(topicTitle)}`, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (controller.signal.aborted) return;
        const normalizedMcqs = (data.mcqs || []).map((question: any, index: number) => ({
          ...question,
          id: getStableQuestionId(slug, question.id, index),
          correctOption: resolveCorrectOption(question.options, question.answer),
        }));
        setTopicData(data);
        setMcqs(normalizedMcqs);
        setCodingChallenges(data.coding_problems || []);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        console.error("Error loading preloaded content:", err);
        setContentLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingContent(false);
      });

    return () => controller.abort();
  }, [slug, topicTitle]);

  // Helper to dynamically extract parameter names from the first example input
  const getParamsFromExample = (inputStr: string): string[] => {
    if (!inputStr) return ['nums'];
    const matches = Array.from(inputStr.matchAll(/(\w+)\s*=/g));
    if (matches.length > 0) {
      return matches.map(m => m[1]);
    }
    // Fallback if it is a raw array/value
    return ['nums'];
  };

  // Sync templates on language/problem switch
  useEffect(() => {
    if (codingChallenges.length > 0) {
      let currentIdx = selectedProblemIdx;
      if (currentIdx >= codingChallenges.length) {
        currentIdx = 0;
        setSelectedProblemIdx(0);
      }
      const p = codingChallenges[currentIdx];
      if (!p) return;

      setRevealCodingHint1(false);
      setRevealCodingHint2(false);
      setRevealOptimalSolutions(false);
      setCompilationResult(null);

      // Extract dynamic parameter names (e.g., nums, target)
      const params = getParamsFromExample(p.examples[0]?.input || '');
      const paramStr = params.join(', ');
      const savedDraft = readTopicCodeDraft(slug || topic?.slug || '', String(p.id || currentIdx), selectedLang);
      if (savedDraft !== null) {
        setUserCode(savedDraft);
        return;
      }

      const starterCode = p.starter_code?.[selectedLang];
      if (typeof starterCode === 'string') {
        setUserCode(starterCode);
        return;
      }

      if (selectedLang === 'python') {
        setUserCode(`# Solution for ${p.title}\ndef solve(${paramStr}):\n    # Write your solution here\n    pass`);
      } else if (selectedLang === 'cpp') {
        const cppParams = params.map(param => {
          if (param.toLowerCase().includes('target') || param === 'k' || param === 'val') return `int ${param}`;
          if (param.toLowerCase().includes('head')) return `ListNode* ${param}`;
          return `vector<int>& ${param}`;
        }).join(', ');
        const cppReturnType = p.title.toLowerCase().includes('cycle') ? 'bool' : p.title.toLowerCase().includes('sum') ? 'int' : 'vector<int>';
        setUserCode(`// Solution for ${p.title}\n#include <iostream>\n#include <vector>\nusing namespace std;\n\n${cppReturnType} solve(${cppParams}) {\n    // Write your solution here\n    return ${params[0] || 'nums'};\n}`);
      } else if (selectedLang === 'java') {
        const javaParams = params.map(param => {
          if (param.toLowerCase().includes('target') || param === 'k' || param === 'val') return `int ${param}`;
          if (param.toLowerCase().includes('head')) return `ListNode ${param}`;
          return `int[] ${param}`;
        }).join(', ');
        const javaReturnType = p.title.toLowerCase().includes('cycle') ? 'boolean' : p.title.toLowerCase().includes('sum') ? 'int' : 'int[]';
        setUserCode(`// Solution for ${p.title}\nimport java.util.*;\nclass Solution {\n    public ${javaReturnType} solve(${javaParams}) {\n        // Write your solution here\n        return ${params[0] || 'nums'};\n    }\n}`);
      } else {
        setUserCode(`// Solution for ${p.title}\nfunction solve(${paramStr}) {\n    // Write your solution here\n    return ${params[0] || 'nums'};\n}`);
      }
    }
  }, [selectedProblemIdx, codingChallenges, selectedLang]);

  const handleUserCodeChange = (code: string) => {
    setUserCode(code);
    const challenge = codingChallenges[selectedProblemIdx];
    if (!challenge) return;
    try {
      localStorage.setItem(`learniverse_topic_code:${slug || topic?.slug || ''}:${challenge.id || selectedProblemIdx}:${selectedLang}`, code);
    } catch {
      if (!draftSaveWarningShown.current) {
        draftSaveWarningShown.current = true;
        toast({ title: 'Draft not saved', description: 'Browser storage is unavailable. Keep this page open to preserve your code.', variant: 'destructive' });
      }
    }
  };

  useEffect(() => {
    setStartTime(new Date());
    setShowFeedback(false);
    setFeedbackType(null);
    setHintsUsedForCurrentQuestion(0);
  }, [currentQuestionIndex]);

  useEffect(() => {
    if (userAnswers.length > 0) {
      const totalCorrect = userAnswers.filter((a: UserAnswer) => a.isCorrect).length;
      const totalTime = userAnswers.reduce((sum: number, a: UserAnswer) => sum + a.timeTaken, 0);

      setSessionProgress({
        totalCorrect,
        totalAttempted: userAnswers.length,
        averageTime: Math.round(totalTime / userAnswers.length)
      });
    }
  }, [userAnswers]);

  useEffect(() => {
    if (!mcqs.length) return;

    const allSubmitted = mcqs.every((q) => typeof submittedMCQs[q.id] === 'boolean');
    if (!allSubmitted) {
      setMcqSummary(null);
      return;
    }

    const strong: string[] = [];
    const improve: string[] = [];

    mcqs.forEach((q) => {
      const selected = selectedAnswers[q.id];
      const isCorrect = normalize(selected) === normalize(q.correctOption);
      const concept = q.topic || q.concept || q.category || topic?.title || 'General';

      if (isCorrect) {
        strong.push(concept);
      } else if (selected) {
        improve.push(concept);
      }
    });

    const uniqueStrong = [...new Set(strong)].slice(0, 3);
    const uniqueImprove = [...new Set(improve)].slice(0, 3);

    setMcqSummary({
      strong: uniqueStrong.length ? uniqueStrong : ['You are building strong consistency across this topic.'],
      improve: uniqueImprove.length ? uniqueImprove : ['Keep practicing with a few more examples to build confidence.']
    });
  }, [mcqs, selectedAnswers, submittedMCQs]);

  if (!topic) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-white dark:bg-gray-900 text-center p-4">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-4">Topic Not Found</h1>
        <p className="text-gray-600 dark:text-gray-350 mb-6">The topic you're looking for doesn't exist or has been moved.</p>
        <Button
          variant="default"
          onClick={() => navigate('/topics')}
          className="bg-blue-500 hover:bg-blue-600"
        >
          Browse All Topics
        </Button>
      </div>
    );
  }

  const currentQuestion = topic.questions[currentQuestionIndex];

  const handleNextQuestion = () => {
    if (currentQuestionIndex < topic.questions.length - 1) {
      setCurrentQuestionIndex(prevIndex => prevIndex + 1);
    } else {
      toast({
        title: "Topic Completed!",
        description: `You've completed all questions in this topic. Correct: ${sessionProgress.totalCorrect}/${sessionProgress.totalAttempted}`,
      });
    }
  };

  const _handlePreviousQuestion = () => {
    if (currentQuestionIndex > 0) {
      setCurrentQuestionIndex(prevIndex => prevIndex - 1);
    }
  };

  const analyzeAnswer = (userAnswer: string): boolean => {
    const solution = currentQuestion.solution.toLowerCase();
    const answer = userAnswer.toLowerCase();

    const solutionKeywords = solution.split(/[\s,.;:!?()[\]{}'"]+/).filter(word => word.length > 3);
    const answerKeywords = answer.split(/[\s,.;:!?()[\]{}'"]+/).filter(word => word.length > 3);

    let matchCount = 0;
    for (const keyword of solutionKeywords) {
      if (answerKeywords.includes(keyword)) matchCount++;
    }

    const accuracy = solutionKeywords.length > 0 ? matchCount / solutionKeywords.length : 0;
    return accuracy > 0.4;
  };

  const _handleSubmitAnswer = (answer: string) => {
    const endTime = new Date();
    const timeTaken = startTime ? Math.round((endTime.getTime() - startTime.getTime()) / 1000) : 0;
    const isCorrect = analyzeAnswer(answer);

    const userAnswer: UserAnswer = {
      questionId: currentQuestion.id,
      userAnswer: answer,
      isCorrect,
      timeTaken,
      attemptedAt: new Date(),
      hintsUsed: hintsUsedForCurrentQuestion
    };

    setUserAnswers(prev => [...prev, userAnswer]);
    setFeedbackType(isCorrect ? 'correct' : 'incorrect');
    setShowFeedback(true);

    if (!completedQuestions.includes(currentQuestionIndex + 1)) {
      setCompletedQuestions(prev => [...prev, currentQuestionIndex + 1]);
    }

    toast({
      title: isCorrect ? "Correct!" : "Not quite right",
      description: isCorrect ? "Great job! Your answer is correct." : "Review the feedback to improve your answer.",
      variant: isCorrect ? "default" : "destructive",
    });
  };

  const _handleRequestHint = () => {
    setHintsUsedForCurrentQuestion(prev => prev + 1);
  };

  // Run code via Piston / Judge0 (quick run — evaluates against example test cases)
  const handleRunCode = async () => {
    setRunningCode(true);
    setCompilationResult(null);
    const challenge = codingChallenges[selectedProblemIdx];
    if (!challenge) {
      setRunningCode(false);
      return;
    }
    try {
      const result = await runAndEvaluate(userCode, selectedLang, challenge.examples ?? []);
      setCompilationResult({ ...result, resultKind: 'example_run' });
      if (result.providerError) {
        toast({ title: 'Compiler unavailable', description: result.error, variant: 'destructive' });
        return;
      }
      const allPassed = result.passed_cases !== undefined && result.passed_cases === result.total_cases;
      toast({
        title: allPassed ? '✅ All Example Tests Passed!' : '❌ Some Tests Failed',
        description: result.passed_cases !== undefined
          ? `${result.passed_cases} / ${result.total_cases} test cases passed in ${result.runtime}`
          : 'Check the output console for details.',
        variant: allPassed ? 'default' : 'destructive',
      });
    } catch (err: any) {
      setCompilationResult({ providerError: true, resultKind: 'example_run', error: err?.message ?? 'Compiler service is unavailable. Your draft is saved; retry shortly.' });
      toast({
        title: 'Run Error',
        description: err?.message ?? 'Code execution failed.',
        variant: 'destructive',
      });
    } finally {
      setRunningCode(false);
    }
  };

  // Submit code to grade the catalog examples on the server.
  const handleSubmitCode = async () => {
    setSubmittingCode(true);
    setCompilationResult(null);
    const challenge = codingChallenges[selectedProblemIdx];
    if (!challenge) { setSubmittingCode(false); return; }
    try {
      const problemId = challenge.id || `topic_${slug}_${selectedProblemIdx}`;
      const session = getAuthSessionVersion();
      const resp = await authorizedFetch('/api/code/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemId,
          language: selectedLang,
          code: userCode,
        }),
      });
      const body = await resp.json().catch(() => null);
      if (!resp.ok || !body) {
        const msg = body?.detail || 'Compiler service is unavailable. Your draft is saved; retry shortly.';
        setCompilationResult({ providerError: true, resultKind: 'grading', error: msg });
        toast({ title: 'Compiler unavailable', description: msg, variant: 'destructive' });
        return;
      }

      const passed = Number(body.passed_cases ?? 0);
      const total = Number(body.total_cases ?? 0);
      const allPassed = body.verdict === 'Accepted' || (total > 0 && passed === total);
      setCompilationResult({
        status: allPassed ? 'success' : 'failed',
        passed: allPassed,
        passed_cases: passed,
        total_cases: total,
        runtime: body.runtime || 'N/A',
        resultKind: 'grading',
        results: [{
          testcase: 'Practice examples',
          expected: 'All examples pass',
          actual: `${body.verdict || (allPassed ? 'Accepted' : 'Wrong Answer')} (${passed}/${total})`,
          passed: allPassed,
        }],
      });

      if (body.execution_attempt_id && session === getAuthSessionVersion()) {
        await logAnalytics('/api/analytics/code-submit', {
          problem_id: problemId,
          problem_title: challenge.title || 'Coding Challenge',
          topic_slug: slug || '',
          language: selectedLang,
          code: userCode,
          execution_attempt_id: body.execution_attempt_id,
        }, { durable: true });
      }

      toast({
        title: allPassed ? 'Practice examples passed' : 'Some examples failed',
        description: `${passed} / ${total} test cases passed in ${body.runtime || 'N/A'}`,
        variant: allPassed ? 'default' : 'destructive',
      });
    } catch (err: any) {
      setCompilationResult({ providerError: true, resultKind: 'grading', error: err?.message ?? 'Compiler service is unavailable. Your draft is saved; retry shortly.' });
      toast({
        title: 'Submit Error',
        description: err?.message ?? 'Submission failed.',
        variant: 'destructive',
      });
    } finally {
      setSubmittingCode(false);
    }
  };

  const isCodingTab = activeTab === 'coding';

  return (
    <div className={`bg-[#f8fafc] dark:bg-gray-950 text-gray-900 dark:text-gray-100 ${
      isCodingTab ? 'min-h-screen flex flex-col lg:h-screen lg:overflow-hidden' : 'min-h-screen'
    }`}>
      <Navbar />
      <main className={`transition-all duration-300 ${isCodingTab ? 'pt-16 pb-4 lg:pb-0 flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden' : 'pt-24 pb-16'}`}>
        <div className={`mx-auto h-full ${isCodingTab ? 'w-full max-w-full px-4 lg:px-6 flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden' : 'container px-4 sm:px-6 lg:px-8'}`}>

          {/* Hide Back button on Coding tab */}
          {!isCodingTab && (
            <div className="mb-6">
              <Button
                variant="ghost"
                className="text-gray-650 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                onClick={() => navigate('/topics')}
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Topics
              </Button>
            </div>
          )}

          {/* Hide Header card on Coding tab */}
          {!isCodingTab && (
            <header className="mb-8 p-6 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
              <div className="flex items-center mb-4">
                <div className="flex items-center justify-center w-12 h-12 rounded-full mr-4 bg-purple-100 text-purple-600 dark:bg-purple-900/40 dark:text-purple-400">
                  <Code className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-xs font-mono font-bold tracking-widest uppercase text-blue-600 dark:text-blue-400">{topic.category}</span>
                  <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white leading-tight">{topic.title}</h1>
                </div>
              </div>
              <p className="text-base text-gray-600 dark:text-gray-350 max-w-4xl">{topic.description}</p>
            </header>
          )}

          {/* Feature availability degradation notices (LEV-006) */}
          {activeTab === 'coding' && featureReadiness?.features?.code_execution?.available === false && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
              {featureReadiness.features.code_execution.message}
            </div>
          )}
          {(activeTab === 'socratic' || activeTab === 'overview') && featureReadiness?.features?.ai_tutor?.available === false && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
              {featureReadiness.features.ai_tutor.message}
            </div>
          )}

          {/* Navigation Tabs bar */}
          <div className={`flex flex-col md:flex-row md:items-center md:justify-between border-b border-gray-200 dark:border-gray-800 overflow-x-auto flex-none ${
            isCodingTab ? 'mb-4 pb-2' : 'mb-8'
          }`}>
            <div className="flex space-x-1 sm:space-x-4">
              <button
                onClick={() => setActiveTab('overview')}
                className={`flex items-center space-x-2 pb-4 px-3 border-b-2 text-sm font-semibold transition-all whitespace-nowrap ${activeTab === 'overview'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-300'
                  }`}
              >
                <Book className="w-4 h-4" />
                <span>1. Quick Overview</span>
              </button>
              <button
                onClick={() => setActiveTab('socratic')}
                className={`flex items-center space-x-2 pb-4 px-3 border-b-2 text-sm font-semibold transition-all whitespace-nowrap ${activeTab === 'socratic'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
              >
                <Sparkles className="w-4 h-4" />
                <span>2. AI Chat</span>
              </button>
              <button
                onClick={() => setActiveTab('mcq')}
                className={`flex items-center space-x-2 pb-4 px-3 border-b-2 text-sm font-semibold transition-all whitespace-nowrap ${activeTab === 'mcq'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
              >
                <Award className="w-4 h-4" />
                <span>3. Socratic Practice</span>
              </button>
              <button
                onClick={() => setActiveTab('coding')}
                className={`flex items-center space-x-2 pb-4 px-3 border-b-2 text-sm font-semibold transition-all whitespace-nowrap ${activeTab === 'coding'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
              >
                <Code className="w-4 h-4" />
                <span>4. Coding Challenge</span>
              </button>
            </div>

            {isCodingTab && (
              <Button
                variant="ghost"
                size="sm"
                className="text-gray-650 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white mb-2 md:mb-0 md:mr-2 self-start md:self-auto"
                onClick={() => navigate('/topics')}
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Topics
              </Button>
            )}
          </div>

          {loadingContent ? (
            <div className="flex flex-col items-center justify-center py-24 space-y-4">
              <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
              <p className="text-gray-500 font-medium">Loading Preloaded content...</p>
            </div>
          ) : (
            <div className={isCodingTab ? 'flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden' : ''}>
              {contentLoadError && (
                <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  Topic content could not be loaded. Refresh this page to retry; your locally saved code drafts remain available.
                </div>
              )}
              {/* Tab 1: Quick Overview */}
              {activeTab === 'overview' && topicContentUnavailable && (
                <div role="status" className="mx-auto max-w-4xl rounded-2xl border border-amber-300 bg-amber-50 p-6 text-slate-900 shadow-sm">
                  <h3 className="text-lg font-bold text-amber-950">Learning material is not available yet</h3>
                  <p className="mt-2 text-sm leading-relaxed text-amber-900">There is no overview or worked example published for {topic?.title || 'this topic'} yet. Try the practice tabs when questions are available, or return to Topics and choose another lesson.</p>
                </div>
              )}
              {activeTab === 'overview' && topicData && topicData.overview && !topicContentUnavailable && (
                <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">

                  {/* 60s Summary Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-white dark:bg-gray-900 border p-6 rounded-xl shadow-sm">
                    <div className="space-y-4">
                      <h3 className="text-lg font-bold text-blue-600 dark:text-blue-400">Quick Summary (60s Read)</h3>
                      <ul className="space-y-2.5 text-sm leading-relaxed">
                        <li><strong>What is it?</strong> {topicData.overview.what_is_it}</li>
                        <li><strong>Why does it matter?</strong> {topicData.overview.why_it_matters}</li>
                        <li><strong>Core Idea:</strong> {topicData.overview.core_idea}</li>
                        <li className="flex items-center space-x-4">
                          <span><strong>Time:</strong> <code className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono font-bold text-xs">{topicData.overview.time_complexity}</code></span>
                          <span><strong>Space:</strong> <code className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono font-bold text-xs">{topicData.overview.space_complexity}</code></span>
                        </li>
                      </ul>
                    </div>
                    <div className="space-y-4">
                      <h4 className="font-bold text-xs uppercase tracking-wider text-slate-400">When to Use</h4>
                      <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
                        {topicData.overview.when_to_use.map((item: string, idx: number) => <li key={idx}>{item}</li>)}
                      </ul>
                      <h4 className="font-bold text-xs uppercase tracking-wider text-red-400">Common Mistakes</h4>
                      <ul className="list-disc pl-5 text-xs text-red-600/80 dark:text-red-400/80 space-y-1">
                        {topicData.overview.common_mistakes.map((item: string, idx: number) => <li key={idx}>{item}</li>)}
                      </ul>
                    </div>
                  </div>

                  {/* Pseudocode Container */}
                  <div className="bg-white dark:bg-gray-900 border p-6 rounded-xl shadow-sm space-y-4">
                    <h3 className="text-lg font-bold text-purple-650">Pseudocode</h3>
                    <pre className="p-4 bg-slate-950 text-emerald-400 rounded-lg text-xs overflow-x-auto font-mono leading-relaxed">{topicData.pseudocode}</pre>
                  </div>

                  {/* Real World Usage */}
                  <div className="bg-white dark:bg-gray-900 border p-6 rounded-xl shadow-sm space-y-4">
                    <h3 className="text-lg font-bold">Real World Usage</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {topicData.real_world_usage.slice(0, 5).map((item: any, idx: number) => (
                        <div key={idx} className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-lg border">
                          <h4 className="font-bold text-sm text-blue-600 dark:text-blue-400">{item.use_case}</h4>
                          <p className="text-xs text-slate-500 mt-1">{item.description}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Interview Recognition Guide */}
                  <div className="bg-white dark:bg-gray-900 border p-6 rounded-xl shadow-sm space-y-4">
                    <h3 className="text-lg font-bold">Interview Recognition Guide</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div className="p-4 bg-slate-50 dark:bg-slate-900/40 rounded-lg border space-y-2">
                        <span className="font-bold text-slate-400 uppercase tracking-widest text-[9px]">Keywords</span>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {topicData.recognition_guide.keywords.map((kw: string) => <span key={kw} className="px-2 py-0.5 bg-slate-200 dark:bg-slate-800 rounded">{kw}</span>)}
                        </div>
                      </div>
                      <div className="p-4 bg-slate-50 dark:bg-slate-900/40 rounded-lg border space-y-2">
                        <span className="font-bold text-slate-400 uppercase tracking-widest text-[9px]">Patterns</span>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600">
                          {topicData.recognition_guide.patterns.map((pt: string, i: number) => <li key={i}>{pt}</li>)}
                        </ul>
                      </div>
                      <div className="p-4 bg-slate-50 dark:bg-slate-905/40 dark:bg-slate-950/40 rounded-lg border space-y-2">
                        <span className="font-bold text-slate-400 uppercase tracking-widest text-[9px]">Constraints</span>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600">
                          {topicData.recognition_guide.constraints.map((cn: string, i: number) => <li key={i}>{cn}</li>)}
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: 3-Mode AI Chat */}
              <div hidden={activeTab !== 'socratic'} className="w-full overflow-hidden rounded-xl border bg-white shadow-sm dark:bg-slate-900">
                <ConversationBox
                  key={topic.id || topic.title}
                  sessionTitle={`${topic.title} tutor`}
                  topic={topic}
                  chatMode="socratic"
                  onMessageSent={(role, content, mode) =>
                    logAnalytics('/api/analytics/chat-message', { topic_slug: slug || '', mode, role, content })
                  }
                />
              </div>

              {/* Tab 3: MCQ Challenge */}
              {activeTab === 'mcq' && (
                mcqFinished ? (
                  <MCQSummaryScreen
                    topicTitle={topic.title}
                    questions={mcqs}
                    selectedAnswers={selectedAnswers}
                    timeTakenSeconds={mcqTotalTimeTaken}
                    onRetry={() => {
                      setSelectedAnswers({});
                      setSubmittedMCQs({});
                      setMcqRevealHint({});
                      setMcqScore(0);
                      setMcqSummary(null);
                      setMcqFinished(false);
                      setMcqQuizStartTime(Date.now());
                    }}
                    onProceedToCoding={() => setActiveTab('coding')}
                  />
                ) : (
                  <div className="max-w-3xl mx-auto space-y-6">
                    <div className="bg-blue-50 dark:bg-blue-950/40 p-5 rounded-xl border flex justify-between items-center shadow-sm">
                      <div className="flex items-center space-x-2">
                        <Lightbulb className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                        <span className="font-semibold text-blue-800 dark:text-blue-300">Socratic Practice Quiz ({mcqs.length} Questions)</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-blue-600">Score: {mcqScore} / {mcqs.length}</span>
                        {Object.keys(submittedMCQs).length > 0 && (
                          <Button
                            size="sm"
                            className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm"
                            onClick={() => {
                              setMcqTotalTimeTaken(Math.round((Date.now() - mcqQuizStartTime) / 1000));
                              setMcqFinished(true);
                            }}
                          >
                            Finish Quiz ({Object.keys(submittedMCQs).length}/{mcqs.length}) →
                          </Button>
                        )}
                      </div>
                    </div>

                    {mcqs.length === 0 ? (
                      <div className="text-center py-12 text-slate-500">{contentLoadError ? 'Quiz content is temporarily unavailable. Refresh this page to retry.' : 'This topic has no published quiz questions yet.'}</div>
                    ) : (
                      <>
                        {mcqs.map((q, idx) => {
                          const isSubmitted = submittedMCQs[q.id];
                          const mode = mcqHintMode[q.id] || 'teacher';

                          return (
                            <div key={q.id || idx} className="bg-white dark:bg-slate-900 p-6 rounded-xl border shadow-sm space-y-4">
                              <h4 className="font-bold text-slate-900 dark:text-white text-base">{idx + 1}. {q.question}</h4>
                              {!q.correctOption && (
                                <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                                  This question has no valid answer key and is unavailable for scoring.
                                </p>
                              )}

                            <div className="grid grid-cols-1 gap-3">
                              {q.options.map((option: string) => {
                                const isSelected = selectedAnswers[q.id] === option;
                                const isCorrectOption = normalize(option) === normalize(q.correctOption);

                                let optionStyle = 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40';
                                if (isSelected) {
                                  optionStyle = 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20 text-blue-600 dark:text-blue-400';
                                }
                                if (isSubmitted) {
                                  if (isCorrectOption) {
                                    optionStyle = 'border-green-500 bg-green-50/40 dark:bg-green-950/20 text-green-700 dark:text-green-400 font-semibold';
                                  } else if (isSelected) {
                                    optionStyle = 'border-red-500 bg-red-50/40 dark:bg-red-950/20 text-red-700 dark:text-red-400';
                                  } else {
                                    optionStyle = 'border-slate-200 dark:border-slate-800 opacity-60';
                                  }
                                }

                                return (
                                  <button
                                    key={option}
                                    disabled={isSubmitted}
                                    onClick={() => setSelectedAnswers(prev => ({ ...prev, [q.id]: option }))}
                                    className={`p-3.5 rounded-lg text-left border text-sm transition-all ${optionStyle}`}
                                  >
                                    {option}
                                  </button>
                                );
                              })}
                            </div>

                            <div className="flex items-center space-x-2 text-xs pt-2">
                              <span className="text-slate-600 dark:text-slate-300">Socratic Mode:</span>
                              <button
                                onClick={() => setMcqHintMode(p => ({ ...p, [q.id]: 'teacher' }))}
                                className={`px-3 py-1 rounded-full border ${mode === 'teacher' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}`}
                              >
                                Teacher Mode
                              </button>
                              <button
                                onClick={() => setMcqHintMode(p => ({ ...p, [q.id]: 'peer' }))}
                                className={`px-3 py-1 rounded-full border ${mode === 'peer' ? 'bg-purple-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}`}
                              >
                                Peer Mode
                              </button>
                            </div>

                            <div className="flex space-x-3">
                              {!isSubmitted && (
                                <>
                                  <Button
                                    onClick={() => {
                                      const isCorrect = normalize(selectedAnswers[q.id]) === normalize(q.correctOption);
                                      setSubmittedMCQs(prev => {
                                        const updated = { ...prev, [q.id]: true };
                                        if (Object.keys(updated).length === mcqs.length) {
                                          setTimeout(() => {
                                            setMcqTotalTimeTaken(Math.round((Date.now() - mcqQuizStartTime) / 1000));
                                            setMcqFinished(true);
                                          }, 800);
                                        }
                                        return updated;
                                      });
                                      if (isCorrect) {
                                        setMcqScore(s => s + 1);
                                        setGenealogyResult(null);
                                      } else {
                                        // Fire Wrong-Answer Genealogy
                                        authorizedFetch('/api/genealogy', {
                                          method: 'POST',
                                          headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({ topic: q.topic || topic.title, expected: q.correctOption, actual: selectedAnswers[q.id], student_id: 'anonymous' })
                                        }).then(r => r.ok ? r.json() : null).then(d => { if (d) setGenealogyResult(d); }).catch(() => {});
                                      }
                                      // Log MCQ attempt to analytics
                                      const correctIdx = q.options?.findIndex((o: string) => normalize(o) === normalize(q.correctOption)) ?? -1;
                                      const selectedIdx = q.options?.findIndex((o: string) => o === selectedAnswers[q.id]) ?? -1;
                                      const selAnswer = selectedAnswers[q.id] || '';
                                      const corrAnswer = q.correctOption || (correctIdx >= 0 ? q.options?.[correctIdx] : '');
                                      void logAnalytics('/api/analytics/mcq-attempt', {
                                        topic_slug: slug || '',
                                        question_id: q.id || `q${idx}`,
                                        selected_idx: selectedIdx,
                                        correct_idx: correctIdx,
                                        is_correct: isCorrect,
                                        hint_used: !!mcqRevealHint[q.id],
                                        selected_answer: selAnswer,
                                        correct_answer: corrAnswer,
                                        question_text: q.question || '',
                                        explanation: q.explanation || '',
                                        idempotency_key: `${slug || ''}:${q.id || `q${idx}`}:${mcqQuizStartTime}`,
                                      }, { durable: true });
                                    }}
                                    disabled={!selectedAnswers[q.id] || !q.correctOption}
                                    className="bg-blue-600 text-white"
                                  >
                                    Submit Answer
                                  </Button>
                                  <Button
                                    variant="outline"
                                    onClick={() => setMcqRevealHint(p => ({ ...p, [q.id]: !p[q.id] }))}
                                  >
                                    {mcqRevealHint[q.id] ? 'Hide Hint' : 'Request Hint'}
                                  </Button>
                                </>
                              )}
                            </div>

                            {mcqRevealHint[q.id] && !isSubmitted && (
                              <div className="p-3 bg-amber-50 dark:bg-amber-900 dark:bg-amber-955 dark:bg-amber-950/20 border rounded-lg text-xs">
                                <strong>{mode === 'teacher' ? '👨‍🏫 Teacher Hint:' : '💡 Buddy Hint:'}</strong>{' '}
                                {mode === 'teacher' ? q.hint_teacher : q.hint_peer}
                              </div>
                            )}

                            {isSubmitted && genealogyResult && (
                              <div className="mb-3">
                                <GenealogyCard data={genealogyResult} />
                              </div>
                            )}
                            {isSubmitted && (
                              <div className="p-4 bg-slate-50 dark:bg-slate-900 border rounded-lg text-xs space-y-2">
                                <span className={`font-bold block ${normalize(selectedAnswers[q.id]) === normalize(q.correctOption) ? 'text-green-600' : 'text-red-650'}`}>
                                  {normalize(selectedAnswers[q.id]) === normalize(q.correctOption) ? 'Correct!' : `Incorrect (Correct Answer: ${q.correctOption || 'unavailable'})`}
                                </span>
                                <p><strong>{mode === 'teacher' ? 'Teacher Explanation:' : 'Peer Analogy:'}</strong></p>
                                <p className="text-slate-605">{mode === 'teacher' ? q.explanation_teacher : q.explanation_peer}</p>
                              </div>
                            )}
                          </div>
                          )
                        })}

                        {Object.keys(submittedMCQs).length > 0 && (
                          <div className="flex justify-center pt-4">
                            <Button
                              size="lg"
                              className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-8 shadow-md"
                              onClick={() => {
                                setMcqTotalTimeTaken(Math.round((Date.now() - mcqQuizStartTime) / 1000));
                                setMcqFinished(true);
                              }}
                            >
                              Finish Quiz & View Full Analysis ({Object.keys(submittedMCQs).length}/{mcqs.length} Answered) →
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              )}

              {/* Tab 4: Coding Challenges */}
              {activeTab === 'coding' && (
                <div className="flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden space-y-4 animate-fade-in pb-4">
                  {/* Problem Selection Selector */}
                  <div className="flex border-b border-slate-800 space-x-6 flex-none overflow-x-auto">
                    {codingChallenges.map((challenge, idx) => (
                      <button
                        key={idx}
                        onClick={() => setSelectedProblemIdx(idx)}
                        className={`pb-3 text-sm font-bold transition-all relative ${
                          selectedProblemIdx === idx 
                            ? 'text-blue-400 font-semibold' 
                            : 'text-slate-500 hover:text-slate-350'
                        }`}
                      >
                        {challenge.title}
                        {selectedProblemIdx === idx && (
                          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500 rounded-full" />
                        )}
                      </button>
                    ))}
                  </div>

                  {/* Redesigned Workspace taking remaining height */}
                  <div className="flex-1 lg:min-h-0">
                    {codingChallenges.length > 0 && (
                      <CodingWorkspace
                        challenge={codingChallenges[selectedProblemIdx]}
                        selectedLang={selectedLang}
                        setSelectedLang={setSelectedLang}
                        userCode={userCode}
                        setUserCode={handleUserCodeChange}
                        compilationResult={compilationResult}
                        submittingCode={submittingCode}
                        runningCode={runningCode}
                        handleRunCode={handleRunCode}
                        handleSubmitCode={handleSubmitCode}
                        codingHintMode={codingHintMode}
                        setCodingHintMode={setCodingHintMode}
                        revealCodingHint1={revealCodingHint1}
                        setRevealCodingHint1={setRevealCodingHint1}
                        revealCodingHint2={revealCodingHint2}
                        setRevealCodingHint2={setRevealCodingHint2}
                      />
                    )}
                    {codingChallenges.length === 0 && !contentLoadError && (
                      <p className="py-12 text-center text-slate-500">This topic has no published coding challenges yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

        </div>
      </main>

      {!isCodingTab && <Footer />}
    </div>
  );
};

export default TopicDetailPage;
