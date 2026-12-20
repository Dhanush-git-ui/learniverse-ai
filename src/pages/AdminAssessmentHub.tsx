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
import { CustomQuestionUpload } from '../components/admin/CustomQuestionUpload';
import { CdcTrainingTests } from '../components/admin/CdcTrainingTests';
import { CollegeTests } from '../components/admin/CollegeTests';
import { archiveTrainerTest, deleteTrainerTest, getAdminQuestionPage, listTrainerTests, saveTrainerTest, type CompanyPatternAssembly, type SectionAssemblySummary } from '../services/adminQuestionBankService';
import type { AdminAssessment, AssessmentSection, QuestionItem, RoleTemplate, SectionType } from '../types/adminAssessment';
import { buildAssessmentDraft, confirmDiscardAssessmentDraft, copySectionsForDraft, sectionIssue } from '../utils/adminAssessment';

type View = 'dashboard' | 'upload' | 'cdc' | 'college' | 'catalog' | 'builder' | 'section' | 'review';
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
  // The revision of the draft as this admin last loaded or saved it (none for a new draft).
  const [draftRevision, setDraftRevision] = useState<number | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [sections, setSections] = useState<AssessmentSection[]>([]);
  const [assemblySummary, setAssemblySummary] = useState<SectionAssemblySummary[] | null>(null);
  const [questionBankCompany, setQuestionBankCompany] = useState('');
  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState('');
  const [sectionDirty, setSectionDirty] = useState(false);
  const [savingBuilderDraft, setSavingBuilderDraft] = useState(false);
  const [savedFromBuilder, setSavedFromBuilder] = useState(false);
  const draftSaveInFlight = useRef(false);
  const [reviewStep, setReviewStep] = useState<'review' | 'schedule'>('review');
  const [autoFilling, setAutoFilling] = useState(false);
  const [autoFillMessage, setAutoFillMessage] = useState('');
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
      // Drafts an older version kept in this browser move to the server one by one. Any that
      // cannot be saved stay here, so nothing is lost; the server keeps every one as a draft.
      const legacy = stored<AdminAssessment[]>(draftStorage, []);
      const known = new Set(result.items.map(item => item.id));
      const kept: AdminAssessment[] = [];
      for (const assessment of legacy) {
        if (known.has(assessment.id)) continue;
        try {
          await saveTrainerTest({ ...assessment, status: 'Draft' });
        } catch {
          kept.push(assessment);
        }
      }
      if (kept.length) localStorage.setItem(draftStorage, JSON.stringify(kept));
      else if (legacy.length) localStorage.removeItem(draftStorage);
      setAssessments(legacy.length > kept.length ? (await listTrainerTests()).items : result.items);
      setStorageError(kept.length
        ? `${kept.length} draft${kept.length === 1 ? '' : 's'} saved in this browser could not be moved to the server. They are kept here; check their questions are approved.`
        : '');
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

  const openBuilder = (nextTitle: string, nextSections: AssessmentSection[], summary: SectionAssemblySummary[] | null = null) => {
    setCreationOpen(false);
    setSuggestionsOpen(false);
    setAssemblySummary(summary);
    setAutoFillMessage('');
    setDraftId(crypto.randomUUID());
    setDraftRevision(undefined);
    setSavedDraftSnapshot(JSON.stringify(['', []]));
    setSavedFromBuilder(false);
    setTitle(nextTitle);
    setSections(nextSections);
    setActiveNav('home');
    setView('builder');
  };

  const startDraft = (template?: RoleTemplate) => {
    openBuilder(template?.title ?? '', (template?.sections ?? []).filter(section => section.type === 'MCQ' || section.type === 'Coding' || section.type === 'SQL' || section.type === 'Written').map(section => ({
      ...section,
      id: crypto.randomUUID(), selectedQuestionIds: [], questionBreakdown: [], questionsCount: 0, score: 0,
      // Keep what the template asks for so the builder can show shortfalls and auto-fill them.
      targetQuestionsCount: section.questionsCount || undefined,
      targetBreakdown: section.questionBreakdown.map(item => ({ ...item })),
      marksPerQuestion: Math.round((section.score / (section.questionsCount || 1) || 1) * 100) / 100,
    })));
  };

  const duplicateAssessment = (assessment: AdminAssessment) => {
    openBuilder(`${assessment.title} (copy)`.slice(0, 200), copySectionsForDraft(assessment.sections));
  };

  const startCompanyDraft = (assembly: CompanyPatternAssembly) => {
    openBuilder(assembly.title, assembly.sections, assembly.assembly_summary);
  };

  const editAssessment = (assessment: AdminAssessment) => {
    // Only drafts are editable; a published test is frozen and can be duplicated instead.
    if (assessment.status !== 'Draft') return;
    setAssemblySummary(null);
    setAutoFillMessage('');
    setDraftId(assessment.id);
    setDraftRevision(assessment.revision ?? 0);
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
      useSectionTimer: sections.length > 0 && sections.every(item => item.useSectionTimer),
    };
    setSections(current => [...current, section]);
    setSectionTypeOpen(false);
    setEditingSectionId(section.id);
    setView('section');
  };

  const addQuestionsTo = (sectionId: string, questions: QuestionItem[], toggle = false) => {
    setSections(current => {
      const unavailable = new Set(current.filter(s => s.id !== sectionId).flatMap(s => s.selectedQuestionIds ?? []));
      return current.map(section => {
        if (section.id !== sectionId) return section;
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

  const selectQuestions = (questions: QuestionItem[], toggle = false) => addQuestionsTo(editingSectionId, questions, toggle);

  const removeQuestion = (sectionId: string, questionId: string, topic?: string, difficulty?: string) => {
    setSections(current => current.map(section => {
      if (section.id !== sectionId) return section;
      const ids = (section.selectedQuestionIds ?? []).filter(id => id !== questionId);
      const breakdown = section.questionBreakdown
        .map(item => item.topic === topic && item.difficulty === difficulty ? { ...item, count: item.count - 1 } : item)
        .filter(item => item.count > 0);
      return { ...section, selectedQuestionIds: ids, questionBreakdown: breakdown, questionsCount: ids.length,
        score: Math.round(ids.length * (section.marksPerQuestion ?? 1) * 100) / 100 };
    }));
  };

  const questionTypeFor = (type: AssessmentSection['type']) => type === 'Coding' ? 'coding' : type === 'SQL' ? 'sql' : type === 'Written' ? 'written' : 'mcq';

  /** Draws approved questions to match each template section's topic and difficulty mix. */
  const autoFill = async (onlySectionId?: string) => {
    if (autoFilling) return;
    setAutoFilling(true);
    setAutoFillMessage('');
    const taken = new Set(sections.flatMap(section => section.selectedQuestionIds ?? []));
    const added = new Map<string, QuestionItem[]>();
    const shortages: string[] = [];
    try {
      for (const section of sections) {
        if (onlySectionId && section.id !== onlySectionId) continue;
        if (!section.targetBreakdown?.length || !sectionIssue(section)) continue;
        const picked: QuestionItem[] = [];
        let room = (section.targetQuestionsCount ?? Infinity) - (section.selectedQuestionIds?.length ?? 0);
        for (const row of section.targetBreakdown) {
          const have = section.questionBreakdown.filter(item => item.topic === row.topic && item.difficulty === row.difficulty)
            .reduce((sum, item) => sum + item.count, 0);
          let need = Math.min(row.count - have, room);
          // Exact topic first, then any question that mentions the topic.
          for (const filter of [{ topic: row.topic }, { search: row.topic }]) {
            if (need <= 0) break;
            const { items } = await getAdminQuestionPage({
              ...filter, difficulty: row.difficulty, questionType: questionTypeFor(section.type),
              status: 'Approved', sample: true, pageSize: Math.min(need, 100), excludeIds: [...taken],
            });
            const fresh = items.filter(item => !taken.has(item.id)).slice(0, need);
            for (const item of fresh) {
              taken.add(item.id);
              picked.push(item);
            }
            need -= fresh.length;
            room -= fresh.length;
          }
          if (need > 0) shortages.push(`${need} ${row.topic} (${row.difficulty})`);
        }
        added.set(section.id, picked);
      }
      for (const [sectionId, items] of added) addQuestionsTo(sectionId, items);
      const total = [...added.values()].reduce((sum, items) => sum + items.length, 0);
      setAutoFillMessage(`Added ${total} approved question${total === 1 ? '' : 's'}.`
        + (shortages.length ? ` The bank had no more approved questions for: ${shortages.join(', ')}. Choose the rest by hand.` : ''));
    } catch (error) {
      setAutoFillMessage(errorText(error, 'Could not reach the question bank. Try again.'));
    } finally {
      setAutoFilling(false);
    }
  };

  const goToStep = (step: 'review' | 'schedule') => {
    if (draftSaveInFlight.current) return;
    setReviewStep(step);
    setView('review');
  };

  const persistAssessment = async (assessment: AdminAssessment) => {
    try {
      const saved = await saveTrainerTest({ ...assessment, revision: draftRevision });
      setDraftRevision(saved.revision);
      const stored = { ...assessment, revision: saved.revision };
      setAssessments(current => [stored, ...current.filter(item => item.id !== assessment.id)]);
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
            onCreateClick={() => setCreationOpen(true)} onEditAssessment={editAssessment} onDuplicateAssessment={duplicateAssessment}
            onDeleteAssessment={remove} onArchiveAssessment={archive} onRefresh={refresh} />}
          {view === 'upload' && <CustomQuestionUpload initialTitle="" onBack={returnToDashboard}
            onCreated={() => { returnToDashboard(); void refresh(); }} />}
          {view === 'cdc' && <CdcTrainingTests onBack={returnToDashboard}
            onCreated={() => { returnToDashboard(); void refresh(); }} />}
          {view === 'college' && <CollegeTests onBack={() => { returnToDashboard(); void refresh(); }} />}
          {view === 'catalog' && <RoleCatalogSelector onBack={returnToDashboard} onSelectRole={startDraft} />}
          {view === 'builder' && <SectionStepperWizard roleTitle={title} onTitleChange={setTitle} sections={sections}
            assemblySummary={assemblySummary}
            onBack={leaveDraft} onUpdateSections={setSections} onOpenCreateSectionType={() => setSectionTypeOpen(true)}
            onSaveDraft={saveBuilderDraft} savingDraft={savingBuilderDraft} draftSaved={savedFromBuilder && !draftDirty}
            onEditSection={section => { setEditingSectionId(section.id); setView('section'); }}
            onGoToStep={goToStep} onAutoFill={() => void autoFill()} autoFilling={autoFilling} autoFillMessage={autoFillMessage} />}
          {view === 'section' && editingSection && <SectionDetailsView key={editingSection.id} section={editingSection}
            onBack={() => setView('builder')} onOpenQuestionPicker={() => setPickerOpen(true)}
            onDirtyChange={setSectionDirty}
            onAutoFill={() => void autoFill(editingSection.id)} autoFilling={autoFilling} autoFillMessage={autoFillMessage}
            onSave={updated => setSections(current => current.map(section => section.id === updated.id ? updated : section))} />}
          {view === 'review' && <FinalReviewPublish key={reviewStep} draftId={draftId} roleTitle={title} sections={sections}
            revision={draftRevision}
            initialStep={reviewStep} onRemoveQuestion={removeQuestion}
            onSaveDraft={save} onBackToSections={() => setView('builder')}
            onDraftStored={revision => { setDraftRevision(revision); setSavedDraftSnapshot(draftSnapshot); }}
            onReturnToAssessments={() => { returnToDashboard(); void refresh(); }} />}
        </>}
      </main>
      <CreationModeModal isOpen={creationOpen} onClose={() => setCreationOpen(false)}
        onSelectCompanyBased={() => { setCreationOpen(false); if (leaveDraft()) setActiveNav('company'); }}
        onSelectCustom={() => startDraft()} onSelectRoleBased={() => { setCreationOpen(false); setView('catalog'); }}
        onSelectAIPowered={() => { setCreationOpen(false); setSuggestionsOpen(true); }}
        onSelectWorkbook={() => { setCreationOpen(false); setView('upload'); }}
        onSelectCdcTraining={() => { setCreationOpen(false); setView('cdc'); }}
        onSelectCollegeTest={() => { setCreationOpen(false); setView('college'); }} />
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
