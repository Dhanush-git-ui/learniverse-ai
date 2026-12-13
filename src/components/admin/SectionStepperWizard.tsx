import React, { useState } from 'react';
import { 
  ArrowLeft, 
  Layers, 
  Clock, 
  Eye, 
  UserPlus, 
  Plus, 
  GripVertical, 
  HelpCircle, 
  MoreVertical, 
  Trash2, 
  Copy, 
  Edit3, 
  ChevronRight,
  ArrowRight,
  ClipboardList,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import { AssessmentSection } from '../../types/adminAssessment';
import type { SectionAssemblySummary } from '../../services/adminQuestionBankService';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

interface SectionStepperWizardProps {
  roleTitle: string;
  onTitleChange: (value: string) => void;
  sections: AssessmentSection[];
  assemblySummary?: SectionAssemblySummary[] | null;
  onBack: () => void;
  onUpdateSections: (sections: AssessmentSection[]) => void;
  onOpenCreateSectionType: () => void;
  onEditSection: (section: AssessmentSection) => void;
  onProceedToReview: () => void;
  onSaveDraft: () => void;
  savingDraft: boolean;
  draftSaved: boolean;
}

export const SectionStepperWizard: React.FC<SectionStepperWizardProps> = ({
  roleTitle = 'Full Stack Developer',
  onTitleChange,
  sections,
  assemblySummary,
  onBack,
  onUpdateSections,
  onOpenCreateSectionType,
  onEditSection,
  onProceedToReview,
  onSaveDraft,
  savingDraft,
  draftSaved,
}) => {
  const [activeMenuSectionId, setActiveMenuSectionId] = useState<string | null>(null);

  // Compute aggregate totals
  const totalSections = sections.length;
  const totalTime = sections.reduce((sum, s) => sum + (s.timeLimit || 0), 0);
  const totalScore = sections.reduce((sum, s) => sum + (s.score || 0), 0);

  // Delete section
  const handleDeleteSection = (id: string) => {
    onUpdateSections(sections.filter(s => s.id !== id));
    setActiveMenuSectionId(null);
  };

  // Duplicate section
  const handleDuplicateSection = (sec: AssessmentSection) => {
    const dup: AssessmentSection = {
      ...sec,
      id: crypto.randomUUID(),
      name: `${sec.name} (Copy)`,
      selectedQuestionIds: [],
      questionBreakdown: [],
      questionsCount: 0,
      score: 0,
    };
    onUpdateSections([...sections, dup]);
    setActiveMenuSectionId(null);
  };

  // Move section position
  const handleMove = (index: number, direction: 'up' | 'down') => {
    const newIdx = direction === 'up' ? index - 1 : index + 1;
    if (newIdx < 0 || newIdx >= sections.length) return;
    const reordered = [...sections];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(newIdx, 0, moved);
    onUpdateSections(reordered);
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-6 py-6 pb-20">
      {/* Top Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-ink-200">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Go back"
            onClick={onBack}
            className="p-2 rounded-md text-ink-600 hover:text-blue-700 hover:bg-paper-card transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <label className="w-full min-w-64 space-y-1 text-sm font-medium text-ink-900">
            Assessment name
            <Input placeholder="For example, DSA placement screening" value={roleTitle} maxLength={200} onChange={event => onTitleChange(event.target.value)} />
          </label>
        </div>

        {/* Aggregate Stats Badges */}
        <div className="flex flex-wrap items-center gap-6 text-sm text-ink-600 tabular">
          <div className="flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <span>Total Sections: <strong className="font-semibold text-ink-950">{totalSections}</strong></span>
          </div>
          <div className="flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <span>Total Time: <strong className="font-semibold text-ink-950">{totalTime} mins</strong></span>
          </div>
          <div className="flex items-center gap-1.5">
            <ClipboardList className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <span>Total Score: <strong className="font-semibold text-ink-950">{totalScore}</strong></span>
          </div>
        </div>
      </div>

      {/* Stepper Navigation Bar */}
      <div className="flex items-center justify-center py-7">
        <div className="flex flex-wrap items-center gap-3">
          {/* Step 1: Section Details (Active) */}
          <div className="flex items-center gap-2 px-4 py-1.5 rounded-full border border-blue-700 bg-blue-50 text-blue-700 text-xs font-semibold">
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>1. Section Details</span>
          </div>

          <ChevronRight className="w-4 h-4 text-ink-500" aria-hidden="true" />

          {/* Step 2: Final Review */}
          <button
            type="button"
            onClick={onProceedToReview}
            className="flex items-center gap-2 px-4 py-1.5 rounded-full border border-ink-300 bg-white text-ink-700 hover:text-blue-700 hover:border-blue-300 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>2. Final Review</span>
          </button>

          <ChevronRight className="w-4 h-4 text-ink-500" aria-hidden="true" />

          {/* Step 3: Publish & Invite */}
          <div className="flex items-center gap-2 px-4 py-1.5 rounded-full border border-ink-200 bg-paper-card text-ink-600 text-xs font-medium">
            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>3. Schedule and assign</span>
          </div>
        </div>
      </div>

      {/* Main Section Content */}
      <div className="space-y-6">
        {assemblySummary && assemblySummary.length > 0 && (
          <div role="status" className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs text-ink-900 space-y-2">
            <p className="font-semibold text-sm text-ink-950">
              Combined Pool Assembly Summary
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {assemblySummary.map(item => (
                <div key={item.section_name} className="rounded border border-blue-200 bg-white px-3 py-2">
                  <div className="font-semibold text-ink-950">{item.section_name}</div>
                  <div className="mt-0.5 text-ink-700 tabular-nums">
                    Filled {item.filled_count} / {item.target_count} approved
                    {item.shortage > 0 && ` (${item.pending_pool_count} pending in pool)`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* Section Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-lg font-semibold text-ink-950">
              Select & Create Sections
            </h2>
            <p className="text-xs text-ink-600 mt-0.5">
              Open a section to set its duration, marks, and questions. Use the arrows to change the order.
            </p>
          </div>

          <Button type="button" size="sm" onClick={onOpenCreateSectionType}>
            <Plus className="w-4 h-4 mr-1.5" />
            <span>Create New Section</span>
          </Button>
        </div>

        {/* Selected Sections Subtitle */}
        <div className="pt-2">
          <div className="font-heading text-xs font-semibold text-ink-700 mb-3">
            Selected Sections
          </div>

          {/* Table Header Labels */}
          <div className="grid grid-cols-12 gap-4 px-5 py-2.5 text-xs font-semibold text-ink-600 border-b border-ink-200">
            <div className="col-span-5">Section Name</div>
            <div className="col-span-2 text-center">Number of Questions</div>
            <div className="col-span-2 text-center">Time</div>
            <div className="col-span-1 text-center">Type</div>
            <div className="col-span-1 text-center">Score</div>
            <div className="col-span-1 text-center">Action</div>
          </div>

          {/* Section Rows */}
          <div className="space-y-3 mt-3">
            {sections.length === 0 ? (
              <div className="p-12 text-center bg-paper-card border border-dashed border-ink-300 rounded-lg text-ink-600 text-sm">
                No sections added yet. Click <strong>Create New Section</strong> above to add modules.
              </div>
            ) : (
              sections.map((sec, index) => (
                <div
                  key={sec.id}
                  className="grid grid-cols-12 gap-4 items-center px-4 py-3.5 bg-white border border-ink-200 rounded-lg hover:border-blue-300 transition-colors group relative"
                >
                  {/* Grip & Name (col 5) */}
                  <div className="col-span-5 flex items-center gap-3">
                    <div className="flex items-center gap-1 text-ink-500">
                      <div className="flex flex-col">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => handleMove(index, 'up')}
                          className="hover:text-blue-700 disabled:opacity-25 cursor-pointer p-0.5"
                          title="Move up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={index === sections.length - 1}
                          onClick={() => handleMove(index, 'down')}
                          className="hover:text-blue-700 disabled:opacity-25 cursor-pointer p-0.5"
                          title="Move down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                      <GripVertical className="w-4 h-4 cursor-grab" aria-hidden="true" />
                    </div>
                    <button
                      type="button"
                      onClick={() => onEditSection(sec)}
                      className="font-semibold text-sm text-ink-950 hover:text-blue-700 cursor-pointer transition-colors text-left"
                      title="Click to view & edit Section Details"
                    >
                      <span>{sec.name}</span>
                      {sec.ruleSummary && (
                        <span className="mt-0.5 block text-xs font-normal text-ink-600">{sec.ruleSummary}</span>
                      )}
                    </button>
                  </div>

                  {/* Number of Questions (col 2) */}
                  <div className="col-span-2 flex items-center justify-center gap-1.5 text-xs text-ink-700 tabular">
                    <HelpCircle className="w-3.5 h-3.5 text-ink-500" aria-hidden="true" />
                    <span>
                      {sec.targetQuestionsCount
                        ? `${sec.questionsCount} / ${sec.targetQuestionsCount} Questions`
                        : `${sec.questionsCount} Questions`}
                    </span>
                  </div>

                  {/* Time (col 2) */}
                  <div className="col-span-2 flex items-center justify-center gap-1.5 text-xs text-ink-700 tabular">
                    <Clock className="w-3.5 h-3.5 text-ink-500" aria-hidden="true" />
                    <span>{sec.timeLimit} min.</span>
                  </div>

                  {/* Type Badge (col 1) */}
                  <div className="col-span-1 flex items-center justify-center">
                    <span className="px-2.5 py-0.5 rounded bg-blue-50 text-blue-800 text-xs font-semibold border border-blue-200">
                      {sec.type}
                    </span>
                  </div>

                  {/* Score (col 1) */}
                  <div className="col-span-1 text-center font-semibold text-xs text-ink-900 tabular">
                    {sec.score}
                  </div>

                  {/* Action Menu (col 1) */}
                  <div className="col-span-1 flex items-center justify-center relative">
                    <button
                      type="button"
                      aria-label={`Section actions for ${sec.name}`}
                      onClick={() => setActiveMenuSectionId(activeMenuSectionId === sec.id ? null : sec.id)}
                      className="p-1.5 rounded-md text-ink-600 hover:text-blue-700 hover:bg-paper-card transition-colors cursor-pointer"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>

                    {/* Popover Action Menu */}
                    {activeMenuSectionId === sec.id && (
                      <div
                        className="absolute right-2 top-8 w-44 bg-white border border-ink-200 rounded-md shadow-md py-1 z-30 text-left text-xs font-medium text-ink-800"
                        onMouseLeave={() => setActiveMenuSectionId(null)}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onEditSection(sec);
                            setActiveMenuSectionId(null);
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-paper-card text-ink-800 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-blue-700" />
                          <span>Configure Questions</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateSection(sec)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-paper-card text-ink-800 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-ink-600" />
                          <span>Duplicate Section</span>
                        </button>
                        <div className="border-t border-ink-200 my-1" />
                        <button
                          type="button"
                          onClick={() => handleDeleteSection(sec.id)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-redpen-50 text-redpen-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Section</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Bottom Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-8 border-t border-ink-200">
          <Button type="button" variant="outline" onClick={onBack}>
            &larr; Back to assessments
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            {draftSaved && <span role="status" className="text-xs text-ink-600">Draft saved</span>}
            <Button type="button" variant="outline" disabled={savingDraft || roleTitle.trim().length < 2} onClick={onSaveDraft}>
              {savingDraft ? 'Saving draft…' : 'Save as draft'}
            </Button>
            <Button type="button" disabled={savingDraft} onClick={onProceedToReview}>
              Proceed to Final Review <ArrowRight className="ml-2 w-4 h-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
