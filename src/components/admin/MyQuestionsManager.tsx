import React, { useEffect, useState } from 'react';
import { 
  Plus, 
  Search, 
  Trash2, 
  Edit3, 
  BookOpen, 
  Check, 
  X, 
  HelpCircle,
  Layers
} from 'lucide-react';
import { QuestionItem } from '../../types/adminAssessment';
import { QuestionReviewDialog } from './QuestionReviewDialog';
import { BulkApproveDialog } from './BulkApproveDialog';
import { BulkApproveSelection, createQuestion, getAdminQuestionPage, getQuestionBankFacets, QuestionBankFacets } from '../../services/adminQuestionBankService';

const MAX_SELECTED = 500;

interface MyQuestionsManagerProps {
  questions: QuestionItem[];
  initialCompany?: string;
  onDeleteQuestion: (id: string) => void;
  onUpdateQuestion: (q: QuestionItem) => void;
}

export const MyQuestionsManager: React.FC<MyQuestionsManagerProps> = ({
  questions,
  initialCompany = '',
  onDeleteQuestion,
  onUpdateQuestion,
}) => {
  const [activeLibrary, setActiveLibrary] = useState<'shared' | 'custom' | 'local'>('shared');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTopic, setSelectedTopic] = useState('');
  const [selectedDifficulty, setSelectedDifficulty] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedCompany, setSelectedCompany] = useState(initialCompany);
  const [bankReviewStatus, setBankReviewStatus] = useState('all');
  const [bankPage, setBankPage] = useState(1);
  const [bankQuestions, setBankQuestions] = useState<QuestionItem[]>([]);
  const [bankTotal, setBankTotal] = useState(0);
  const [bankPages, setBankPages] = useState(0);
  const [bankFacets, setBankFacets] = useState<QuestionBankFacets>({ categories: [], topics: [], question_types: [], companies: [], roles: [] });
  const [bankLoading, setBankLoading] = useState(false);
  const [bankError, setBankError] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [reviewing, setReviewing] = useState<QuestionItem | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkSelection, setBulkSelection] = useState<BulkApproveSelection | null>(null);

  useEffect(() => {
    let cancelled = false;
    getQuestionBankFacets().then((result) => {
      if (!cancelled) setBankFacets(result);
    }).catch((error: unknown) => {
      if (!cancelled) setBankError(error instanceof Error ? error.message : 'Could not load question-bank filters.');
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (activeLibrary === 'local') return;
    let cancelled = false;
    setBankLoading(true);
    setBankError('');
    getAdminQuestionPage({
      search: searchQuery,
      category: selectedCategory,
      topic: selectedTopic,
      difficulty: selectedDifficulty,
      company: selectedCompany,
      status: bankReviewStatus,
      mine: activeLibrary === 'custom',
      page: bankPage,
      pageSize: 20,
    }).then((result) => {
      if (cancelled) return;
      setBankQuestions(result.items);
      setBankTotal(result.total);
      setBankPages(result.pages);
    }).catch((error: unknown) => {
      if (!cancelled) setBankError(error instanceof Error ? error.message : 'Could not load questions from the shared bank.');
    }).finally(() => {
      if (!cancelled) setBankLoading(false);
    });
    return () => { cancelled = true; };
  }, [activeLibrary, searchQuery, selectedCategory, selectedTopic, selectedDifficulty, selectedCompany, bankReviewStatus, bankPage, reload]);

  useEffect(() => {
    setSelectedCompany(initialCompany);
  }, [initialCompany]);

  useEffect(() => {
    setBankPage(1);
    setSelectedIds([]);
  }, [activeLibrary, searchQuery, selectedCategory, selectedTopic, selectedDifficulty, selectedCompany, bankReviewStatus]);

  const pendingOnPage = bankQuestions.filter(q => q.reviewStatus === 'Pending Review').map(q => q.id);
  const pageSelected = pendingOnPage.length > 0 && pendingOnPage.every(id => selectedIds.includes(id));
  const canBulkApprove = bankReviewStatus === 'all' || bankReviewStatus === 'Pending Review';
  const toggleSelected = (ids: string[], selected: boolean) => setSelectedIds(current => selected
    ? Array.from(new Set([...current, ...ids])).slice(0, MAX_SELECTED)
    : current.filter(id => !ids.includes(id)));

  // Form State for Creating / Editing Question
  const [prompt, setPrompt] = useState('');
  const [topic, setTopic] = useState('Java');
  const [subTopic, setSubTopic] = useState('');
  const [difficulty, setDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [tags, setTags] = useState('CORE');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctAnswer, setCorrectAnswer] = useState('A');
  const [explanation, setExplanation] = useState('');

  const filteredQuestions = questions.filter(q => {
    const matchesSearch = q.prompt.toLowerCase().includes(searchQuery.toLowerCase()) ||
      q.topic.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesTopic = !selectedTopic || q.topic === selectedTopic;
    const matchesDiff = !selectedDifficulty || q.difficulty === selectedDifficulty;
    return matchesSearch && matchesTopic && matchesDiff;
  });

  const handleCreateSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const rawOptions = [optA, optB, optC, optD].map(option => option.trim());
    const correctIndex = 'ABCD'.indexOf(correctAnswer);
    if (!prompt.trim() || rawOptions.filter(Boolean).length < 2 || !rawOptions[correctIndex]) {
      setFormError('Provide at least two choices and select a correct answer.');
      return;
    }
    setCreating(true);
    setFormError('');
    try {
      await createQuestion({
        question: prompt.trim(), topic, subtopic: subTopic.trim(), difficulty,
        tags: tags.split(',').map(tag => tag.trim()).filter(Boolean),
        options: rawOptions.filter(Boolean), correct_option: 'ABCD'[rawOptions.slice(0, correctIndex).filter(Boolean).length],
        explanation: explanation.trim(),
      });
      setActiveLibrary('custom');
      setBankReviewStatus('all');
      setSearchQuery('');
      setSelectedTopic('');
      setSelectedCategory('');
      setSelectedDifficulty('');
      setBankPage(1);
      setReload(value => value + 1);
      setNotice('Question saved for review. Approve it before using it in an assessment.');
      setIsCreateModalOpen(false);
      setPrompt('');
      setSubTopic('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');
      setExplanation('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save the question.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-6 py-8">
      {notice && <p role="status" className="mb-4 rounded-md border border-tick-200 bg-tick-50 px-4 py-2.5 text-sm text-tick-800">{notice}</p>}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink-950 tracking-tight">
            {activeLibrary === 'shared' ? 'Learniverse Question Bank' : activeLibrary === 'custom' ? 'My Questions' : 'Browser drafts'}
          </h1>
          <p className="text-sm text-ink-600 mt-1">
            {activeLibrary === 'shared'
              ? 'Browse the shared, database-backed questions. Review status is shown for each question.'
              : activeLibrary === 'custom' ? 'Questions you authored and their review status.' : 'Older drafts saved on this device.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border border-ink-200 bg-paper-card p-1 text-sm">
            <button type="button" onClick={() => setActiveLibrary('shared')} className={`rounded px-3 py-2 font-semibold transition-colors ${activeLibrary === 'shared' ? 'bg-blue-700 text-white' : 'text-ink-700 hover:bg-white'}`}>
              Shared Bank{activeLibrary === 'shared' && bankTotal ? ` (${bankTotal.toLocaleString()})` : ''}
            </button>
            <button type="button" onClick={() => setActiveLibrary('custom')} className={`rounded px-3 py-2 font-semibold transition-colors ${activeLibrary === 'custom' ? 'bg-blue-700 text-white' : 'text-ink-700 hover:bg-white'}`}>
              My Questions{activeLibrary === 'custom' && bankTotal ? ` (${bankTotal.toLocaleString()})` : ''}
            </button>
            {questions.length > 0 && <button type="button" onClick={() => setActiveLibrary('local')} className={`rounded px-3 py-2 font-semibold transition-colors ${activeLibrary === 'local' ? 'bg-blue-700 text-white' : 'text-ink-700 hover:bg-white'}`}>Browser drafts</button>}
          </div>
          {activeLibrary !== 'local' && (
            <button
              type="button"
              onClick={() => { setFormError(''); setIsCreateModalOpen(true); }}
              className="flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Question</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6 bg-white p-4 rounded-lg border border-ink-200">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-ink-500 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            placeholder={activeLibrary === 'shared' ? 'Search the question bank...' : 'Search custom questions...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-[40px] pl-10 pr-4 py-2 bg-white border border-ink-300 rounded-md text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto text-xs">
          {activeLibrary !== 'local' && (
            <select value={selectedCompany} onChange={(e) => setSelectedCompany(e.target.value)} aria-label="Company filter" className="px-3 py-2 bg-white border border-ink-300 rounded-md text-ink-800 focus:outline-none focus:border-blue-700">
              <option value="">All Companies (Combined)</option>
              {bankFacets.companies.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
            </select>
          )}
          {activeLibrary !== 'local' && (
            <select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)} className="px-3 py-2 bg-white border border-ink-300 rounded-md text-ink-800 focus:outline-none focus:border-blue-700">
              <option value="">All Categories</option>
              {bankFacets.categories.map((item) => <option key={item.value} value={item.value}>{item.value}</option>)}
            </select>
          )}
          <select value={selectedTopic} onChange={(e) => setSelectedTopic(e.target.value)} className="px-3 py-2 bg-white border border-ink-300 rounded-md text-ink-800 focus:outline-none focus:border-blue-700">
            <option value="">All Topics</option>
            {(activeLibrary !== 'local' ? bankFacets.topics.map((item) => item.value) : Array.from(new Set(questions.map((q) => q.topic)))).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>

          <select
            value={selectedDifficulty}
            onChange={(e) => setSelectedDifficulty(e.target.value)}
            className="px-3 py-2 bg-white border border-ink-300 rounded-md text-ink-800 focus:outline-none focus:border-blue-700"
          >
            <option value="">All Difficulties</option>
            <option value="Easy">Easy</option>
            <option value="Medium">Medium</option>
            <option value="Hard">Hard</option>
          </select>
          {activeLibrary !== 'local' && (
            <select value={bankReviewStatus} onChange={(e) => setBankReviewStatus(e.target.value)} className="px-3 py-2 bg-white border border-ink-300 rounded-md text-ink-800 focus:outline-none focus:border-blue-700" aria-label="Review status">
              <option value="all">All Review Statuses</option>
              <option value="Pending Review">Pending Review</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select>
          )}
        </div>
      </div>

      {/* Questions List */}
      {activeLibrary !== 'local' ? (
        <div className="space-y-4">
          {bankError && <div role="alert" className="rounded-md border border-redpen-200 bg-redpen-50 px-4 py-3 text-sm text-redpen-800">Question bank could not be loaded: {bankError}</div>}
          {bankLoading ? <div className="rounded-lg border border-ink-200 bg-white p-8 text-center text-sm text-ink-600">Loading shared questions…</div> : bankQuestions.length === 0 ? (
            <div className="rounded-lg border border-ink-200 bg-paper-card p-12 text-center">
              <BookOpen className="mx-auto mb-3 h-10 w-10 text-ink-400" aria-hidden="true" />
              <h3 className="font-heading text-sm font-semibold text-ink-900">{bankError ? 'Could not connect to the question bank' : 'No questions match these filters'}</h3>
              <p className="mx-auto mt-1 max-w-lg text-xs text-ink-600">{bankError ? 'Check that the admin API is running and connected to the database containing the imported questions.' : 'Try clearing the search or choosing All Categories, All Topics, and All Review Statuses.'}</p>
            </div>
          ) : (
            <>
              <div className="text-xs text-ink-600 tabular">Showing {((bankPage - 1) * 20) + 1}–{Math.min(bankPage * 20, bankTotal)} of {bankTotal.toLocaleString()} questions</div>
              {canBulkApprove && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-ink-200 bg-white px-5 py-3 text-sm">
                  <label className="flex items-center gap-2 font-medium text-ink-800">
                    <input type="checkbox" className="h-4 w-4 accent-blue-700" checked={pageSelected} disabled={pendingOnPage.length === 0}
                      onChange={event => toggleSelected(pendingOnPage, event.target.checked)} />
                    Select pending on this page
                  </label>
                  <span className="text-ink-600 tabular" aria-live="polite">{selectedIds.length} selected{selectedIds.length >= MAX_SELECTED ? ' (maximum)' : ''}</span>
                  <div className="ml-auto flex flex-wrap gap-2">
                    <button type="button" disabled={selectedIds.length === 0} onClick={() => setBulkSelection({ question_ids: selectedIds })}
                      className="rounded-md bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-40">Approve selected</button>
                    <button type="button" onClick={() => setBulkSelection({ filters: {
                      search: searchQuery, category: selectedCategory, topic: selectedTopic, difficulty: selectedDifficulty,
                      company: selectedCompany, mine: activeLibrary === 'custom',
                    } })} className="rounded-md border border-ink-300 bg-white px-3 py-2 font-semibold text-ink-800 hover:bg-paper-card">Approve all matching filters</button>
                  </div>
                </div>
              )}
              {bankQuestions.map((q) => {
                const isExpanded = expandedId === q.id;
                return <article key={q.id} className="rounded-lg border border-ink-200 bg-white p-5">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                    {q.reviewStatus === 'Pending Review' && <input type="checkbox" className="h-4 w-4 accent-blue-700" aria-label={`Select question: ${q.prompt}`}
                      checked={selectedIds.includes(q.id)} onChange={event => toggleSelected([q.id], event.target.checked)} />}
                    <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 font-semibold text-blue-700">{q.topic}</span>
                    {q.company && <span className="text-ink-600">{q.company}</span>}
                    <span className="text-ink-400">•</span><span className="text-ink-600">{q.difficulty}</span>
                    <span className={`rounded px-2 py-0.5 font-semibold border ${q.reviewStatus === 'Approved' ? 'bg-tick-50 text-tick-800 border-tick-200' : q.reviewStatus === 'Rejected' ? 'bg-redpen-50 text-redpen-800 border-redpen-200' : 'bg-mark-50 text-ink-900 border-mark-300'}`}>{q.reviewStatus || 'Pending Review'}</span>
                    {q.questionType && <span className="text-ink-600">{q.questionType}</span>}
                  </div>
                  <p className="text-sm font-semibold leading-relaxed text-ink-950">{q.prompt}</p>
                  <div className="mt-2.5 flex flex-wrap gap-4">
                    <button type="button" aria-expanded={isExpanded} onClick={() => setExpandedId(isExpanded ? null : q.id)} className="text-xs font-semibold text-blue-700 hover:underline">{isExpanded ? 'Hide details' : 'View options and details'}</button>
                    {q.reviewStatus === 'Pending Review' && (
                      <button type="button" onClick={() => setReviewing(q)} className="text-xs font-semibold text-blue-700 hover:underline">Review question</button>
                    )}
                  </div>
                  {isExpanded && <div className="mt-4 space-y-2 rounded-md border border-ink-200 bg-paper-card p-4 text-xs">
                    {q.options?.length ? <ol className="space-y-1.5 text-ink-800">{q.options.map((option, index) => <li key={`${q.id}-option-${index}`} className={q.correctAnswer === String.fromCharCode(65 + index) ? 'font-semibold text-tick-700' : ''}>{String.fromCharCode(65 + index)}. {option}{q.optionExplanations?.[index] ? <span className="block pl-4 font-normal text-ink-600">{q.optionExplanations[index]}</span> : null}</li>)}</ol> : <div className="space-y-1 text-ink-800"><p><strong>Input:</strong> {q.inputFormat || 'See problem statement'}</p><p><strong>Output:</strong> {q.outputFormat || 'See problem statement'}</p><p><strong>Constraints:</strong> {q.constraints || 'See problem statement'}</p></div>}
                    {q.explanation && <p className="rounded border border-ink-200 bg-white p-2.5 text-ink-700"><strong>Explanation:</strong> {q.explanation}</p>}
                    <p className="text-ink-600"><strong>Review:</strong> Structure {q.structuralStatus || 'Not checked'} · Answer {q.answerStatus || 'Unverified'} · Source {q.sourceStatus || 'Unverified'} · Expert {q.expertReviewStatus || 'Pending'}</p>
                    {(q.provenance || q.source) && <p className="break-words text-ink-600"><strong>Provenance:</strong> {q.provenance || 'Unspecified'}{q.source ? ` · ${q.source}` : ''}</p>}
                  </div>}
                </article>;
              })}
              {bankPages > 1 && <div className="flex items-center justify-center gap-4 py-3"><button type="button" disabled={bankPage <= 1} onClick={() => setBankPage((page) => Math.max(1, page - 1))} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm text-ink-800 hover:bg-paper-card disabled:cursor-not-allowed disabled:opacity-40">Previous</button><span className="text-sm text-ink-600 tabular">Page {bankPage} of {bankPages}</span><button type="button" disabled={bankPage >= bankPages} onClick={() => setBankPage((page) => Math.min(bankPages, page + 1))} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm text-ink-800 hover:bg-paper-card disabled:cursor-not-allowed disabled:opacity-40">Next</button></div>}
            </>
          )}
        </div>
      ) : <div className="space-y-4">
        {filteredQuestions.length === 0 ? (
          <div className="p-16 text-center bg-paper-card border border-ink-200 rounded-lg">
            <BookOpen className="w-10 h-10 text-ink-400 mx-auto mb-3" aria-hidden="true" />
            <h3 className="font-heading text-sm font-semibold text-ink-900">No custom questions found</h3>
            <p className="text-xs text-ink-600 mt-1 max-w-sm mx-auto">
              Click "Create New Question" above to author proprietary assessment questions.
            </p>
          </div>
        ) : (
          filteredQuestions.map((q) => {
            const isExpanded = expandedId === q.id;
            return (
              <div
                key={q.id}
                className="bg-white border border-ink-200 rounded-lg p-5 hover:border-blue-300 transition-colors"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-full font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                        {q.topic}
                      </span>
                      <span className="text-ink-400">•</span>
                      <span className="text-ink-600 font-medium">{q.subTopic}</span>
                      <span className="text-ink-400">•</span>
                      <span className={`px-2 py-0.5 rounded text-xs font-semibold border ${
                        q.difficulty === 'Easy' ? 'bg-tick-50 text-tick-800 border-tick-200' :
                        q.difficulty === 'Medium' ? 'bg-blue-50 text-blue-800 border-blue-200' :
                        'bg-redpen-50 text-redpen-800 border-redpen-200'
                      }`}>
                        {q.difficulty}
                      </span>
                    </div>

                    <p className="text-sm font-semibold text-ink-950 leading-relaxed">
                      {q.prompt}
                    </p>

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : q.id)}
                      className="text-xs font-semibold text-blue-700 hover:underline mt-2.5 inline-block cursor-pointer"
                    >
                      {isExpanded ? 'Hide Options' : 'See More & Options >'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteQuestion(q.id)}
                    className="p-1.5 rounded-md text-ink-500 hover:text-redpen-700 hover:bg-redpen-50 transition-colors cursor-pointer"
                    title="Delete Question"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-3 border-t border-ink-200 text-xs space-y-2 bg-paper-card p-4 rounded-md">
                    <div className="font-semibold text-ink-800 mb-1">Answer Options:</div>
                    <ul className="space-y-1.5 text-ink-700">
                      {q.options?.map((opt, i) => {
                        const optLetter = String.fromCharCode(65 + i);
                        const isCorrect = q.correctAnswer === optLetter || q.correctAnswer === opt;
                        return (
                          <li key={i} className={`flex items-start gap-2 ${isCorrect ? 'text-tick-700 font-semibold' : ''}`}>
                            <span>{optLetter}.</span>
                            <span>{opt}</span>
                            {isCorrect && <Check className="w-3.5 h-3.5 text-tick-700 inline" />}
                          </li>
                        );
                      })}
                    </ul>
                    {q.explanation && (
                      <div className="mt-2 text-ink-700 bg-white p-2.5 rounded border border-ink-200">
                        <strong className="text-ink-900">Explanation:</strong> {q.explanation}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>}

      {/* Create Question Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/45 backdrop-blur-xs">
          <div
            className="bg-white w-full max-w-2xl rounded-lg border border-ink-200 overflow-hidden relative max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-8 py-5 border-b border-ink-200 flex items-center justify-between">
              <h2 className="font-heading text-lg font-semibold text-ink-950">
                Author Custom Question
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                disabled={creating} onClick={() => setIsCreateModalOpen(false)}
                className="text-ink-500 hover:text-ink-950 p-1.5 rounded-md hover:bg-paper-card"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={event => void handleCreateSubmit(event)} className="p-8 overflow-y-auto space-y-4 flex-1 text-xs">
              {formError && <p role="alert" className="text-sm text-redpen-700">{formError}</p>}
              <div>
                <label className="block font-semibold text-ink-800 mb-1.5">Question Prompt *</label>
                <textarea
                  required
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Enter the complete question prompt..."
                  className="w-full p-3 bg-white border border-ink-300 rounded-md text-sm text-ink-950 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-ink-800 mb-1.5">Topic</label>
                  <select
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="w-full p-2.5 bg-white border border-ink-300 rounded-md text-ink-900"
                  >
                    <option value="Java">Java</option>
                    <option value="Javascript">Javascript</option>
                    <option value="DSA">DSA</option>
                    <option value="CS Fundamentals">CS Fundamentals</option>
                    <option value="SQL">SQL</option>
                    <option value="HTML and CSS">HTML and CSS</option>
                    <option value="React">React</option>
                    <option value="Python">Python</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-ink-800 mb-1.5">Sub Topic</label>
                  <input
                    type="text"
                    value={subTopic}
                    onChange={(e) => setSubTopic(e.target.value)}
                    placeholder="e.g. Tags, Variables, OOP"
                    className="w-full p-2.5 bg-white border border-ink-300 rounded-md text-ink-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-ink-800 mb-1.5">Difficulty Level</label>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as any)}
                    className="w-full p-2.5 bg-white border border-ink-300 rounded-md text-ink-900"
                  >
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-ink-800 mb-1.5">Exclusive Tag</label>
                  <input
                    type="text"
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                    placeholder="e.g. CORE, ARCH"
                    className="w-full p-2.5 bg-white border border-ink-300 rounded-md text-ink-900"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-ink-200">
                <label className="block font-semibold text-ink-900">Answer Options *</label>
                <div className="grid grid-cols-1 gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-5 font-semibold text-ink-600">A.</span>
                    <input
                      required
                      type="text"
                      value={optA}
                      onChange={(e) => setOptA(e.target.value)}
                      placeholder="Option A"
                      className="flex-1 p-2 bg-white border border-ink-300 rounded-md text-ink-950"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-5 font-semibold text-ink-600">B.</span>
                    <input
                      required
                      type="text"
                      value={optB}
                      onChange={(e) => setOptB(e.target.value)}
                      placeholder="Option B"
                      className="flex-1 p-2 bg-white border border-ink-300 rounded-md text-ink-950"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-5 font-semibold text-ink-600">C.</span>
                    <input
                      type="text"
                      value={optC}
                      onChange={(e) => setOptC(e.target.value)}
                      placeholder="Option C"
                      className="flex-1 p-2 bg-white border border-ink-300 rounded-md text-ink-950"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-5 font-semibold text-ink-600">D.</span>
                    <input
                      type="text"
                      value={optD}
                      onChange={(e) => setOptD(e.target.value)}
                      placeholder="Option D"
                      className="flex-1 p-2 bg-white border border-ink-300 rounded-md text-ink-950"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block font-semibold text-ink-800 mb-1.5">Correct Option</label>
                  <select
                    value={correctAnswer}
                    onChange={(e) => setCorrectAnswer(e.target.value)}
                    className="w-full p-2.5 bg-white border border-ink-300 rounded-md text-ink-900 font-semibold"
                  >
                    <option value="A">Option A</option>
                    <option value="B">Option B</option>
                    <option value="C">Option C</option>
                    <option value="D">Option D</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-ink-800 mb-1.5">Explanation</label>
                  <input
                    type="text"
                    value={explanation}
                    onChange={(e) => setExplanation(e.target.value)}
                    placeholder="Short rationale..."
                    className="w-full p-2.5 bg-white border border-ink-300 rounded-md text-ink-900"
                  />
                </div>
              </div>

              <div className="pt-4 flex items-center justify-end gap-3 border-t border-ink-200">
                <button
                  type="button"
                  disabled={creating} onClick={() => setIsCreateModalOpen(false)}
                  className="px-5 py-2 border border-ink-300 bg-white hover:bg-paper-card rounded-md text-ink-800 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit" disabled={creating}
                  className="px-6 py-2 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-md"
                >
                  Save Question
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {bulkSelection && <BulkApproveDialog selection={bulkSelection} onClose={() => setBulkSelection(null)} onApproved={(approved, skipped) => {
        setBulkSelection(null);
        setSelectedIds([]);
        setNotice(`${approved.toLocaleString()} ${approved === 1 ? 'question' : 'questions'} approved.${skipped ? ` ${skipped.toLocaleString()} left as they were.` : ''}`);
        setBankPage(1);
        setReload(value => value + 1);
      }} />}
      {reviewing && <QuestionReviewDialog question={reviewing} onClose={() => setReviewing(null)} onReviewed={decision => {
        setSelectedIds(current => current.filter(id => id !== reviewing.id));
        setReviewing(null);
        setNotice(`Question ${decision.toLowerCase()}.`);
        setBankPage(1);
        setReload(value => value + 1);
      }} />}
    </div>
  );
};
