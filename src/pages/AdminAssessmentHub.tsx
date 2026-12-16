import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminNavbar } from '../components/admin/AdminNavbar';
import { MyAssessmentsDashboard } from '../components/admin/MyAssessmentsDashboard';
import { CompanyBasedSection } from '../components/admin/CompanyBasedSection';
import { CreationModeModal } from '../components/admin/CreationModeModal';
import { RoleCatalogSelector } from '../components/admin/RoleCatalogSelector';
import { SectionStepperWizard } from '../components/admin/SectionStepperWizard';
import { SectionTypeModal } from '../components/admin/SectionTypeModal';
import { SectionDetailsView } from '../components/admin/SectionDetailsView';
import { QuestionPickerModal } from '../components/admin/QuestionPickerModal';
import { AIPoweredModal } from '../components/admin/AIPoweredModal';
import { FinalReviewPublish } from '../components/admin/FinalReviewPublish';
import { MyQuestionsManager } from '../components/admin/MyQuestionsManager';
import { TestCreator } from '../components/admin/TestCreator';
import { CustomQuestionUpload } from '../components/admin/CustomQuestionUpload';
import { archiveTrainerTest, deleteTrainerTest, listTrainerTests, saveTrainerTest, type CompanyPatternAssembly, type SectionAssemblySummary } from '../services/adminQuestionBankService';
import type { AdminAssessment, AssessmentSection, QuestionItem, RoleTemplate, SectionType } from '../types/adminAssessment';
import { buildAssessmentDraft, confirmDiscardAssessmentDraft } from '../utils/adminAssessment';

type View = 'dashboard' | 'legacy' | 'upload' | 'catalog' | 'builder' | 'section' | 'review';
const questionStorage = 'learniverse_admin_my_questions';
const draftStorage = 'learniverse_admin_assessments';

function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

type Workspace = 'home' | 'company' | 'questions';

interface AdminAssessmentHubProps {
  hideNavbar?: boolean;
  onDraftDirtyChange?: (dirty: boolean) => void;
  /** When given, the parent owns the section tabs and the hub shows no tab row of its own. */
  workspace?: Workspace;
  onWorkspaceChange?: (next: Workspace) => void;
}

export function AdminAssessmentHub({ hideNavbar = false, onDraftDirtyChange, workspace, onWorkspaceChange }: AdminAssessmentHubProps) {
  const [assessments, setAssessments] = useState<AdminAssessment[]>([]);
  const [storageError, setStorageError] = useState('');
  const [loading, setLoading] = useState(true);
  const [myQuestions, setMyQuestions] = useState(() => stored<QuestionItem[]>(questionStorage, []));
  const [adminUser] = useState(() => {
    const user = stored<{ name?: string; full_name?: string; username?: string } | null>('learniverse_user', null);
    const student = stored<{ name?: string; fullName?: string } | null>('learniverse_student', null);
    return user?.name || user?.full_name || user?.username || student?.name || student?.fullName || 'Admin';
  });
  const [activeNav, setActiveNavState] = useState<Workspace>(workspace ?? 'home');
  const knownWorkspace = useRef(workspace);
  const setActiveNav = useCallback((next: Workspace) => {
    knownWorkspace.current = next;
    setActiveNavState(next);
    onWorkspaceChange?.(next);
  }, [onWorkspaceChange]);
  const [view, setView] = useState<View>('dashboard');
  // A tab change from the parent (which already asked before discarding a draft) lands on that section's list.
  useEffect(() => {
    if (!workspace || workspace === knownWorkspace.current) return;
    knownWorkspace.current = workspace;
    setActiveNavState(workspace);
    setView('dashboard');
  }, [workspace]);
  const [draftId, setDraftId] = useState('');
  const [title, setTitle] = useState('');
  const [sections, setSections] = useState<AssessmentSection[]>([]);
  const [assemblySummary, setAssemblySummary] = useState<SectionAssemblySummary[] | null>(null);
  const [questionBankCompany, setQuestionBankCompany] = useState('');
  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState('');
  const [sectionDirty, setSectionDirty] = useState(false);
  const [savingBuilderDraft, setSavingBuilderDraft] = useState(false);
  const [savedFromBuilder, setSavedFromBuilder] = useState(false);
  const draftSaveInFlight = useRef(false);
  const [legacyAssessment, setLegacyAssessment] = useState<AdminAssessment | null>(null);
  const [editingSectionId, setEditingSectionId] = useState('');
  const [creationOpen, setCreationOpen] = useState(false);
  const [sectionTypeOpen, setSectionTypeOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const editingSection = sections.find(section => section.id === editingSectionId);
  const draftSnapshot = JSON.stringify([title, sections]);
  const editingDraft = view === 'builder' || view === 'section' || view === 'review';
  const draftDirty = editingDraft && (draftSnapshot !== savedDraftSnapshot || sectionDirty);

  useEffect(() => {
    onDraftDirtyChange?.(draftDirty);
    return () => onDraftDirtyChange?.(false);
  }, [draftDirty, onDraftDirtyChange]);

  useEffect(() => {
    if (!draftDirty) return;
    const warnOnUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warnOnUnload);
    return () => window.removeEventListener('beforeunload', warnOnUnload);
  }, [draftDirty]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listTrainerTests();
      const legacy = stored<AdminAssessment[]>(draftStorage, []);
      if (legacy.length && result.items.length === 0) {
        for (const assessment of legacy) await saveTrainerTest(assessment);
        setAssessments((await listTrainerTests()).items);
      } else {
        setAssessments(result.items);
      }
      if (legacy.length) localStorage.removeItem(draftStorage);
      setStorageError('');
    } catch (error) {
      setStorageError(errorText(error, 'Could not load assessments. Try again.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    try {
      localStorage.setItem(questionStorage, JSON.stringify(myQuestions));
    } catch {
      // The shared bank remains available when browser storage is disabled.
    }
  }, [myQuestions]);

  const returnToDashboard = () => {
    setActiveNav('home');
    setView('dashboard');
  };

  const leaveDraft = () => {
    if (draftSaveInFlight.current || (draftDirty && !confirmDiscardAssessmentDraft())) return false;
    returnToDashboard();
    return true;
  };

  const navigateWorkspace = (next: 'home' | 'company' | 'questions', companyFilter = '') => {
    if (leaveDraft()) {
      setQuestionBankCompany(next === 'questions' ? companyFilter : '');
      setActiveNav(next);
    }
  };

  const startDraft = (template?: RoleTemplate) => {
    setCreationOpen(false);
    setSuggestionsOpen(false);
    setAssemblySummary(null);
    setDraftId(crypto.randomUUID());
    setSavedDraftSnapshot(JSON.stringify(['', []]));
    setSavedFromBuilder(false);
    setTitle(template?.title ?? '');
    setSections((template?.sections ?? []).filter(section => section.type === 'MCQ' || section.type === 'Coding' || section.type === 'SQL' || section.type === 'Written').map(section => ({
      ...section,
      id: crypto.randomUUID(), selectedQuestionIds: [], questionBreakdown: [], questionsCount: 0, score: 0,
      marksPerQuestion: Math.round((section.score / (section.questionsCount || 1) || 1) * 100) / 100,
    })));
    setActiveNav('home');
    setView('builder');
  };

  const startCompanyDraft = (assembly: CompanyPatternAssembly) => {
    setCreationOpen(false);
    setSuggestionsOpen(false);
    setDraftId(crypto.randomUUID());
    setSavedDraftSnapshot(JSON.stringify(['', []]));
    setSavedFromBuilder(false);
    setTitle(assembly.title);
    setSections(assembly.sections);
    setAssemblySummary(assembly.assembly_summary);
    setActiveNav('home');
    setView('builder');
  };

  const editAssessment = (assessment: AdminAssessment) => {
    setAssemblySummary(null);
    if (assessment.status !== 'Draft') {
      setLegacyAssessment(assessment);
      setView('legacy');
      return;
    }
    setDraftId(assessment.id);
    setTitle(assessment.title);
    setSections(assessment.sections);
    setSavedDraftSnapshot(JSON.stringify([assessment.title, assessment.sections]));
    setSavedFromBuilder(false);
    setView('builder');
  };

  const addSection = (type: SectionType) => {
    const defaultNames: Partial<Record<SectionType, string>> = {
      MCQ: 'Multiple choice',
      Coding: 'Coding',
      SQL: 'SQL Queries',
      Written: 'Written Communication',
    };
    const section: AssessmentSection = {
      id: crypto.randomUUID(), name: defaultNames[type] ?? type, type,
      timeLimit: 25, marksPerQuestion: 1, score: 0, questionsCount: 0, questionBreakdown: [], selectedQuestionIds: [],
    };
    setSections(current => [...current, section]);
    setSectionTypeOpen(false);
    setEditingSectionId(section.id);
    setView('section');
  };

  const selectQuestions = (questions: QuestionItem[], toggle = false) => {
    setSections(current => {
      const unavailable = new Set(current.filter(s => s.id !== editingSectionId).flatMap(s => s.selectedQuestionIds ?? []));
      return current.map(section => {
        if (section.id !== editingSectionId) return section;
        const ids = new Set(section.selectedQuestionIds ?? []);
        const breakdown = ids.size ? section.questionBreakdown.map(item => ({ ...item })) : [];
        for (const question of questions) {
          if (unavailable.has(question.id) || question.reviewStatus !== 'Approved') continue;
          const selected = ids.has(question.id);
          if (selected && !toggle) continue;
          if (selected) ids.delete(question.id); else ids.add(question.id);
          const group = breakdown.find(item => item.topic === question.topic && item.difficulty === question.difficulty);
          if (group) group.count += selected ? -1 : 1;
          else if (!selected) breakdown.push({
            id: JSON.stringify([question.topic, question.difficulty]), topic: question.topic,
            subTopic: question.subTopic, difficulty: question.difficulty, tags: question.tags, count: 1,
          });
        }
        return { ...section, selectedQuestionIds: [...ids], questionBreakdown: breakdown.filter(item => item.count > 0),
          questionsCount: ids.size, score: Math.round(ids.size * (section.marksPerQuestion ?? 1) * 100) / 100 };
      });
    });
  };

  const persistAssessment = async (assessment: AdminAssessment) => {
    try {
      await saveTrainerTest(assessment);
      setAssessments(current => [assessment, ...current.filter(item => item.id !== assessment.id)]);
      setStorageError('');
      return true;
    } catch (error) {
      setStorageError(errorText(error, 'Could not save the assessment.'));
      return false;
    }
  };

  const save = async (assessment: AdminAssessment) => {
    if (!await persistAssessment(assessment)) return false;
    returnToDashboard();
    return true;
  };

  const saveBuilderDraft = async () => {
    if (draftSaveInFlight.current || title.trim().length < 2) return;
    draftSaveInFlight.current = true;
    setSavingBuilderDraft(true);
    try {
      if (await persistAssessment(buildAssessmentDraft(draftId, title, sections))) {
        setSavedDraftSnapshot(draftSnapshot);
        setSavedFromBuilder(true);
      }
    } finally {
      draftSaveInFlight.current = false;
      setSavingBuilderDraft(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteTrainerTest(id);
      setAssessments(current => current.filter(assessment => assessment.id !== id));
      setStorageError('');
    } catch (error) {
      setStorageError(errorText(error, 'Could not delete the assessment.'));
    }
  };

  const archive = async (id: string) => {
    try {
      const result = await archiveTrainerTest(id);
      setAssessments(current => current.map(assessment => assessment.id === id ? { ...assessment, status: result.status } : assessment));
      setStorageError('');
    } catch (error) {
      setStorageError(errorText(error, 'Could not archive the assessment.'));
    }
  };

  return (
    <div className={hideNavbar ? 'w-full bg-white text-ink-950' : 'min-h-screen bg-white text-ink-950'}>
      {!hideNavbar && <AdminNavbar userName={adminUser} activeNav={activeNav} onNavChange={navigateWorkspace} />}
      <main>
        {hideNavbar && !workspace && (
          <nav aria-label="Assessment workspace" className="flex flex-wrap gap-2 border-b border-ink-200 px-4 pb-3.5 mb-2">
            <button type="button" aria-pressed={activeNav === 'home'} onClick={leaveDraft} className="rounded-md px-3.5 py-2 text-sm font-medium text-ink-700 hover:text-blue-700 aria-pressed:bg-blue-50 aria-pressed:text-blue-700 aria-pressed:font-semibold transition-colors">Assessments</button>
            <button type="button" aria-pressed={activeNav === 'company'} onClick={() => navigateWorkspace('company')} className="rounded-md px-3.5 py-2 text-sm font-medium text-ink-700 hover:text-blue-700 aria-pressed:bg-blue-50 aria-pressed:text-blue-700 aria-pressed:font-semibold transition-colors">Company-Based</button>
            <button type="button" aria-pressed={activeNav === 'questions'} onClick={() => navigateWorkspace('questions')} className="rounded-md px-3.5 py-2 text-sm font-medium text-ink-700 hover:text-blue-700 aria-pressed:bg-blue-50 aria-pressed:text-blue-700 aria-pressed:font-semibold transition-colors">Question Bank</button>
          </nav>
        )}
        {storageError && <p role="alert" className="mx-auto mt-4 max-w-6xl rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{storageError}</p>}
        {activeNav === 'company' ? (
          <CompanyBasedSection
            onPatternAssembled={startCompanyDraft}
            onBrowseQuestionBank={(filter) => navigateWorkspace('questions', filter?.company ?? '')}
          />
        ) : activeNav === 'questions' ? (
          <MyQuestionsManager questions={myQuestions} initialCompany={questionBankCompany}
            onDeleteQuestion={id => setMyQuestions(current => current.filter(item => item.id !== id))}
            onUpdateQuestion={item => setMyQuestions(current => current.map(old => old.id === item.id ? item : old))} />
        ) : <>
          {view === 'dashboard' && <MyAssessmentsDashboard assessments={assessments} loading={loading}
            onCreateClick={() => setCreationOpen(true)} onEditAssessment={editAssessment}
            onDeleteAssessment={remove} onArchiveAssessment={archive} onRefresh={refresh} />}
          {view === 'legacy' && legacyAssessment && <TestCreator editingAssessment={legacyAssessment} authorName={adminUser}
            onBack={returnToDashboard} onSave={save} onUploadedTestCreated={() => { returnToDashboard(); void refresh(); }} />}
          {view === 'upload' && <CustomQuestionUpload initialTitle="" onBack={returnToDashboard}
            onCreated={() => { returnToDashboard(); void refresh(); }} />}
          {view === 'catalog' && <RoleCatalogSelector onBack={returnToDashboard} onSelectRole={startDraft} />}
          {view === 'builder' && <SectionStepperWizard roleTitle={title} onTitleChange={setTitle} sections={sections}
            assemblySummary={assemblySummary}
            onBack={leaveDraft} onUpdateSections={setSections} onOpenCreateSectionType={() => setSectionTypeOpen(true)}
            onSaveDraft={saveBuilderDraft} savingDraft={savingBuilderDraft} draftSaved={savedFromBuilder && !draftDirty}
            onEditSection={section => { setEditingSectionId(section.id); setView('section'); }}
            onProceedToReview={() => { if (!draftSaveInFlight.current) setView('review'); }} />}
          {view === 'section' && editingSection && <SectionDetailsView key={editingSection.id} section={editingSection}
            onBack={() => setView('builder')} onOpenQuestionPicker={() => setPickerOpen(true)}
            onDirtyChange={setSectionDirty}
            onSave={updated => setSections(current => current.map(section => section.id === updated.id ? updated : section))} />}
          {view === 'review' && <FinalReviewPublish draftId={draftId} roleTitle={title} sections={sections}
            onSaveDraft={save} onBackToSections={() => setView('builder')}
            onDraftStored={() => setSavedDraftSnapshot(draftSnapshot)}
            onReturnToAssessments={() => { returnToDashboard(); void refresh(); }} />}
        </>}
      </main>
      <CreationModeModal isOpen={creationOpen} onClose={() => setCreationOpen(false)}
        onSelectCompanyBased={() => { setCreationOpen(false); if (leaveDraft()) setActiveNav('company'); }}
        onSelectCustom={() => startDraft()} onSelectRoleBased={() => { setCreationOpen(false); setView('catalog'); }}
        onSelectAIPowered={() => { setCreationOpen(false); setSuggestionsOpen(true); }}
        onSelectWorkbook={() => { setCreationOpen(false); setView('upload'); }} />
      <SectionTypeModal isOpen={sectionTypeOpen} onClose={() => setSectionTypeOpen(false)} onSelectType={addSection} />
      {editingSection && pickerOpen && <QuestionPickerModal isOpen onClose={() => setPickerOpen(false)}
        sectionTitle={editingSection.name} sectionType={editingSection.type}
        onAddQuestion={question => selectQuestions([question], true)} onAddQuestions={selectQuestions}
        selectedQuestionIds={editingSection.selectedQuestionIds ?? []}
        unavailableQuestionIds={sections.filter(section => section.id !== editingSection.id).flatMap(section => section.selectedQuestionIds ?? [])} />}
      <AIPoweredModal isOpen={suggestionsOpen} onClose={() => setSuggestionsOpen(false)} onGenerate={startDraft} />
    </div>
  );
}

export default AdminAssessmentHub;
