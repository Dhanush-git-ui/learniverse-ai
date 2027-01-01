import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Book, Code, Award, MessageSquare, Lightbulb } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { prerequisitesOf, trackPosition } from '@/data/syllabus';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ConversationBox from '@/components/conversation/ConversationBox';
import { getTopicBySlug } from '@/services/TopicService';
import { useToast } from "@/hooks/use-toast";
import CodingWorkspace from '@/components/coding/CodingWork';
import GenealogyCard from '@/components/conversation/GenealogyCard';
import { runAndEvaluate } from '@/services/codeExecutionService';
import { authorizedFetch, getAuthSessionVersion, hasAuthSession } from '@/utils/apiAuth';
import { ensureSignedIn } from '@/utils/signInPrompt';
import { ToastAction } from '@/components/ui/toast';
import MCQSummaryScreen from '@/components/practice/MCQSummaryScreen';
import { getStableQuestionId, resolveCorrectOption } from '@/utils/mcq';
import { fetchFeatureReadiness, type FeatureReadinessPayload } from '@/utils/featureReadiness';
import { recordLessonVisit } from '@/utils/studyPlan';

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
  const [searchParams] = useSearchParams();

  // 1. Declare all Hooks at the very top level
  // ?tab=mcq (or socratic/coding) opens a section directly, e.g. from the Today plan.
  const [activeTab, setActiveTab] = useState<'overview' | 'socratic' | 'mcq' | 'coding'>(() => {
    const tab = searchParams.get('tab');
    return tab === 'socratic' || tab === 'mcq' || tab === 'coding' ? tab : 'overview';
  });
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
  // Feeds the Today plan and the Continue button. Counts only once the lesson has actually loaded.
  useEffect(() => {
    if (!topicData) return;
    recordLessonVisit(slug, activeTab === 'overview' ? 'overview' : activeTab === 'mcq' ? 'practice' : 'other');
  }, [slug, activeTab, topicData]);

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
      <div className="min-h-screen flex flex-col items-center justify-center bg-white text-center p-6">
        <h1 className="font-display text-3xl font-semibold text-ink-950 mb-3">Topic not found</h1>
        <p className="text-ink-600 mb-6">The topic you're looking for doesn't exist or has been moved.</p>
        <Button onClick={() => navigate('/topics')}>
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
    if (!ensureSignedIn(`/topics/${slug}?tab=coding`)) return;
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
        title: allPassed ? 'All Example Tests Passed!' : 'Some Tests Failed',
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
    if (!ensureSignedIn(`/topics/${slug}?tab=coding`)) return;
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

  // Placement lessons (aptitude, SQL, CS fundamentals) are MCQ-only and have no coding challenge.
  const hasCodingTab = topic.category === 'DSA';
  const isCodingTab = hasCodingTab && activeTab === 'coding';

  return (
    <div className={`bg-white text-ink-950 ${
      isCodingTab ? 'min-h-screen flex flex-col lg:h-screen lg:overflow-hidden' : 'min-h-screen'
    }`}>
      <Navbar />
      <main className={`transition-all duration-300 ${isCodingTab ? 'pt-16 pb-4 lg:pb-0 flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden' : 'pt-28 sm:pt-32 pb-20'}`}>
        <div className={`mx-auto h-full ${isCodingTab ? 'w-full max-w-full px-4 sm:px-6 flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden' : 'max-w-[1100px] px-5 sm:px-8'}`}>

          {/* Topic header, hidden on the coding tab to give the editor room. */}
          {!isCodingTab && (
            <header className="mb-8 border-b-2 border-blue-700 pb-6">
              <button
                type="button"
                onClick={() => navigate('/topics')}
                className="press group inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-blue-700"
              >
                <ArrowLeft className="h-4 w-4 transition-transform duration-200 ease-out group-hover:-translate-x-0.5" />
                Contents
              </button>
              <p className="mt-5 font-mono text-xs font-medium text-blue-700">
                Topic {String((trackPosition(topic.slug)?.index ?? 0) + 1).padStart(2, '0')} · {topic.category}
                {prerequisitesOf(topic.slug).length > 0 && <> · builds on {prerequisitesOf(topic.slug).map(s => s.replace(/-/g, ' ')).join(', ')}</>}
              </p>
              <h1 className="mt-2 font-display text-4xl sm:text-6xl font-semibold tracking-[-0.025em] text-ink-950">{topic.title}</h1>
              <p className="mt-4 max-w-3xl text-lg leading-relaxed text-ink-600">{topic.description}</p>
            </header>
          )}

          {/* Feature availability degradation notices (LEV-006) */}
          {activeTab === 'coding' && featureReadiness?.features?.code_execution?.available === false && (
            <div className="mb-3 rounded-md border border-mark-300 bg-mark-50 px-4 py-2 text-xs text-ink-900">
              {featureReadiness.features.code_execution.message}
            </div>
          )}
          {(activeTab === 'socratic' || activeTab === 'overview') && featureReadiness?.features?.ai_tutor?.available === false && (
            <div className="mb-3 rounded-md border border-mark-300 bg-mark-50 px-4 py-2 text-xs text-ink-900">
              {featureReadiness.features.ai_tutor.message}
            </div>
          )}

          {/* Navigation Tabs bar */}
          <div className={`flex flex-col md:flex-row md:items-center md:justify-between border-b border-ink-200 overflow-x-auto flex-none ${
            isCodingTab ? 'mb-3 pt-2' : 'mb-8'
          }`}>
            <div role="tablist" aria-label="Topic sections" className="flex space-x-1 sm:space-x-3">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'overview'}
                onClick={() => setActiveTab('overview')}
                className={`flex items-center space-x-2 min-h-[44px] pb-3.5 px-3 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap ${activeTab === 'overview'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-ink-600 hover:text-ink-950'
                  }`}
              >
                <Book className="w-4 h-4" />
                <span>1. Quick Overview</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'socratic'}
                onClick={() => setActiveTab('socratic')}
                className={`flex items-center space-x-2 min-h-[44px] pb-3.5 px-3 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap ${activeTab === 'socratic'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-ink-600 hover:text-ink-950'
                  }`}
              >
                <MessageSquare className="w-4 h-4" />
                <span>2. AI Chat</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'mcq'}
                onClick={() => setActiveTab('mcq')}
                className={`flex items-center space-x-2 min-h-[44px] pb-3.5 px-3 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap ${activeTab === 'mcq'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-ink-600 hover:text-ink-950'
                  }`}
              >
                <Award className="w-4 h-4" />
                <span>3. Socratic Practice</span>
              </button>
              {hasCodingTab && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'coding'}
                onClick={() => setActiveTab('coding')}
                className={`flex items-center space-x-2 min-h-[44px] pb-3.5 px-3 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap ${activeTab === 'coding'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-ink-600 hover:text-ink-950'
                  }`}
              >
                <Code className="w-4 h-4" />
                <span>4. Coding Challenge</span>
              </button>
              )}
            </div>

            {isCodingTab && (
              <Button
                variant="ghost"
                size="sm"
                className="text-ink-600 hover:text-blue-700 mb-2 md:mb-0 md:mr-2 self-start md:self-auto"
                onClick={() => navigate('/topics')}
              >
                <ArrowLeft className="h-4 w-4 mr-1.5" />
                Back to Topics
              </Button>
            )}
          </div>

          {loadingContent ? (
            <div className="flex flex-col items-center justify-center py-24 space-y-4">
              <div className="w-10 h-10 border-4 border-blue-700 border-t-transparent rounded-full animate-spin" />
              <p className="text-ink-600 font-medium">Loading topic content…</p>
            </div>
          ) : (
            <div className={isCodingTab ? 'flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden' : ''}>
              {contentLoadError && (
                <div role="alert" className="mb-4 rounded-md border border-mark-300 bg-mark-50 px-4 py-3 text-sm text-ink-900">
                  Topic content could not be loaded. Refresh this page to retry; your locally saved code drafts remain available.
                </div>
              )}
              {/* Tab 1: Quick Overview */}
              {activeTab === 'overview' && topicContentUnavailable && (
                <div role="status" className="mx-auto max-w-4xl rounded-lg border border-mark-300 bg-mark-50 p-6 text-ink-950">
                  <h3 className="font-heading text-lg font-semibold text-ink-950">Learning material is not available yet</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-700">There is no overview or worked example published for {topic?.title || 'this topic'} yet. Try the practice tabs when questions are available, or return to Topics and choose another lesson.</p>
                </div>
              )}
              {activeTab === 'overview' && topicData && topicData.overview && !topicContentUnavailable && (
                <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">

                  {/* 60s Summary Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-white border border-ink-200 p-6 rounded-lg">
                    <div className="space-y-4">
                      <h3 className="font-heading text-lg font-semibold text-blue-700">Quick Summary (60s Read)</h3>
                      <ul className="space-y-2.5 text-sm leading-relaxed text-ink-800">
                        <li><strong className="text-ink-950">What is it?</strong> {topicData.overview.what_is_it}</li>
                        <li><strong className="text-ink-950">Why does it matter?</strong> {topicData.overview.why_it_matters}</li>
                        <li><strong className="text-ink-950">Core idea:</strong> {topicData.overview.core_idea}</li>
                        {topicData.overview.time_complexity && (
                        <li className="flex flex-wrap items-center gap-4 pt-1">
                          <span><strong className="text-ink-950">Time:</strong> <code className="px-2 py-0.5 bg-paper-card border border-ink-200 rounded font-mono font-semibold text-xs text-blue-700">{topicData.overview.time_complexity}</code></span>
                          <span><strong className="text-ink-950">Space:</strong> <code className="px-2 py-0.5 bg-paper-card border border-ink-200 rounded font-mono font-semibold text-xs text-blue-700">{topicData.overview.space_complexity}</code></span>
                        </li>
                        )}
                      </ul>
                    </div>
                    <div className="space-y-4 md:border-l md:border-ink-200 md:pl-6">
                      <div>
                        <h4 className="font-heading text-sm font-semibold text-ink-900">When to use</h4>
                        <ul className="mt-2 list-disc pl-5 text-sm text-ink-700 space-y-1">
                          {topicData.overview.when_to_use.map((item: string, idx: number) => <li key={idx}>{item}</li>)}
                        </ul>
                      </div>
                      <div>
                        <h4 className="font-heading text-sm font-semibold text-redpen-700">Common mistakes</h4>
                        <ul className="mt-2 list-disc pl-5 text-sm text-redpen-800 space-y-1">
                          {topicData.overview.common_mistakes.map((item: string, idx: number) => <li key={idx}>{item}</li>)}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Key facts (placement lessons) */}
                  {Array.isArray(topicData.overview.key_facts) && topicData.overview.key_facts.length > 0 && (
                    <div className="bg-white border border-ink-200 p-6 rounded-lg space-y-3">
                      <h3 className="font-heading text-lg font-semibold text-ink-950">Key facts</h3>
                      <ul className="list-disc pl-5 text-sm leading-relaxed text-ink-800 space-y-1.5">
                        {topicData.overview.key_facts.map((fact: string, idx: number) => <li key={idx}>{fact}</li>)}
                      </ul>
                    </div>
                  )}

                  {/* Pseudocode (DSA) or worked examples (placement lessons) */}
                  {(topicData.worked_example || topicData.pseudocode) && (
                  <div className="bg-white border border-ink-200 p-6 rounded-lg space-y-3">
                    <h3 className="font-heading text-lg font-semibold text-ink-950">{topicData.worked_example ? 'Worked examples' : 'Pseudocode'}</h3>
                    <pre className="p-4 bg-[#0B1736] text-blue-50 border border-blue-900 rounded-md text-xs overflow-x-auto whitespace-pre-wrap font-mono leading-relaxed">{topicData.worked_example || topicData.pseudocode}</pre>
                  </div>
                  )}

                  {/* Real World Usage */}
                  <div className="bg-white border border-ink-200 p-6 rounded-lg space-y-4">
                    <h3 className="font-heading text-lg font-semibold text-ink-950">Real World Usage</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {topicData.real_world_usage.slice(0, 5).map((item: any, idx: number) => (
                        <div key={idx} className="bg-paper-card p-4 rounded-md border border-ink-200">
                          <h4 className="font-heading font-semibold text-sm text-blue-700">{item.use_case}</h4>
                          <p className="text-xs text-ink-600 mt-1.5 leading-relaxed">{item.description}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Interview Recognition Guide */}
                  <div className="bg-white border border-ink-200 p-6 rounded-lg space-y-4">
                    <h3 className="font-heading text-lg font-semibold text-ink-950">Interview Recognition Guide</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div className="p-4 bg-paper-card rounded-md border border-ink-200 space-y-2">
                        <span className="font-semibold text-ink-800 block">Keywords</span>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {topicData.recognition_guide.keywords.map((kw: string) => <span key={kw} className="px-2 py-0.5 bg-white border border-ink-200 text-ink-800 rounded font-mono">{kw}</span>)}
                        </div>
                      </div>
                      <div className="p-4 bg-paper-card rounded-md border border-ink-200 space-y-2">
                        <span className="font-semibold text-ink-800 block">Patterns</span>
                        <ul className="list-disc pl-4 space-y-1 text-ink-700">
                          {topicData.recognition_guide.patterns.map((pt: string, i: number) => <li key={i}>{pt}</li>)}
                        </ul>
                      </div>
                      <div className="p-4 bg-paper-card rounded-md border border-ink-200 space-y-2">
                        <span className="font-semibold text-ink-800 block">Constraints</span>
                        <ul className="list-disc pl-4 space-y-1 text-ink-700">
                          {topicData.recognition_guide.constraints.map((cn: string, i: number) => <li key={i}>{cn}</li>)}
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: 3-Mode AI Chat */}
              <div hidden={activeTab !== 'socratic'} className="w-full max-w-4xl mx-auto">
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
                    onProceedToCoding={hasCodingTab ? () => setActiveTab('coding') : undefined}
                  />
                ) : (
                  <div className="max-w-3xl mx-auto space-y-6">
                    <div className="bg-paper-card p-5 rounded-lg border border-blue-200 flex flex-wrap justify-between items-center gap-3">
                      <div className="flex items-center space-x-2">
                        <Lightbulb className="w-5 h-5 text-blue-700" aria-hidden="true" />
                        <span className="font-heading font-semibold text-ink-950">Socratic Practice Quiz ({mcqs.length} Questions)</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-semibold text-blue-700 tabular">Score: {mcqScore} / {mcqs.length}</span>
                        {Object.keys(submittedMCQs).length > 0 && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setMcqTotalTimeTaken(Math.round((Date.now() - mcqQuizStartTime) / 1000));
                              setMcqFinished(true);
                            }}
                          >
                            Finish Quiz ({Object.keys(submittedMCQs).length}/{mcqs.length})
                          </Button>
                        )}
                      </div>
                    </div>

                    {mcqs.length === 0 ? (
                      <div className="text-center py-12 text-ink-600">{contentLoadError ? 'Quiz content is temporarily unavailable. Refresh this page to retry.' : 'This topic has no published quiz questions yet.'}</div>
                    ) : (
                      <>
                        {mcqs.map((q, idx) => {
                          const isSubmitted = submittedMCQs[q.id];
                          const mode = mcqHintMode[q.id] || 'teacher';

                          return (
                            <div key={q.id || idx} className="bg-white p-6 rounded-lg border border-ink-200 space-y-4">
                              <h4 className="font-heading font-semibold text-ink-950 text-base">{idx + 1}. {q.question}</h4>
                              {!q.correctOption && (
                                <p role="alert" className="rounded-md border border-mark-300 bg-mark-50 px-3 py-2 text-xs text-ink-900">
                                  This question has no valid answer key and is unavailable for scoring.
                                </p>
                              )}

                            <div className="grid grid-cols-1 gap-2.5">
                              {q.options.map((option: string) => {
                                const isSelected = selectedAnswers[q.id] === option;
                                const isCorrectOption = normalize(option) === normalize(q.correctOption);

                                let optionStyle = 'border-ink-200 bg-white text-ink-900 hover:bg-paper-card hover:border-blue-300';
                                if (isSelected) {
                                  optionStyle = 'border-blue-700 bg-blue-50 text-blue-900 font-medium';
                                }
                                if (isSubmitted) {
                                  if (isCorrectOption) {
                                    optionStyle = 'border-tick-600 bg-tick-50 text-tick-800 font-semibold';
                                  } else if (isSelected) {
                                    optionStyle = 'border-redpen-600 bg-redpen-50 text-redpen-800';
                                  } else {
                                    optionStyle = 'border-ink-200 text-ink-500 opacity-70';
                                  }
                                }

                                return (
                                  <button
                                    key={option}
                                    type="button"
                                    disabled={isSubmitted}
                                    onClick={() => {
                                      if (!ensureSignedIn(`/topics/${slug}?tab=mcq`)) return;
                                      setSelectedAnswers(prev => ({ ...prev, [q.id]: option }));
                                    }}
                                    className={`min-h-[44px] px-4 py-3 rounded-md text-left border text-sm transition-colors ${optionStyle}`}
                                  >
                                    {option}
                                  </button>
                                );
                              })}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs pt-2">
                              <span className="text-ink-600 font-medium">Socratic mode:</span>
                              <button
                                type="button"
                                onClick={() => setMcqHintMode(p => ({ ...p, [q.id]: 'teacher' }))}
                                className={`px-3 py-1.5 rounded-full border font-medium transition-colors ${mode === 'teacher' ? 'border-blue-700 bg-blue-700 text-white' : 'border-ink-300 bg-white text-ink-700 hover:bg-paper-card'}`}
                              >
                                Teacher Mode
                              </button>
                              <button
                                type="button"
                                onClick={() => setMcqHintMode(p => ({ ...p, [q.id]: 'peer' }))}
                                className={`px-3 py-1.5 rounded-full border font-medium transition-colors ${mode === 'peer' ? 'border-blue-700 bg-blue-700 text-white' : 'border-ink-300 bg-white text-ink-700 hover:bg-paper-card'}`}
                              >
                                Peer Mode
                              </button>
                            </div>

                            <div className="flex flex-wrap gap-3">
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
                              <div className="p-3 bg-mark-50 border border-mark-300 rounded-md text-xs text-ink-900">
                                <strong>{mode === 'teacher' ? 'Teacher Hint:' : 'Buddy Hint:'}</strong>{' '}
                                {mode === 'teacher' ? q.hint_teacher : q.hint_peer}
                              </div>
                            )}

                            {isSubmitted && genealogyResult && (
                              <div className="mb-3">
                                <GenealogyCard data={genealogyResult} />
                              </div>
                            )}
                            {isSubmitted && (
                              <div className="p-4 bg-paper-card border border-ink-200 rounded-md text-xs space-y-2">
                                <span className={`font-semibold block ${normalize(selectedAnswers[q.id]) === normalize(q.correctOption) ? 'text-tick-700' : 'text-redpen-700'}`}>
                                  {normalize(selectedAnswers[q.id]) === normalize(q.correctOption) ? 'Correct!' : `Incorrect (Correct Answer: ${q.correctOption || 'unavailable'})`}
                                </span>
                                <p className="text-ink-900"><strong>{mode === 'teacher' ? 'Teacher Explanation:' : 'Peer Analogy:'}</strong></p>
                                <p className="text-ink-700 leading-relaxed">{mode === 'teacher' ? q.explanation_teacher : q.explanation_peer}</p>
                              </div>
                            )}
                          </div>
                          )
                        })}

                        {Object.keys(submittedMCQs).length > 0 && (
                          <div className="flex justify-center pt-4">
                            <Button
                              size="lg"
                              onClick={() => {
                                setMcqTotalTimeTaken(Math.round((Date.now() - mcqQuizStartTime) / 1000));
                                setMcqFinished(true);
                              }}
                            >
                              Finish Quiz & View Full Analysis ({Object.keys(submittedMCQs).length}/{mcqs.length} Answered)
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              )}

              {/* Tab 4: Coding Challenges */}
              {isCodingTab && (
                <div className="flex-1 flex flex-col lg:min-h-0 lg:overflow-hidden space-y-4 animate-fade-in pb-4">
                  {/* Problem Selection Selector */}
                  <div className="flex border-b border-ink-200 space-x-6 flex-none overflow-x-auto">
                    {codingChallenges.map((challenge, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setSelectedProblemIdx(idx)}
                        className={`pb-3 text-sm font-semibold transition-colors relative whitespace-nowrap ${
                          selectedProblemIdx === idx
                            ? 'text-blue-700'
                            : 'text-ink-600 hover:text-ink-950'
                        }`}
                      >
                        {challenge.title}
                        {selectedProblemIdx === idx && (
                          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-700" />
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
                      <p className="py-12 text-center text-ink-600">This topic has no published coding challenges yet.</p>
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
