import React from 'react';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Copy, Edit3, MoreVertical, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { AssessmentSection } from '../../types/adminAssessment';
import type { SectionAssemblySummary } from '../../services/adminQuestionBankService';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AssessmentStepper, type AssessmentStep } from './AssessmentStepper';
import { assessmentBlockers, MAX_ASSESSMENT_MINUTES, sectionIssue } from '../../utils/adminAssessment';

interface SectionStepperWizardProps {
  roleTitle: string;
  onTitleChange: (value: string) => void;
  sections: AssessmentSection[];
  assemblySummary?: SectionAssemblySummary[] | null;
  onBack: () => void;
  onUpdateSections: (sections: AssessmentSection[]) => void;
  onOpenCreateSectionType: () => void;
  onEditSection: (section: AssessmentSection) => void;
  onGoToStep: (step: Exclude<AssessmentStep, 'sections'>) => void;
  onSaveDraft: () => void;
  savingDraft: boolean;
  draftSaved: boolean;
  onAutoFill?: () => void;
  autoFilling?: boolean;
  autoFillMessage?: string;
}

export const SectionStepperWizard: React.FC<SectionStepperWizardProps> = ({
  roleTitle,
  onTitleChange,
  sections,
  assemblySummary,
  onBack,
  onUpdateSections,
  onOpenCreateSectionType,
  onEditSection,
  onGoToStep,
  onSaveDraft,
  savingDraft,
  draftSaved,
  onAutoFill,
  autoFilling = false,
  autoFillMessage = '',
}) => {
  const totalTime = sections.reduce((sum, s) => sum + (s.timeLimit || 0), 0);
  const totalScore = Math.round(sections.reduce((sum, s) => sum + (s.score || 0), 0) * 100) / 100;
  const totalQuestions = sections.reduce((sum, s) => sum + (s.selectedQuestionIds?.length ?? 0), 0);
  const blockers = assessmentBlockers(roleTitle, sections);
  const sectionTimers = sections.length > 0 && sections.every(section => section.useSectionTimer);
  const canAutoFill = !!onAutoFill && sections.some(section => section.targetBreakdown?.length && sectionIssue(section));

  const deleteSection = (section: AssessmentSection) => {
    const count = section.selectedQuestionIds?.length ?? 0;
    if (count && !window.confirm(`Delete ${section.name} and its ${count} selected question${count === 1 ? '' : 's'}?`)) return;
    onUpdateSections(sections.filter(s => s.id !== section.id));
  };

  const duplicateSection = (section: AssessmentSection) => {
    // A question can only appear once per test, so the copy starts empty.
    onUpdateSections([...sections, {
      ...section, id: crypto.randomUUID(), name: `${section.name} (copy)`,
      selectedQuestionIds: [], questionBreakdown: [], questionsCount: 0, score: 0,
    }]);
  };

  const move = (index: number, offset: -1 | 1) => {
    const next = index + offset;
    if (next < 0 || next >= sections.length) return;
    const reordered = [...sections];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(next, 0, moved);
    onUpdateSections(reordered);
  };

  const toggleSectionTimers = (on: boolean) => onUpdateSections(sections.map(section => ({ ...section, useSectionTimer: on })));

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-ink-200 pb-3">
        <div className="flex min-w-0 flex-1 items-end gap-2">
          <button type="button" aria-label="Go back" onClick={onBack}
            className="mb-0.5 rounded-md p-2 text-ink-600 transition-colors hover:bg-paper-card hover:text-blue-700">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <label className="w-full max-w-md space-y-1 text-xs font-semibold text-ink-800">
            Assessment name
            <Input placeholder="For example, DSA placement screening" value={roleTitle} maxLength={200} className="h-9"
              onChange={event => onTitleChange(event.target.value)} />
          </label>
        </div>
        <AssessmentStepper current="sections" onSelect={step => { if (step !== 'sections') onGoToStep(step); }}
          scheduleBlockedReason={blockers.join(' ')} disabled={savingDraft} />
      </div>

      <dl className="flex flex-wrap gap-x-5 gap-y-1 py-2.5 text-xs text-ink-600 tabular">
        <div><dt className="inline">Sections </dt><dd className="inline font-semibold text-ink-950">{sections.length}</dd></div>
        <div><dt className="inline">Questions </dt><dd className="inline font-semibold text-ink-950">{totalQuestions}</dd></div>
        <div>
          <dt className="inline">Time </dt>
          <dd className={`inline font-semibold ${totalTime > MAX_ASSESSMENT_MINUTES ? 'text-redpen-700' : 'text-ink-950'}`}>{totalTime} / {MAX_ASSESSMENT_MINUTES} min</dd>
        </div>
        <div><dt className="inline">Marks </dt><dd className="inline font-semibold text-ink-950">{totalScore}</dd></div>
      </dl>

      {assemblySummary && assemblySummary.length > 0 && (
        <div role="status" className="mb-3 rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-ink-900">
          <span className="font-semibold">Pattern fill: </span>
          {assemblySummary.map(item => (
            <span key={item.section_name} className="mr-3 tabular-nums">
              {item.section_name} {item.filled_count}/{item.target_count}
              {item.shortage > 0 && ` (${item.pending_pool_count} pending review)`}
            </span>
          ))}
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-ink-800">
          <input type="checkbox" checked={sectionTimers} disabled={!sections.length}
            onChange={event => toggleSectionTimers(event.target.checked)} />
          Time each section separately
          <span className="text-ink-500">{sectionTimers ? 'Each section closes when its minutes run out.' : 'One timer for the whole test.'}</span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {canAutoFill && (
            <Button type="button" size="sm" variant="outline" disabled={autoFilling} onClick={onAutoFill}>
              <Sparkles className="mr-1.5 h-4 w-4" />{autoFilling ? 'Filling…' : 'Auto-fill from bank'}
            </Button>
          )}
          <Button type="button" size="sm" onClick={onOpenCreateSectionType}>
            <Plus className="mr-1.5 h-4 w-4" />Create New Section
          </Button>
        </div>
      </div>
      {autoFillMessage && <p role="status" className="mb-2 text-xs text-ink-700">{autoFillMessage}</p>}

      <div className="overflow-x-auto rounded-lg border border-ink-200">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-paper-card text-left text-xs font-semibold text-ink-600">
            <tr>
              <th className="w-14 px-2 py-2"><span className="sr-only">Order</span></th>
              <th className="px-2 py-2">Section</th>
              <th className="px-2 py-2">Type</th>
              <th className="px-2 py-2 text-right">Questions</th>
              <th className="px-2 py-2 text-right">Minutes</th>
              <th className="px-2 py-2 text-right">Marks</th>
              <th className="w-10 px-2 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-200">
            {sections.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-ink-600">
                No sections yet. Use <strong>Create New Section</strong> to add one.
              </td></tr>
            ) : sections.map((section, index) => {
              const issue = sectionIssue(section);
              const count = section.selectedQuestionIds?.length ?? 0;
              return (
                <tr key={section.id} className="hover:bg-blue-50/40">
                  <td className="px-2 py-2">
                    <div className="flex text-ink-500">
                      <button type="button" aria-label={`Move ${section.name} up`} disabled={index === 0} onClick={() => move(index, -1)}
                        className="rounded p-1 hover:text-blue-700 disabled:opacity-25"><ArrowUp className="h-3.5 w-3.5" /></button>
                      <button type="button" aria-label={`Move ${section.name} down`} disabled={index === sections.length - 1} onClick={() => move(index, 1)}
                        className="rounded p-1 hover:text-blue-700 disabled:opacity-25"><ArrowDown className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <button type="button" onClick={() => onEditSection(section)} className="text-left font-semibold text-ink-950 hover:text-blue-700">
                      {section.name}
                    </button>
                    {section.ruleSummary && <span className="block text-xs text-ink-600">{section.ruleSummary}</span>}
                    {issue && (
                      <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-mark-700">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />{issue}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-xs font-semibold text-blue-800">{section.type}</span>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {section.targetQuestionsCount ? `${count} / ${section.targetQuestionsCount}` : count}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{section.timeLimit}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{section.score}</td>
                  <td className="px-2 py-2">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Section actions for ${section.name}`}>
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onEditSection(section)}><Edit3 className="mr-2 h-4 w-4" />Configure questions</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => duplicateSection(section)}><Copy className="mr-2 h-4 w-4" />Duplicate section</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-destructive" onSelect={() => deleteSection(section)}><Trash2 className="mr-2 h-4 w-4" />Delete section</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {blockers.length > 0 && sections.length > 0 && (
        <ul aria-label="Before scheduling" className="mt-3 space-y-0.5 rounded-md border border-mark-200 bg-mark-50 px-3 py-2 text-xs text-ink-900">
          {blockers.map(blocker => <li key={blocker}>{blocker}</li>)}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 pt-3">
        <Button type="button" variant="outline" size="sm" onClick={onBack}>&larr; Back to assessments</Button>
        <div className="flex flex-wrap items-center gap-2">
          {draftSaved && <span role="status" className="text-xs text-ink-600">Draft saved</span>}
          <Button type="button" size="sm" variant="outline" disabled={savingDraft || roleTitle.trim().length < 2} onClick={onSaveDraft}>
            {savingDraft ? 'Saving draft…' : 'Save as draft'}
          </Button>
          <Button type="button" size="sm" disabled={savingDraft} onClick={() => onGoToStep('review')}>
            Proceed to Final Review <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
};
