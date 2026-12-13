import React, { useState, useMemo, useEffect } from 'react';
import { 
  X,
  ChevronDown, 
  HelpCircle, 
  Plus, 
  Check, 
  ChevronLeft, 
  ChevronRight, 
  Search, 
  Shuffle
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { QuestionReviewDialog } from './QuestionReviewDialog';
import { QuestionItem, SectionType } from '../../types/adminAssessment';
import { getAdminQuestionPage, getQuestionBankFacets, QuestionBankFacets, saveQuestionCollection } from '../../services/adminQuestionBankService';

interface QuestionPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  sectionTitle?: string;
  sectionType: SectionType;
  onAddQuestion: (question: QuestionItem) => void;
  onAddQuestions: (questions: QuestionItem[]) => void;
  unavailableQuestionIds: string[];
  selectedQuestionIds: string[];
}

export const QuestionPickerModal: React.FC<QuestionPickerModalProps> = ({
  isOpen,
  onClose,
  sectionTitle = 'Section',
  sectionType,
  onAddQuestion,
  onAddQuestions,
  unavailableQuestionIds,
  selectedQuestionIds = [],
}) => {
  const [questionLibrary, setQuestionLibrary] = useState<'Learniverse Question Bank' | 'My Questions'>('Learniverse Question Bank');

  const [category, setCategory] = useState<string>('');
  const [selectedTopic, setSelectedTopic] = useState<string>('');
  const [isTopicOpen, setIsTopicOpen] = useState(false);
  const [difficulty, setDifficulty] = useState<string>('');
  const [isDifficultyOpen, setIsDifficultyOpen] = useState(false);
  const [tags, setTags] = useState<string>('');
  const questionType = sectionType === 'Coding'
    ? 'coding'
    : sectionType === 'SQL'
    ? 'sql'
    : sectionType === 'Written'
    ? 'written'
    : 'mcq';
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [includePendingReview, setIncludePendingReview] = useState(false);
  const [bankQuestions, setBankQuestions] = useState<QuestionItem[]>([]);
  const [bankTotal, setBankTotal] = useState(0);
  const [facets, setFacets] = useState<QuestionBankFacets>({ categories: [], topics: [], question_types: [], companies: [], roles: [] });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reviewing, setReviewing] = useState<QuestionItem | null>(null);
  const [reviewVersion, setReviewVersion] = useState(0);
  const [collectionMessage, setCollectionMessage] = useState('');
  const [pickRandomly, setPickRandomly] = useState(false);
  const [randomCount, setRandomCount] = useState(5);
  const [randomBusy, setRandomBusy] = useState(false);

  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const TOPIC_LIST = useMemo(() => facets.topics.map(item => item.value), [facets.topics]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    getAdminQuestionPage({
      search: tags,
      category,
      topic: selectedTopic,
      difficulty,
      questionType,
      company,
      role,
      mine: questionLibrary === 'My Questions',
      status: includePendingReview ? 'Pending Review' : 'Approved',
      page: currentPage,
      pageSize: 20,
    }).then((result) => {
      if (cancelled) return;
      setBankQuestions(result.items);
      setBankTotal(result.total);
    }).catch((error: unknown) => {
      if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Could not load the question bank.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [isOpen, questionLibrary, tags, category, selectedTopic, difficulty, questionType, company, role, includePendingReview, currentPage, reviewVersion]);

  useEffect(() => {
    if (!isOpen) return;
    getQuestionBankFacets().then(setFacets).catch((error: unknown) => {
      setLoadError(error instanceof Error ? error.message : 'Could not load question filters.');
    });
  }, [isOpen]);

  useEffect(() => {
    setCurrentPage(1);
  }, [questionLibrary, tags, category, selectedTopic, difficulty, questionType, company, role, includePendingReview]);

  if (!isOpen) return null;

  // Handle Pick Randomly
  const handleApplyRandomPick = async () => {
    setRandomBusy(true);
    setLoadError('');
    setCollectionMessage('');
    try {
      const { items } = await getAdminQuestionPage({
        search: tags, category, topic: selectedTopic, difficulty, questionType, company, role,
        status: 'Approved', pageSize: randomCount, sample: true, mine: questionLibrary === 'My Questions',
        excludeIds: [...new Set([...selectedQuestionIds, ...unavailableQuestionIds])],
      });
      onAddQuestions(items);
      setCollectionMessage(items.length
        ? `Added ${items.length} matching approved questions.`
        : 'There are no additional approved questions matching these filters.');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not sample approved questions.');
    } finally {
      setRandomBusy(false);
    }
  };

  const pageSize = 20;
  const totalDisplayCount = bankTotal;
  const totalPages = Math.max(1, Math.ceil(totalDisplayCount / pageSize));
  const firstVisiblePage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pageNumbers = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstVisiblePage + index);
  const paginatedQuestions = bankQuestions;

  const handleSaveCollection = async () => {
    const name = window.prompt('Name this approved question collection:');
    if (!name?.trim()) return;
    try {
      await saveQuestionCollection(name.trim(), selectedQuestionIds);
      setCollectionMessage('Collection saved to the database.');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not save the collection.');
    }
  };

  return (
    <>
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100%_-_2rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <header className="border-b border-ink-200 px-6 py-4 pr-12">
          <DialogTitle className="font-heading">Add questions</DialogTitle>
          <DialogDescription className="mt-1">Filter the bank and choose questions for {sectionTitle}.</DialogDescription>
        </header>

        {/* Modal Body: Left Filter Controls & Right Question Cards */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-12 md:overflow-hidden">
          {/* Left Column: Filters */}
          <div className="md:col-span-4 p-6 border-r border-ink-200 overflow-y-auto space-y-4 bg-paper-card text-xs">
            <label className="block font-semibold text-ink-800">Question library
              <select value={questionLibrary} onChange={event => {
                setQuestionLibrary(event.target.value as typeof questionLibrary);
                setCurrentPage(1);
                setBankQuestions([]);
              }} className="mt-1 w-full rounded-md border border-ink-300 bg-white px-3 py-2 font-normal text-ink-900">
                <option>Learniverse Question Bank</option>
                <option>My Questions</option>
              </select>
            </label>

            {(
              <>
                <label className="block text-ink-800 font-semibold">Category
                  <select value={category} onChange={e => setCategory(e.target.value)} className="mt-1 w-full rounded-md border border-ink-300 bg-white px-3 py-2 font-normal text-ink-900">
                    <option value="">All categories</option>
                    {facets.categories.map(item => <option key={item.value} value={item.value}>{item.value}</option>)}
                  </select>
                </label>
                <p className="text-xs text-ink-600">Questions for the {sectionType} section</p>
                <label className="block text-ink-800 font-semibold">Company
                  <select value={company} onChange={e => setCompany(e.target.value)} className="mt-1 w-full rounded-md border border-ink-300 bg-white px-3 py-2 font-normal text-ink-900">
                    <option value="">All companies</option>
                    {facets.companies.map(item => <option key={item.value} value={item.value}>{item.name}</option>)}
                  </select>
                </label>
                <label className="block text-ink-800 font-semibold">Role
                  <select value={role} onChange={e => setRole(e.target.value)} className="mt-1 w-full rounded-md border border-ink-300 bg-white px-3 py-2 font-normal text-ink-900">
                    <option value="">All roles</option>
                    {facets.roles.map(item => <option key={item.value} value={item.value}>{item.name}</option>)}
                  </select>
                </label>
              </>
            )}

            {/* Topic Dropdown */}
            <div className="relative">
              <label className="block text-ink-800 font-semibold mb-1.5">
                Topic
              </label>
              <div
                onClick={() => {
                  setIsTopicOpen(!isTopicOpen);
                  setIsDifficultyOpen(false);
                }}
                className="w-full bg-white border border-ink-300 rounded-md px-3.5 py-2.5 flex items-center justify-between cursor-pointer hover:border-blue-500 transition-colors text-ink-900"
              >
                <span className={selectedTopic ? 'font-semibold text-ink-950' : 'text-ink-500'}>
                  {selectedTopic || 'Select Topic'}
                </span>
                <div className="flex items-center gap-1.5">
                  {selectedTopic && (
                    <X
                      className="w-3.5 h-3.5 text-ink-500 hover:text-ink-900 p-0.5"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTopic('');
                        setCurrentPage(1);
                      }}
                    />
                  )}
                  <ChevronDown className={`w-4 h-4 text-ink-500 transition-transform ${isTopicOpen ? 'rotate-180' : ''}`} />
                </div>
              </div>

              {isTopicOpen && (
                <div className="absolute top-[68px] left-0 right-0 bg-white border border-ink-200 rounded-md shadow-md py-1 z-30 max-h-52 overflow-y-auto">
                  {TOPIC_LIST.map((topicName) => (
                    <div
                      key={topicName}
                      onClick={() => {
                        setSelectedTopic(topicName);
                        setIsTopicOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`px-3.5 py-2 hover:bg-blue-50 cursor-pointer text-ink-900 flex items-center justify-between ${selectedTopic === topicName ? 'bg-blue-50 font-semibold text-blue-700' : ''}`}
                    >
                      <span>{topicName}</span>
                      {selectedTopic === topicName && <Check className="w-3.5 h-3.5 text-blue-700" />}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Difficulty Level Dropdown */}
            <div className="relative">
              <label className="block text-ink-800 font-semibold mb-1.5">
                Difficulty Level
              </label>
              <div
                onClick={() => {
                  setIsDifficultyOpen(!isDifficultyOpen);
                  setIsTopicOpen(false);
                }}
                className="w-full bg-white border border-ink-300 rounded-md px-3.5 py-2.5 flex items-center justify-between cursor-pointer hover:border-blue-500 transition-colors text-ink-900"
              >
                <span className={difficulty ? 'font-semibold text-ink-950' : 'text-ink-500'}>
                  {difficulty || 'Select Difficulty'}
                </span>
                <div className="flex items-center gap-1.5">
                  {difficulty && (
                    <X
                      className="w-3.5 h-3.5 text-ink-500 hover:text-ink-900 p-0.5"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDifficulty('');
                        setCurrentPage(1);
                      }}
                    />
                  )}
                  <ChevronDown className={`w-4 h-4 text-ink-500 transition-transform ${isDifficultyOpen ? 'rotate-180' : ''}`} />
                </div>
              </div>

              {isDifficultyOpen && (
                <div className="absolute top-[68px] left-0 right-0 bg-white border border-ink-200 rounded-md shadow-md py-1 z-30">
                  {['Easy', 'Medium', 'Hard'].map((diff) => (
                    <div
                      key={diff}
                      onClick={() => {
                        setDifficulty(diff);
                        setIsDifficultyOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`px-3.5 py-2 hover:bg-blue-50 cursor-pointer text-ink-900 flex items-center justify-between ${difficulty === diff ? 'bg-blue-50 font-semibold text-blue-700' : ''}`}
                    >
                      <span>{diff}</span>
                      {difficulty === diff && <Check className="w-3.5 h-3.5 text-blue-700" />}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Search question text and tags */}
            <div>
              <label className="block text-ink-800 font-semibold mb-1.5 flex items-center gap-1">
                <span>Search Questions and Tags</span>
                <HelpCircle className="w-3.5 h-3.5 text-ink-500" aria-hidden="true" />
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-ink-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  placeholder="Search keywords or tags"
                  value={tags}
                  onChange={(e) => {
                    setTags(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full bg-white border border-ink-300 rounded-md pl-8 pr-3.5 py-2 text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>
            </div>

            {questionLibrary === 'Learniverse Question Bank' && (
              <label className="flex items-start gap-2 rounded-md border border-mark-300 bg-mark-50 p-3 text-xs text-ink-900">
                <input
                  type="checkbox"
                  checked={includePendingReview}
                  onChange={(event) => {
                    setIncludePendingReview(event.target.checked);
                    setCurrentPage(1);
                  }}
                  className="mt-0.5"
                />
                <span>
                  Show pending-review questions. Review each answer and record your reason before approval.
                </span>
              </label>
            )}

            {/* Pick Questions Randomly Toggle */}
            <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-md space-y-3 mt-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-ink-900 font-semibold text-xs">
                  <span>Pick Questions Randomly</span>
                  <HelpCircle className="w-3.5 h-3.5 text-ink-500" aria-hidden="true" />
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Pick questions randomly"
                  aria-checked={pickRandomly}
                  onClick={() => setPickRandomly(!pickRandomly)}
                  className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-200 cursor-pointer ${
                    pickRandomly ? 'bg-blue-700 justify-end' : 'bg-ink-300 justify-start'
                  }`}
                >
                  <div className="w-4 h-4 bg-white rounded-full" />
                </button>
              </div>

              {pickRandomly && (
                <div className="pt-2 border-t border-blue-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-ink-700 text-xs">Count:</span>
                    <select
                      value={randomCount}
                      onChange={(e) => setRandomCount(Number(e.target.value))}
                      className="bg-white border border-ink-300 rounded px-2 py-1 text-xs text-ink-900"
                    >
                      <option value={3}>3</option>
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={20}>20</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleApplyRandomPick()}
                    disabled={randomBusy}
                    className="flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Shuffle className="w-3 h-3" />
                    <span>Auto Pick</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Question List */}
          <div className="md:col-span-8 flex flex-col h-full bg-white">
            {/* Tab header */}
            <div className="px-6 pt-4 pb-2 border-b border-ink-200 flex items-center justify-between bg-white">
              <div className="text-sm font-semibold text-blue-700 border-b-2 border-blue-700 pb-2">
                All Questions ({totalDisplayCount})
              </div>
              <div className="text-xs text-ink-600 font-medium">
                <span className="text-blue-700 font-semibold tabular">{selectedQuestionIds.length}</span> Added to Section
                {selectedQuestionIds.length > 0 && questionLibrary === 'Learniverse Question Bank' && (
                  <button type="button" onClick={() => void handleSaveCollection()} className="ml-3 rounded border border-blue-200 px-2.5 py-1 text-blue-700 hover:bg-blue-50 font-semibold">
                    Save as Collection
                  </button>
                )}
              </div>
            </div>

            {/* Questions list */}
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {loadError && <div role="alert" className="rounded-md border border-redpen-200 bg-redpen-50 p-3 text-xs text-redpen-800">{loadError}</div>}
              {collectionMessage && <div role="status" className="rounded-md border border-tick-200 bg-tick-50 p-3 text-xs text-tick-800">{collectionMessage}</div>}
              {loading && <div className="p-4 text-center text-xs text-ink-600">Loading questions…</div>}
              {paginatedQuestions.length === 0 ? (
                <div className="p-12 text-center text-ink-600 text-xs">
                  {loading ? 'Loading questions…' : loadError ? 'Question bank unavailable. Check that the backend is running and you are signed in as an admin.' : 'No questions found matching your filters.'}
                </div>
              ) : (
                paginatedQuestions.map((q) => {
                  const isSelected = selectedQuestionIds.includes(q.id);
                  const isExpanded = expandedQuestionId === q.id;
                  const isApproved = q.library !== 'Learniverse Question Bank' || q.reviewStatus === 'Approved';

                  return (
                    <div
                      key={q.id}
                      className="p-5 rounded-lg border border-ink-200 hover:border-blue-300 transition-colors bg-white relative flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <p className="text-sm font-medium text-ink-950 leading-relaxed whitespace-pre-line">
                              {q.prompt}
                            </p>
                            {q.library === 'Learniverse Question Bank' && (
                              <span className={`mt-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold border ${isApproved ? 'bg-tick-50 text-tick-800 border-tick-200' : 'bg-mark-50 text-ink-900 border-mark-300'}`}>
                                {isApproved ? 'Approved' : 'Pending Review'}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onAddQuestion(q)}
                            disabled={!isApproved || q.library !== 'Learniverse Question Bank' || unavailableQuestionIds.includes(q.id)}
                            title={!isApproved ? 'Approve this question before adding it to a test.' : undefined}
                            className={`shrink-0 px-4 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${!isApproved ? 'cursor-not-allowed bg-paper-card text-ink-500 border border-ink-200' : 'cursor-pointer ' + (
                              isSelected
                                ? 'bg-tick-50 text-tick-800 border border-tick-200 hover:bg-tick-100'
                                : 'bg-blue-700 hover:bg-blue-800 text-white'
                            )}`}
                          >
                            {!isApproved ? (
                              <span>Review first</span>
                            ) : isSelected ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Added</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add</span>
                              </>
                            )}
                          </button>
                        </div>

                        {/* Expand Link */}
                        <button
                          type="button"
                          onClick={() => setExpandedQuestionId(isExpanded ? null : q.id)}
                          className="text-xs font-semibold text-blue-700 hover:underline mt-3 inline-block cursor-pointer"
                        >
                          {isExpanded ? 'Hide Details' : 'See More >'}
                        </button>

                        {/* Expanded details */}
                        {isExpanded && (
                          <div className="mt-3 pt-3 border-t border-ink-200 text-xs space-y-2 bg-paper-card p-4 rounded-md">
                            {q.options && q.options.length > 0 && (
                              <div>
                                <div className="font-semibold text-ink-800 mb-1.5">Options:</div>
                                <ul className="space-y-1.5 text-ink-700 pl-2">
                                  {q.options.map((opt: string, i: number) => {
                                    const optLabel = String.fromCharCode(65 + i);
                                    const isCorrect = q.correctAnswer === optLabel || q.correctAnswer === opt;
                                    return (
                                      <li key={i} className={`flex items-start gap-2 ${isCorrect ? 'text-tick-700 font-semibold' : ''}`}>
                                        <span className="font-semibold">{optLabel}.</span>
                                        <span>{opt}</span>
                                        {isCorrect && <Check className="w-3.5 h-3.5 text-tick-700 inline" />}
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            )}
                            {q.explanation && (
                              <div className="mt-2.5 text-ink-700 bg-white p-2.5 rounded border border-ink-200">
                                <strong className="text-ink-900">Explanation: </strong>
                                {q.explanation}
                              </div>
                            )}
                            {q.optionExplanations && (
                              <details className="rounded border border-ink-200 bg-white p-2.5 text-ink-700">
                                <summary className="cursor-pointer font-semibold text-ink-900">Option explanations</summary>
                                <ul className="mt-2 space-y-1">
                                  {q.optionExplanations.map((item, index) => <li key={index}><strong>{String.fromCharCode(65 + index)}.</strong> {item}</li>)}
                                </ul>
                              </details>
                            )}
                            {q.source && (
                              <div className="text-ink-600">Source: <span className="break-all">{q.source}</span></div>
                            )}
                            {q.verificationStatus && (
                              <div className="text-ink-900">Verification: {q.verificationStatus}</div>
                            )}
                            <div className="text-ink-700">Review evidence — Structure: {q.structuralStatus || 'Not Checked'} · Answer: {q.answerStatus || 'Unverified'} · Source: {q.sourceStatus || 'Unverified'} · Expert: {q.expertReviewStatus || 'Pending'}</div>
                            {q.verificationEvidence && <div className="text-ink-600">Evidence: {q.verificationEvidence}</div>}
                            {q.library === 'Learniverse Question Bank' && !isApproved && (
                              <div className="flex gap-2">
                                <button type="button" onClick={() => setReviewing(q)} className="rounded-md border border-ink-300 bg-white px-3 py-2 font-semibold text-ink-900 hover:bg-blue-50">
                                  Review question
                                </button>
                              </div>
                            )}
                            {q.provenance && <div className="text-ink-600">Provenance: {q.provenance}</div>}
                            {q.company && <div className="text-ink-600">Company: {q.company}</div>}
                            {q.role && <div className="text-ink-600">Role: {q.role}</div>}
                            {q.questionType === 'coding' && (
                              <div className="space-y-2 rounded border border-blue-200 bg-white p-3 text-ink-800">
                                {q.inputFormat && <div><strong>Input:</strong> {q.inputFormat}</div>}
                                {q.outputFormat && <div><strong>Output:</strong> {q.outputFormat}</div>}
                                {q.constraints && <div><strong>Constraints:</strong> {q.constraints}</div>}
                                {q.sampleExplanation && <div><strong>Sample explanation:</strong> {q.sampleExplanation}</div>}
                                {q.examples && <pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(q.examples, null, 2)}</pre>}
                                {q.testCases && <pre className="overflow-auto whitespace-pre-wrap">Test cases: {JSON.stringify(q.testCases, null, 2)}</pre>}
                                {q.referenceSolution && <details><summary className="cursor-pointer font-semibold">Reference solution (admin)</summary><pre className="mt-2 overflow-auto whitespace-pre-wrap">{q.referenceSolution}</pre></details>}
                                {(q.timeComplexity || q.spaceComplexity) && <div>{q.timeComplexity && `Time: ${q.timeComplexity}`} {q.spaceComplexity && ` · Space: ${q.spaceComplexity}`}</div>}
                                {q.supportedLanguages && <div>Languages: {q.supportedLanguages.join(', ')}</div>}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-3 mt-2 pt-2 border-t border-ink-200 text-xs text-ink-600">
                              <span>Topic: <strong className="text-ink-900">{q.topic}</strong></span>
                              <span>•</span>
                              <span>Sub Topic: <strong className="text-ink-900">{q.subTopic}</strong></span>
                              <span>•</span>
                              <span>Difficulty: <strong className="text-ink-900">{q.difficulty}</strong></span>
                              {q.questionType && <><span>•</span><span>Type: <strong className="text-ink-900">{q.questionType}</strong></span></>}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Pagination Controls */}
            <div className="px-6 py-3 border-t border-ink-200 flex items-center justify-between text-xs text-ink-600 bg-paper-card">
              <span className="tabular">
                {paginatedQuestions.length === 0 ? 0 : (currentPage - 1) * pageSize + 1} to {(currentPage - 1) * pageSize + paginatedQuestions.length} of {totalDisplayCount}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="p-1.5 rounded border border-ink-300 bg-white hover:bg-blue-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                {pageNumbers.map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-7 h-7 rounded text-xs font-semibold cursor-pointer transition-colors tabular ${
                      currentPage === pageNum
                        ? 'border border-blue-700 bg-blue-50 text-blue-700'
                        : 'border border-ink-300 bg-white hover:bg-blue-50 text-ink-800'
                    }`}
                  >
                    {pageNum}
                  </button>
                ))}
                {totalPages > firstVisiblePage + pageNumbers.length - 1 && <span>…</span>}
                {totalPages > firstVisiblePage + pageNumbers.length - 1 && (
                  <button
                    type="button"
                    onClick={() => setCurrentPage(totalPages)}
                    className="px-2 py-1 rounded border border-ink-300 bg-white hover:bg-blue-50 text-ink-800 font-semibold cursor-pointer tabular"
                  >
                    {totalPages}
                  </button>
                )}
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded border border-ink-300 bg-white hover:bg-blue-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-8 py-3.5 border-t border-ink-200 bg-white flex items-center justify-between">
          <div className="text-xs text-ink-600 font-medium tabular">
            <strong className="text-blue-700">{selectedQuestionIds.length}</strong> question(s) selected for this section
          </div>
          <Button type="button" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    {reviewing && <QuestionReviewDialog question={reviewing} onClose={() => setReviewing(null)} onReviewed={decision => {
      setReviewing(null);
      setCollectionMessage(`Question ${decision.toLowerCase()}.`);
      setCurrentPage(1);
      setReviewVersion(value => value + 1);
    }} />}
    </>
  );
};
