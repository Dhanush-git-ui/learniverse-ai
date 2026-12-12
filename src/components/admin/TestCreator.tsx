import React, { useState, useMemo, useEffect } from 'react';
import { 
  ArrowLeft, 
  ArrowRight, 
  Check, 
  Plus, 
  Search, 
  Clock, 
  ShieldCheck, 
  Award, 
  Trash2, 
  Copy, 
  CheckCircle2, 
  FileText, 
  Layers, 
  X, 
  ChevronDown, 
  ChevronUp, 
  Zap, 
  AlertCircle,
  HelpCircle
} from 'lucide-react';
import { AdminAssessment, AssessmentSection, QuestionItem } from '../../types/adminAssessment';
import { createQuestion, getAdminQuestionPage, reviewQuestion } from '../../services/adminQuestionBankService';
import { trainerTestLink } from '../../utils/trainerTestLink';
import { CustomQuestionUpload } from './CustomQuestionUpload';

interface TestCreatorProps {
  onBack: () => void;
  onSave: (assessment: AdminAssessment, status: 'Draft' | 'In Progress') => Promise<boolean>;
  onUploadedTestCreated?: () => void;
  editingAssessment?: AdminAssessment | null;
  authorName?: string;
}

const TEMPLATE_PRESETS = [
  { title: 'Full Stack Developer Screening', role: 'Full Stack', duration: 60, topic: 'All' },
  { title: 'Frontend React & JavaScript Assessment', role: 'Frontend', duration: 45, topic: 'Javascript' },
  { title: 'Backend Python & REST APIs Challenge', role: 'Backend', duration: 45, topic: 'Python' },
  { title: 'Java & Object Oriented Programming Test', role: 'Java', duration: 45, topic: 'Java' },
  { title: 'Data Structures & Algorithms Screening', role: 'DSA', duration: 60, topic: 'DSA' },
  { title: 'Database Query & SQL Mastery', role: 'SQL', duration: 30, topic: 'SQL' },
  { title: 'Core Computer Science Fundamentals', role: 'Core CS', duration: 40, topic: 'CS Fundamentals' },
];

const TOPIC_CHIPS = [
  'All',
  'DSA',
  'Python',
  'Javascript',
  'Java',
  'SQL',
  'CS Fundamentals',
  'React',
  'HTML and CSS',
];

export const TestCreator: React.FC<TestCreatorProps> = ({
  onBack,
  onSave,
  onUploadedTestCreated,
  editingAssessment,
  authorName = 'Learniverse Admin',
}) => {
  // Current Wizard Step: 1 = Details, 2 = Questions, 3 = Review & Publish
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1);
  const [showWorkbookUpload, setShowWorkbookUpload] = useState(false);

  // STEP 1 STATE: Details
  const [title, setTitle] = useState(editingAssessment?.title || '');
  const [roleName, setRoleName] = useState(editingAssessment?.roleName || 'Full Stack');
  const [duration, setDuration] = useState<number>(editingAssessment?.totalTime || 45);
  const [passingPercentage, setPassingPercentage] = useState<number>(60);
  const [instructions, setInstructions] = useState(
    'Please complete all questions within the allocated time. Once you submit, your score and evaluation will be recorded.'
  );
  const [enableProctoring, setEnableProctoring] = useState(true);
  const [fullScreenLock, setFullScreenLock] = useState(true);

  // STEP 2 STATE: Question Pool & Selection
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>(() => {
    if (editingAssessment?.sections?.length) {
      return editingAssessment.sections.flatMap(s => s.selectedQuestionIds || []);
    }
    return [];
  });

  const [questionSearch, setQuestionSearch] = useState('');
  const [selectedTopic, setSelectedTopic] = useState('All');
  const [selectedDifficulty, setSelectedDifficulty] = useState<'All' | 'Easy' | 'Medium' | 'Hard'>('All');
  const [showSelectedDrawer, setShowSelectedDrawer] = useState(false);
  const [isAddCustomModalOpen, setIsAddCustomModalOpen] = useState(false);

  // Approved questions from the server.
  const [dbQuestions, setDbQuestions] = useState<QuestionItem[]>([]);
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);
  const [questionBankError, setQuestionBankError] = useState('');

  const [approvedCustomQuestions, setApprovedCustomQuestions] = useState<QuestionItem[]>([]);
  const [createdQuestion, setCreatedQuestion] = useState<QuestionItem | null>(null);
  const [customQuestionSaving, setCustomQuestionSaving] = useState(false);
  const [customQuestionError, setCustomQuestionError] = useState('');
  const [reviewEvidence, setReviewEvidence] = useState('');

  // New Custom Question form fields
  const [newQPrompt, setNewQPrompt] = useState('');
  const [newQTopic, setNewQTopic] = useState('DSA');
  const [newQDifficulty, setNewQDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [newQOptions, setNewQOptions] = useState(['', '', '', '']);
  const [newQCorrect, setNewQCorrect] = useState('A');
  const [newQExplanation, setNewQExplanation] = useState('');

  // STEP 3 STATE: Review & Publish
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [detailsError, setDetailsError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const [assessmentId] = useState<string>(
    () => editingAssessment?.id || `drive-${Date.now().toString(36)}`
  );

  const shareableUrl = new URL(trainerTestLink(assessmentId), window.location.origin).href;

  // Fetch approved questions from database on mount
  useEffect(() => {
    let cancelled = false;
    setIsLoadingQuestions(true);
    getAdminQuestionPage({ status: 'Approved', page: 1, pageSize: 100 })
      .then(async (firstPage) => {
        const allQuestions = [...firstPage.items];
        for (let page = 2; page <= firstPage.pages && !cancelled; page += 1) {
          const nextPage = await getAdminQuestionPage({ status: 'Approved', page, pageSize: 100 });
          allQuestions.push(...nextPage.items);
        }
        if (!cancelled) {
          setDbQuestions(allQuestions);
          setQuestionBankError('');
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setQuestionBankError(error instanceof Error ? error.message : 'The approved question bank could not be loaded.');
      })
      .finally(() => {
        if (!cancelled) setIsLoadingQuestions(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const masterQuestionPool = useMemo(() => {
    const approved = new Map(dbQuestions.map(question => [question.id, question]));
    approvedCustomQuestions.forEach(question => approved.set(question.id, question));
    return Array.from(approved.values());
  }, [dbQuestions, approvedCustomQuestions]);

  // Filtered questions based on search, topic chip, difficulty
  const filteredQuestions = useMemo(() => {
    return masterQuestionPool.filter(q => {
      const matchSearch =
        !questionSearch ||
        q.prompt.toLowerCase().includes(questionSearch.toLowerCase()) ||
        q.topic.toLowerCase().includes(questionSearch.toLowerCase()) ||
        (q.tags && q.tags.toLowerCase().includes(questionSearch.toLowerCase()));

      const matchTopic =
        selectedTopic === 'All' ||
        q.topic.toLowerCase().includes(selectedTopic.toLowerCase());

      const matchDifficulty =
        selectedDifficulty === 'All' ||
        q.difficulty.toLowerCase() === selectedDifficulty.toLowerCase();

      return matchSearch && matchTopic && matchDifficulty;
    });
  }, [masterQuestionPool, questionSearch, selectedTopic, selectedDifficulty]);

  // Map of selected Question Items
  const selectedQuestions = useMemo(() => {
    const selectedSet = new Set(selectedQuestionIds);
    return masterQuestionPool.filter(q => selectedSet.has(q.id));
  }, [masterQuestionPool, selectedQuestionIds]);
  const hasUnavailableSelections = selectedQuestions.length !== selectedQuestionIds.length;

  const totalScore = selectedQuestions.length; // 1 point per question by default

  // Toggle question selection
  const handleToggleQuestion = (id: string) => {
    setSelectedQuestionIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // 1-Click Auto Select questions
  const handleAutoSelect = (count: number) => {
    // Prefer matching current topic if set, otherwise from all pool
    const candidates = filteredQuestions.length >= count ? filteredQuestions : masterQuestionPool;
    const shuffled = [...candidates].sort(() => 0.5 - Math.random());
    const picked = shuffled.slice(0, count).map(q => q.id);
    setSelectedQuestionIds(Array.from(new Set([...selectedQuestionIds, ...picked])));
  };

  const closeCustomQuestion = () => {
    setIsAddCustomModalOpen(false);
    setCreatedQuestion(null);
    setCustomQuestionError('');
    setReviewEvidence('');
    setNewQPrompt('');
    setNewQOptions(['', '', '', '']);
    setNewQCorrect('A');
    setNewQExplanation('');
  };

  const handleSaveCustomQuestion = async () => {
    const filledOptions = newQOptions
      .map((text, index) => ({ text: text.trim(), letter: String.fromCharCode(65 + index) }))
      .filter(option => option.text);
    const answerIndex = filledOptions.findIndex(option => option.letter === newQCorrect);
    if (filledOptions.length < 2 || answerIndex < 0) {
      setCustomQuestionError('Enter at least two options and select a correct answer with text.');
      return;
    }

    setCustomQuestionSaving(true);
    setCustomQuestionError('');
    const options = filledOptions.map(option => option.text);
    const correctOption = String.fromCharCode(65 + answerIndex);
    try {
      const saved = await createQuestion({
        question: newQPrompt.trim(),
        topic: newQTopic,
        difficulty: newQDifficulty,
        options,
        correct_option: correctOption,
        explanation: newQExplanation.trim(),
      });
      setCreatedQuestion({
        id: saved.id,
        prompt: saved.question,
        topic: newQTopic,
        subTopic: 'General',
        difficulty: newQDifficulty,
        tags: 'CUSTOM',
        options,
        correctAnswer: correctOption,
        explanation: newQExplanation.trim(),
        library: 'Learniverse Question Bank',
        reviewStatus: saved.status,
      });
    } catch (error) {
      setCustomQuestionError(error instanceof Error ? error.message : 'Could not save the question.');
    } finally {
      setCustomQuestionSaving(false);
    }
  };

  const handleApproveCustomQuestion = async () => {
    if (!createdQuestion || reviewEvidence.trim().length < 20) return;
    setCustomQuestionSaving(true);
    setCustomQuestionError('');
    try {
      const review = await reviewQuestion(
        createdQuestion.id, 'Approved', 'Approved during test creation.', reviewEvidence.trim(),
      );
      if (review.review_status !== 'Approved') throw new Error('The question is still awaiting approval.');
      setApprovedCustomQuestions(current => [{ ...createdQuestion, reviewStatus: 'Approved' }, ...current]);
      setSelectedQuestionIds(current => [createdQuestion.id, ...current]);
      closeCustomQuestion();
    } catch (error) {
      setCustomQuestionError(error instanceof Error ? error.message : 'Could not approve the question.');
    } finally {
      setCustomQuestionSaving(false);
    }
  };

  // Copy candidate link
  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareableUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Build final AdminAssessment object
  const buildAssessment = (status: 'Draft' | 'In Progress'): AdminAssessment => {
    const section: AssessmentSection = {
      id: `sec-${assessmentId}`,
      name: `${roleName} Technical Section`,
      type: 'MCQ',
      timeLimit: duration,
      questionsCount: selectedQuestions.length,
      score: totalScore,
      selectedQuestionIds,
      questionBreakdown: [
        {
          id: `qb-${assessmentId}`,
          topic: roleName || 'General',
          subTopic: 'Assessment',
          difficulty: 'Medium',
          tags: 'ASSESSMENT',
          count: selectedQuestions.length,
        },
      ],
    };

    return {
      id: assessmentId,
      title: title.trim() || `${roleName} Assessment`,
      roleName: roleName.trim(),
      publishedOn:
        new Date().toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        }) + ', ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      startTime:
        new Date().toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        }) + ', Now',
      endTime:
        new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        }) + ', 11:59 PM',
      totalScore,
      totalTime: duration,
      status,
      sections: [section],
      createdBy: authorName,
    };
  };

  // Handle final save or publish
  const handleExecuteSave = async (status: 'Draft' | 'In Progress') => {
    if (!title.trim()) {
      setCurrentStep(1);
      setSaveError('Please provide an assessment title before saving.');
      return;
    }
    if (selectedQuestionIds.length === 0) {
      setCurrentStep(2);
      setSaveError('Please select at least 1 question for your assessment.');
      return;
    }
    if (hasUnavailableSelections) {
      setCurrentStep(2);
      setSaveError('Resolve unavailable question selections before saving.');
      return;
    }
    if (status === 'In Progress') {
      const unsupportedQuestion = selectedQuestions.find((question) => {
        const type = question.questionType?.toLowerCase();
        return type && !['mcq', 'multiple_choice', 'multiple-choice'].includes(type);
      });
      if (unsupportedQuestion) {
        setCurrentStep(2);
        setSaveError('Published assessments currently support multiple-choice questions only. Remove coding or scenario questions before publishing.');
        return;
      }
      if (selectedQuestions.some(question => !question.correctAnswer?.trim())) {
        setCurrentStep(2);
        setSaveError('Every published question needs a verified answer key. Remove questions without one before publishing.');
        return;
      }
    }

    setIsSaving(true);
    setSaveError('');
    try {
      const assessmentToSave = buildAssessment(status);
      const success = await onSave(assessmentToSave, status);
      if (!success) {
        setSaveError('Could not save the assessment to the database. Please try again.');
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save assessment.');
    } finally {
      setIsSaving(false);
    }
  };

  const continueToQuestions = () => {
    if (title.trim().length < 3) {
      setDetailsError('Enter a test title with at least 3 characters.');
      return;
    }
    setDetailsError('');
    setSaveError('');
    setCurrentStep(2);
  };

  if (showWorkbookUpload) {
    return <CustomQuestionUpload initialTitle={title} onBack={() => setShowWorkbookUpload(false)}
      onCreated={onUploadedTestCreated ?? onBack} />;
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 pb-24 animate-fade-in text-ink-950">
      {/* Top Header & Navigation Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-ink-200">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-md border border-ink-200 text-ink-600 hover:text-ink-950 hover:bg-paper-card transition-colors cursor-pointer"
            title="Cancel & Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink-950 tracking-tight flex flex-wrap items-center gap-2.5">
              <span>{editingAssessment ? 'Edit Assessment' : 'Create New Assessment'}</span>
              <span className="px-2.5 py-0.5 rounded-md text-xs font-semibold font-sans bg-blue-50 text-blue-700 border border-blue-200 tabular-nums">
                Step {currentStep} of 3
              </span>
            </h1>
            <p className="text-xs text-ink-600 mt-1">
              {currentStep === 1
                ? 'Configure test title, duration, role, and integrity rules'
                : currentStep === 2
                ? 'Pick questions from the verified question bank or auto-generate'
                : 'Review candidate experience, copy test link, and publish'}
            </p>
          </div>
        </div>

        {/* Step Progress Pills */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setCurrentStep(1)}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              currentStep === 1
                ? 'bg-blue-700 text-white'
                : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
            }`}
          >
            <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] tabular-nums ${currentStep === 1 ? 'bg-white/20 text-white' : 'bg-white border border-ink-200 text-ink-700'}`}>1</span>
            <span>Details</span>
          </button>
          <span className="text-ink-400">→</span>
          <button
            type="button"
            onClick={continueToQuestions}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              currentStep === 2
                ? 'bg-blue-700 text-white'
                : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
            }`}
          >
            <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] tabular-nums ${currentStep === 2 ? 'bg-white/20 text-white' : 'bg-white border border-ink-200 text-ink-700'}`}>2</span>
            <span className="tabular-nums">Questions ({selectedQuestionIds.length})</span>
          </button>
          <span className="text-ink-400">→</span>
          <button
            type="button"
            onClick={() => {
              if (!title.trim() || selectedQuestionIds.length === 0) {
                setSaveError('Select at least 1 question before reviewing.');
                return;
              }
              setSaveError('');
              setCurrentStep(3);
            }}
            className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              currentStep === 3
                ? 'bg-blue-700 text-white'
                : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
            }`}
          >
            <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] tabular-nums ${currentStep === 3 ? 'bg-white/20 text-white' : 'bg-white border border-ink-200 text-ink-700'}`}>3</span>
            <span>Review & Publish</span>
          </button>
        </div>
      </div>

      {/* Global Error Banner if any */}
      {saveError && (
        <div className="mt-4 p-3.5 bg-redpen-50 border border-redpen-200 rounded-md text-redpen-800 text-xs font-medium flex items-center justify-between gap-2 animate-fade-in">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-redpen-600 shrink-0" />
            <span>{saveError}</span>
          </div>
          <button type="button" onClick={() => setSaveError('')} className="text-redpen-600 hover:text-redpen-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =========================================================================
          STEP 1: TEST DETAILS & CONFIGURATION
      ========================================================================= */}
      {currentStep === 1 && (
        <div className="mt-8 space-y-6 animate-fade-in">
          {/* Quick Preset Templates Section */}
          <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-5">
            <div className="flex items-center gap-2 mb-3">
              <Layers className="w-4 h-4 text-blue-700" />
              <h2 className="font-heading text-sm font-semibold text-ink-950">
                Quick Template Presets (Click to autofill)
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              {TEMPLATE_PRESETS.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  onClick={() => {
                    setTitle(preset.title);
                    setDetailsError('');
                    setRoleName(preset.role);
                    setDuration(preset.duration);
                    if (preset.topic !== 'All') {
                      setSelectedTopic(preset.topic);
                    }
                  }}
                  className="px-3 py-1.5 bg-white hover:bg-blue-700 hover:text-white text-ink-800 text-xs font-medium rounded-md border border-ink-200 hover:border-blue-700 transition-colors cursor-pointer"
                >
                  {preset.title}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Left Card: Basic Test Metadata */}
            <div className="bg-white border border-ink-200 rounded-lg p-6 space-y-5">
              <h3 className="font-heading text-base font-semibold text-ink-950 flex items-center gap-2 border-b border-ink-100 pb-3">
                <FileText className="w-4 h-4 text-blue-700" />
                <span>Assessment Details</span>
              </h3>

              <div>
                <label className="block text-xs font-semibold text-ink-800 mb-1.5">
                  Assessment Title <span className="text-redpen-600">*</span>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (detailsError) setDetailsError('');
                  }}
                  placeholder="e.g. Senior Full Stack Engineer Screening"
                  className="w-full px-3.5 py-2.5 bg-white border border-ink-200 rounded-md text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-800 mb-1.5">
                  Target Role / Domain
                </label>
                <input
                  type="text"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="e.g. Full Stack Developer, Data Engineer"
                  className="w-full px-3.5 py-2.5 bg-white border border-ink-200 rounded-md text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-800 mb-1.5">
                  Candidate Instructions & Overview
                </label>
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Enter guidelines for candidates before they begin..."
                  className="w-full px-3.5 py-2.5 bg-white border border-ink-200 rounded-md text-xs text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors font-medium leading-relaxed"
                />
              </div>
            </div>

            {/* Right Card: Time, Passing Criteria & Integrity */}
            <div className="bg-white border border-ink-200 rounded-lg p-6 space-y-5">
              <h3 className="font-heading text-base font-semibold text-ink-950 flex items-center gap-2 border-b border-ink-100 pb-3">
                <Clock className="w-4 h-4 text-blue-700" />
                <span>Duration, Scoring & Integrity</span>
              </h3>

              {/* Duration Presets */}
              <div>
                <label className="block text-xs font-semibold text-ink-800 mb-1.5">
                  Duration (Minutes): <span className="text-blue-700 tabular-nums">{duration} mins</span>
                </label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {[15, 30, 45, 60, 90, 120].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setDuration(mins)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                        duration === mins
                          ? 'bg-blue-700 text-white'
                          : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
                      }`}
                    >
                      {mins} mins
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value) || 30)}
                  className="w-32 px-3 py-1.5 bg-white border border-ink-200 rounded-md text-xs font-semibold text-ink-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {/* Passing Percentage */}
              <div>
                <label className="block text-xs font-semibold text-ink-800 mb-1.5">
                  Minimum Passing Score: <span className="text-blue-700 tabular-nums">{passingPercentage}%</span>
                </label>
                <input
                  type="range"
                  min={40}
                  max={90}
                  step={5}
                  value={passingPercentage}
                  onChange={(e) => setPassingPercentage(Number(e.target.value))}
                  className="w-full accent-blue-700 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-ink-600 font-mono tabular-nums mt-1">
                  <span>40% (Basic)</span>
                  <span>60% (Standard)</span>
                  <span>75% (Strict)</span>
                  <span>90% (Elite)</span>
                </div>
              </div>

              {/* Integrity Toggles */}
              <div className="pt-3 border-t border-ink-100 space-y-3">
                <span className="text-xs font-semibold text-ink-700 block">
                  Candidate Anti-Cheating Controls
                </span>

                <label className="flex items-center justify-between p-3 rounded-md bg-paper-card border border-ink-200 cursor-pointer hover:border-blue-300 transition-colors">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-tick-600" />
                    <div>
                      <span className="text-xs font-semibold text-ink-900 block">Fullscreen Enforcement</span>
                      <span className="text-[11px] text-ink-600">Candidate must stay in full screen during test</span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={fullScreenLock}
                    onChange={(e) => setFullScreenLock(e.target.checked)}
                    className="w-4 h-4 accent-blue-700 cursor-pointer rounded"
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-md bg-paper-card border border-ink-200 cursor-pointer hover:border-blue-300 transition-colors">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    <div>
                      <span className="text-xs font-semibold text-ink-900 block">Tab Switch Detection</span>
                      <span className="text-[11px] text-ink-600">Flags candidate violations if tab loses focus</span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enableProctoring}
                    onChange={(e) => setEnableProctoring(e.target.checked)}
                    className="w-4 h-4 accent-blue-700 cursor-pointer rounded"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-ink-200">
            <div className="space-y-1">
              {detailsError && <p role="alert" className="text-sm font-semibold text-redpen-700">{detailsError}</p>}
              {saveError && <p role="alert" className="text-sm font-semibold text-redpen-700">{saveError}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onBack}
                className="px-4 py-2.5 bg-paper-card hover:bg-ink-100 border border-ink-200 text-ink-700 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setShowWorkbookUpload(true)}
                className="flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Custom Questions
              </button>
              <button
                type="button"
                onClick={continueToQuestions}
                className="px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors flex items-center gap-2 cursor-pointer"
              >
                <span>Continue to Question Selection</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          STEP 2: QUESTION SELECTION (CLEAN, FAST, DIRECT)
      ========================================================================= */}
      {currentStep === 2 && (
        <div className="mt-8 space-y-6 animate-fade-in">
          {questionBankError && (
            <div role="alert" className="rounded-md border border-mark-300 bg-mark-50 px-4 py-3 text-sm font-medium text-mark-900">
              {questionBankError}
            </div>
          )}
          {!isLoadingQuestions && !questionBankError && hasUnavailableSelections && (
            <div role="alert" className="rounded-md border border-mark-300 bg-mark-50 px-4 py-3 text-sm text-mark-900">
              {selectedQuestionIds.length - selectedQuestions.length} selected questions are unavailable or awaiting review.
              <button
                type="button"
                className="ml-2 font-semibold underline cursor-pointer"
                onClick={() => setSelectedQuestionIds(selectedQuestions.map(question => question.id))}
              >
                Remove unavailable selections
              </button>
            </div>
          )}
          {/* Top Control Bar: Search & Quick Auto-Select */}
          <div className="bg-white border border-ink-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-ink-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={questionSearch}
                  onChange={(e) => setQuestionSearch(e.target.value)}
                  placeholder="Search questions by keyword, topic, or language..."
                  className="w-full pl-9 pr-4 py-2 bg-paper-card border border-ink-200 rounded-md text-xs text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors font-medium"
                />
              </div>

              {/* 1-Click Auto-Select & Custom Question Authoring */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleAutoSelect(10)}
                  className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold rounded-md border border-blue-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Automatically pick 10 questions"
                >
                  <Zap className="w-3.5 h-3.5 text-blue-700" />
                  <span>Auto-Select 10</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleAutoSelect(20)}
                  className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold rounded-md border border-blue-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Automatically pick 20 questions"
                >
                  <Zap className="w-3.5 h-3.5 text-blue-700" />
                  <span>Auto-Select 20</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsAddCustomModalOpen(true)}
                  className="px-3 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add one question</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWorkbookUpload(true)}
                  className="flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Custom Questions
                </button>
              </div>
            </div>

            {/* Filter Chips: Topic & Difficulty */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-ink-100">
              {/* Topic Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-ink-600 mr-1">Topic:</span>
                {TOPIC_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setSelectedTopic(chip)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      selectedTopic === chip
                        ? 'bg-blue-700 text-white'
                        : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {/* Difficulty Pills */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-ink-600 mr-1">Difficulty:</span>
                {(['All', 'Easy', 'Medium', 'Hard'] as const).map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => setSelectedDifficulty(diff)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      selectedDifficulty === diff
                        ? 'bg-ink-950 text-white'
                        : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Questions List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-semibold text-ink-700 px-1 tabular-nums">
              <span>Showing {filteredQuestions.length} Questions</span>
              <span className="text-blue-700 font-bold">
                {selectedQuestionIds.length} Selected for Test
              </span>
            </div>

            {isLoadingQuestions ? (
              <div className="bg-white border border-ink-200 rounded-lg p-12 text-center text-ink-600 text-xs font-mono">
                Loading verified question bank...
              </div>
            ) : filteredQuestions.length === 0 ? (
              <div className="bg-white border border-ink-200 rounded-lg p-12 text-center text-ink-600 text-xs">
                No questions found matching your filter criteria. Try changing the topic chip or search terms.
              </div>
            ) : (
              filteredQuestions.map((q, idx) => {
                const isSelected = selectedQuestionIds.includes(q.id);
                return (
                  <div
                    key={q.id}
                    className={`bg-white border rounded-lg p-4 sm:p-5 transition-colors ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/30 ring-1 ring-blue-600/20'
                        : 'border-ink-200 hover:border-ink-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      {/* Left: Question Content */}
                      <div className="flex-1 space-y-2">
                        {/* Meta Badges */}
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                          <span className="px-2 py-0.5 rounded bg-paper-card border border-ink-200 text-ink-700 font-mono tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                            {q.topic}
                          </span>
                          {q.subTopic && q.subTopic !== q.topic && (
                            <span className="px-2 py-0.5 rounded bg-paper-card text-ink-700 border border-ink-200">
                              {q.subTopic}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              q.difficulty.toLowerCase() === 'easy'
                                ? 'bg-tick-50 text-tick-700 border border-tick-200'
                                : q.difficulty.toLowerCase() === 'medium'
                                ? 'bg-mark-50 text-mark-800 border border-mark-200'
                                : 'bg-redpen-50 text-redpen-700 border border-redpen-200'
                            }`}
                          >
                            {q.difficulty}
                          </span>
                        </div>

                        {/* Prompt */}
                        <p className="text-sm font-semibold text-ink-950 leading-relaxed">
                          {q.prompt}
                        </p>

                        {/* Options Preview */}
                        {q.options && q.options.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                            {q.options.map((opt, oIndex) => {
                              const letter = String.fromCharCode(65 + oIndex);
                              const isCorrect =
                                q.correctAnswer === letter ||
                                q.correctAnswer?.toLowerCase() === opt.toLowerCase();
                              return (
                                <div
                                  key={oIndex}
                                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium border flex items-center gap-2 ${
                                    isCorrect
                                      ? 'bg-tick-50 border-tick-200 text-tick-900 font-semibold'
                                      : 'bg-paper-card border-ink-100 text-ink-800'
                                  }`}
                                >
                                  <span className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center shrink-0 ${
                                    isCorrect ? 'bg-tick-600 text-white' : 'bg-ink-200 text-ink-800'
                                  }`}>
                                    {letter}
                                  </span>
                                  <span className="break-words">{opt}</span>
                                  {isCorrect && <Check className="w-3 h-3 text-tick-600 ml-auto shrink-0" />}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Right: 1-Click Add/Remove Toggle Button */}
                      <button
                        type="button"
                        onClick={() => handleToggleQuestion(q.id)}
                        className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer ${
                          isSelected
                            ? 'bg-tick-600 hover:bg-tick-700 text-white'
                            : 'bg-blue-700 hover:bg-blue-800 text-white'
                        }`}
                      >
                        {isSelected ? (
                          <>
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                            <span>Added</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5 stroke-[3]" />
                            <span>Add</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Floating Sticky Selected Tray Dock at Bottom */}
          <div className="sticky bottom-4 bg-[#0B1736] text-white rounded-lg p-4 border border-blue-900 flex flex-wrap items-center justify-between gap-4 z-20 shadow-lg">
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-md bg-blue-600 flex items-center justify-center font-bold text-sm tabular-nums">
                {selectedQuestionIds.length}
              </div>
              <div>
                <span className="text-xs font-semibold block tabular-nums">
                  {selectedQuestionIds.length} Questions Selected
                </span>
                <span className="text-[11px] text-blue-200 tabular-nums">
                  Total Score: {totalScore} pts · Duration: {duration} mins
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentStep(1)}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedQuestionIds.length === 0) {
                    setSaveError('Please select at least 1 question for your test.');
                    return;
                  }
                  setSaveError('');
                  setCurrentStep(3);
                }}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <span>Review & Publish</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          STEP 3: REVIEW & PUBLISH
      ========================================================================= */}
      {currentStep === 3 && (
        <div className="mt-8 space-y-6 animate-fade-in">
          {/* Executive Summary Card */}
          <div className="bg-white border border-ink-200 rounded-lg p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-ink-100 pb-5">
              <div>
                <span className="text-xs font-semibold text-blue-700 block">
                  Assessment Overview
                </span>
                <h2 className="font-heading text-xl font-bold text-ink-950 mt-1">{title}</h2>
                <p className="text-xs text-ink-600 mt-0.5">{roleName} Candidate Screening</p>
              </div>

              {/* Shareable Link Box */}
              <div className="bg-paper-card border border-ink-200 p-3 rounded-md flex items-center gap-3">
                <div>
                  <span className="text-[11px] font-semibold text-ink-600 block">Candidate Access URL</span>
                  <span className="text-xs font-mono font-semibold text-ink-900 truncate max-w-xs block">
                    {shareableUrl}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedLink ? 'Copied!' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {/* Quick Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-md bg-paper-card border border-ink-200 text-center">
                <span className="text-[11px] font-semibold text-ink-600 block">Questions</span>
                <span className="font-heading text-xl font-bold text-ink-950 tabular-nums">{selectedQuestions.length}</span>
              </div>
              <div className="p-3.5 rounded-md bg-paper-card border border-ink-200 text-center">
                <span className="text-[11px] font-semibold text-ink-600 block">Total Score</span>
                <span className="font-heading text-xl font-bold text-ink-950 tabular-nums">{totalScore} pts</span>
              </div>
              <div className="p-3.5 rounded-md bg-paper-card border border-ink-200 text-center">
                <span className="text-[11px] font-semibold text-ink-600 block">Duration</span>
                <span className="font-heading text-xl font-bold text-ink-950 tabular-nums">{duration} mins</span>
              </div>
              <div className="p-3.5 rounded-md bg-paper-card border border-ink-200 text-center">
                <span className="text-[11px] font-semibold text-ink-600 block">Passing Cutoff</span>
                <span className="font-heading text-xl font-bold text-blue-700 tabular-nums">{passingPercentage}%</span>
              </div>
            </div>

            {/* Questions Table Preview */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-ink-950 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-700" />
                  <span className="tabular-nums">Included Questions ({selectedQuestions.length})</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                >
                  Edit Question List
                </button>
              </div>

              <div className="border border-ink-200 rounded-md overflow-hidden max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-paper-card border-b border-ink-200 text-ink-700 font-semibold">
                      <th className="py-2.5 px-3 w-12 text-center">#</th>
                      <th className="py-2.5 px-4">Question Prompt</th>
                      <th className="py-2.5 px-3">Topic</th>
                      <th className="py-2.5 px-3">Difficulty</th>
                      <th className="py-2.5 px-3 text-center w-16">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100 text-ink-900">
                    {selectedQuestions.map((q, i) => (
                      <tr key={q.id} className="hover:bg-paper-card/70">
                        <td className="py-2.5 px-3 text-center text-ink-600 font-mono font-semibold tabular-nums">
                          {i + 1}
                        </td>
                        <td className="py-2.5 px-4 font-medium max-w-md truncate">
                          {q.prompt}
                        </td>
                        <td className="py-2.5 px-3 text-ink-700 font-semibold">
                          {q.topic}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              q.difficulty.toLowerCase() === 'easy'
                                ? 'bg-tick-50 text-tick-700 border border-tick-200'
                                : q.difficulty.toLowerCase() === 'medium'
                                ? 'bg-mark-50 text-mark-800 border border-mark-200'
                                : 'bg-redpen-50 text-redpen-700 border border-redpen-200'
                            }`}
                          >
                            {q.difficulty}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleQuestion(q.id)}
                            className="p-1 text-ink-500 hover:text-redpen-700 transition-colors cursor-pointer"
                            title="Remove question"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Action Footer: Save Draft or Publish Live */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-ink-200">
            <button
              type="button"
              onClick={() => setCurrentStep(2)}
              className="w-full sm:w-auto px-5 py-2.5 bg-paper-card hover:bg-ink-100 border border-ink-200 text-ink-700 text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              ← Back to Questions
            </button>

            <div className="w-full sm:w-auto flex items-center gap-3">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleExecuteSave('Draft')}
                className="flex-1 sm:flex-none px-5 py-2.5 bg-white hover:bg-paper-card border border-ink-200 text-ink-800 text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSaving ? 'Saving...' : 'Save as Draft'}
              </button>

              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleExecuteSave('In Progress')}
                className="flex-1 sm:flex-none px-6 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Zap className="w-4 h-4" />
                <span>{isSaving ? 'Publishing...' : 'Publish Assessment'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          INLINE MODAL: ADD CUSTOM QUESTION ON THE FLY
      ========================================================================= */}
      {isAddCustomModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-lg max-w-xl w-full p-6 shadow-xl border border-ink-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-ink-100 pb-3">
              <h3 className="font-heading text-base font-bold text-ink-950 flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-700" />
                <span>Add Custom Question</span>
              </h3>
              <button
                type="button"
                onClick={closeCustomQuestion}
                disabled={customQuestionSaving}
                aria-label="Close custom question"
                className="text-ink-500 hover:text-ink-900 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdQuestion ? (
              <div className="space-y-3 text-sm text-ink-900">
                <p role="status">Saved as Pending Review. Approve the question before using it in a test.</p>
                <label className="block space-y-1 font-semibold text-xs text-ink-800">
                  <span>Review evidence</span>
                  <textarea
                    value={reviewEvidence}
                    onChange={event => setReviewEvidence(event.target.value)}
                    placeholder="Explain how you verified the question and answer."
                    maxLength={4000}
                    disabled={customQuestionSaving}
                    className="w-full rounded-md border border-ink-200 px-3 py-2 text-sm text-ink-950 font-normal focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </label>
              </div>
            ) : (
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-ink-800 mb-1">Question Prompt *</label>
                <textarea
                  rows={3}
                  value={newQPrompt}
                  onChange={(e) => setNewQPrompt(e.target.value)}
                  placeholder="Enter the question statement..."
                  className="w-full px-3 py-2 border border-ink-200 rounded-md text-ink-950 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-ink-800 mb-1">Topic</label>
                  <select
                    value={newQTopic}
                    onChange={(e) => setNewQTopic(e.target.value)}
                    className="w-full px-3 py-2 border border-ink-200 rounded-md bg-white text-ink-900 font-medium"
                  >
                    {TOPIC_CHIPS.filter(c => c !== 'All').map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-ink-800 mb-1">Difficulty</label>
                  <select
                    value={newQDifficulty}
                    onChange={(e) => setNewQDifficulty(e.target.value as 'Easy' | 'Medium' | 'Hard')}
                    className="w-full px-3 py-2 border border-ink-200 rounded-md bg-white text-ink-900 font-medium"
                  >
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>
              </div>

              {/* Options */}
              <div className="space-y-2">
                <label className="block font-semibold text-ink-800">Options & Correct Answer</label>
                {newQOptions.map((opt, i) => {
                  const letter = String.fromCharCode(65 + i);
                  return (
                    <div key={i} className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNewQCorrect(letter)}
                        className={`w-7 h-7 rounded-md text-xs font-bold flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          newQCorrect === letter
                            ? 'bg-tick-600 text-white'
                            : 'bg-paper-card border border-ink-200 text-ink-700 hover:bg-ink-100'
                        }`}
                        title="Click to set as correct answer"
                      >
                        {letter}
                      </button>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const updated = [...newQOptions];
                          updated[i] = e.target.value;
                          setNewQOptions(updated);
                        }}
                        placeholder={`Option ${letter}`}
                        className="flex-1 px-3 py-1.5 border border-ink-200 rounded-md text-ink-950 font-medium"
                      />
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block font-semibold text-ink-800 mb-1">Explanation (Optional)</label>
                <input
                  type="text"
                  value={newQExplanation}
                  onChange={(e) => setNewQExplanation(e.target.value)}
                  placeholder="Why is this answer correct?"
                  className="w-full px-3 py-1.5 border border-ink-200 rounded-md text-ink-950 font-medium"
                />
              </div>
            </div>

            )}
            {customQuestionError && <p role="alert" className="text-xs font-medium text-redpen-700">{customQuestionError}</p>}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-ink-100">
              <button
                type="button"
                onClick={closeCustomQuestion}
                disabled={customQuestionSaving}
                className="px-4 py-2 bg-paper-card border border-ink-200 hover:bg-ink-100 text-ink-700 text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                {createdQuestion ? 'Leave Pending' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={customQuestionSaving || (createdQuestion ? reviewEvidence.trim().length < 20 : newQPrompt.trim().length < 3)}
                onClick={createdQuestion ? handleApproveCustomQuestion : handleSaveCustomQuestion}
                className="px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors disabled:opacity-50 cursor-pointer"
              >
                {createdQuestion ? 'Approve & Add to Test' : 'Save for Review'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TestCreator;

