/** The question palette: section switcher, numbered question grid and the submit button. */
import { ArrowRight, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CodingSubmissions, ExamSection, Question } from '@/types/assessmentExam';

export interface QuestionNavigatorProps {
  questions: Question[];
  activeCat: string;
  activeQs: Question[];
  availableCategories: string[];
  answers: Record<string, string>;
  codingSubmissions: CodingSubmissions;
  currentIdx: number;
  markedForReview: Record<string, boolean>;
  visited: Record<string, boolean>;
  openSection: string | undefined;
  beforeLastSection: boolean;
  isSubmitting: boolean;
  submittingCode: boolean;
  setActiveSection: (section: ExamSection) => void;
  setCurrentIdx: (index: number) => void;
  setShowSubmitModal: (open: boolean) => void;
  /** Finishing the open section early (timed sections only). */
  finishingSection: boolean;
  setFinishSectionError: (message: string) => void;
  setShowFinishSection: (open: boolean) => void;
}

export function QuestionNavigator(props: QuestionNavigatorProps) {
  const { questions, activeCat, activeQs, availableCategories, answers, codingSubmissions, currentIdx, markedForReview, visited, openSection, beforeLastSection, isSubmitting, submittingCode, setActiveSection, setCurrentIdx, setShowSubmitModal, finishingSection, setFinishSectionError, setShowFinishSection } = props;
  return (
    <div className="bg-white border border-ink-200 p-5 rounded-lg flex-1 flex flex-col min-h-[340px]">
      <div className="flex items-center justify-between border-b border-ink-200 pb-2.5 mb-3">
        <span className="font-heading text-xs font-semibold text-ink-950">Question Palette</span>
        <span className="text-xs font-mono text-ink-600 font-semibold tabular">{currentIdx + 1} / {activeQs.length}</span>
      </div>
      
      {/* Section quick switcher */}
      {availableCategories.length > 1 && (
        <div className="flex flex-col gap-1.5 mb-3">
          <span className="text-xs font-medium text-ink-600 font-mono">Test Sections</span>
          <div className="grid grid-cols-1 gap-1">
            {availableCategories.map((cat) => {
              const catQs = questions.filter(q => q.category === cat);
              const isSelected = activeCat === cat;
              const isScenario = cat.toLowerCase().includes('scenario');
              return (
                <button
                  key={cat}
                  type="button"
                  disabled={Boolean(openSection) && cat !== openSection}
                  onClick={() => {
                    setActiveSection(cat as any);
                    setCurrentIdx(0);
                  }}
                  className={`disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between px-2.5 py-1.5 rounded-md border text-xs transition-colors font-semibold ${
                    isSelected
                      ? 'bg-blue-700 text-white border-blue-700'
                      : isScenario
                      ? 'bg-mark-50 hover:bg-mark-100 text-ink-900 border-mark-300'
                      : 'bg-paper-card hover:bg-blue-50 text-ink-800 border-ink-200'
                  }`}
                >
                  <span className="truncate">{cat.replace(/_/g, ' ')}</span>
                  <span className={`text-xs px-1.5 py-0.5 rounded font-mono tabular ${
                    isSelected ? 'bg-blue-800 text-white' : 'bg-white text-ink-700 border border-ink-200'
                  }`}>
                    {catQs.length} Qs
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-5 gap-2 overflow-y-auto max-h-[220px] pr-1.5 min-h-0 flex-1">
        {activeQs.map((q, idx) => {
          const hasAnswered = (answers[q.id] !== undefined && answers[q.id] !== '') || Boolean(codingSubmissions[q.id]?.code);
          const isFlagged = Boolean(markedForReview[q.id]);
          const hasVisited = Boolean(visited[q.id]);
          const isCurrent = currentIdx === idx;

          let itemStyle = 'border-ink-200 bg-paper-card text-ink-700 hover:bg-blue-50';
          if (isCurrent) {
            itemStyle = 'border-blue-700 bg-blue-700 text-white font-semibold ring-2 ring-blue-600/20';
          } else if (isFlagged && hasAnswered) {
            itemStyle = 'border-blue-400 bg-blue-50 text-blue-900 font-semibold';
          } else if (isFlagged) {
            itemStyle = 'border-mark-400 bg-mark-50 text-ink-900 font-semibold';
          } else if (hasAnswered) {
            itemStyle = 'border-tick-300 bg-tick-50 text-tick-800 font-semibold';
          } else if (hasVisited) {
            itemStyle = 'border-redpen-200 bg-redpen-50 text-redpen-700 font-medium';
          }

          return (
            <button
              key={q.id}
              type="button"
              onClick={() => setCurrentIdx(idx)}
              className={`w-10 h-10 rounded-md border text-xs flex flex-col items-center justify-center relative transition-colors tabular ${itemStyle}`}
            >
              <span>{idx + 1}</span>
              {isFlagged && (
                <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-mark-400 ring-2 ring-white" aria-label="Flagged for review" />
              )}
              {hasAnswered && !isFlagged && (
                <span className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-tick-600" />
              )}
            </button>
          );
        })}
      </div>

      {openSection && beforeLastSection ? (() => {
        const left = questions.filter(q => q.category === openSection
          && !((answers[q.id] !== undefined && answers[q.id] !== '') || Boolean(codingSubmissions[q.id]?.code))).length;
        return (
          <div className="mt-4 space-y-2">
            <Button
              onClick={() => { setFinishSectionError(''); setShowFinishSection(true); }}
              disabled={left > 0 || finishingSection || isSubmitting || submittingCode}
              className="w-full py-3 h-auto"
            >
              <ArrowRight className="w-4 h-4 mr-2" />
              {finishingSection ? 'Moving on...' : `Finish ${openSection} and continue`}
            </Button>
            <p role="status" className="text-xs text-ink-600 leading-relaxed">
              {left > 0
                ? `Answer all questions in this section to move on early (${left} left). Otherwise the next section opens when this one's time ends.`
                : 'All questions answered. You can move on now; the next section starts with its full time.'}
            </p>
          </div>
        );
      })() : (
        <Button
          onClick={() => setShowSubmitModal(true)}
          disabled={isSubmitting || submittingCode || beforeLastSection}
          className="w-full py-3 h-auto mt-4"
        >
          <Send className="w-4 h-4 mr-2" />
          {isSubmitting ? 'Submitting Assessment...' : beforeLastSection ? 'Submit in the last section' : 'Submit Assessment'}
        </Button>
      )}
    </div>
  );
}
