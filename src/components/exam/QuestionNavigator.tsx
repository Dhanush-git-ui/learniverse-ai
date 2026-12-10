/** The question palette: section switcher, numbered question grid and the submit button. */
import { Send } from 'lucide-react';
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
}

export function QuestionNavigator(props: QuestionNavigatorProps) {
  const { questions, activeCat, activeQs, availableCategories, answers, codingSubmissions, currentIdx, markedForReview, visited, openSection, beforeLastSection, isSubmitting, submittingCode, setActiveSection, setCurrentIdx, setShowSubmitModal } = props;
  return (
    <div className="bg-white border border-slate-200 p-5 rounded-3xl flex-1 flex flex-col min-h-[340px] shadow-lg shadow-blue-900/5">
      <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-3">
        <span className="text-xs font-extrabold text-slate-900 tracking-wide">Question Palette</span>
        <span className="text-[10px] font-mono text-slate-500 font-bold">{currentIdx + 1} / {activeQs.length}</span>
      </div>
      
      {/* Section quick switcher */}
      {availableCategories.length > 1 && (
        <div className="flex flex-col gap-1.5 mb-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono">Test Sections:</span>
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
                  className={`disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs transition-all font-semibold ${
                    isSelected
                      ? 'bg-black text-white border-black shadow-sm'
                      : isScenario
                      ? 'bg-amber-50/90 hover:bg-amber-100 text-amber-900 border-amber-300 font-bold'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span>{isScenario ? '⚡' : '📝'}</span>
                    <span className="truncate">{cat.replace(/_/g, ' ')}</span>
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${
                    isSelected ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 border border-slate-200'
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

          let itemStyle = 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100';
          if (isCurrent) {
            itemStyle = 'border-black bg-black text-white font-black shadow-md ring-2 ring-slate-300';
          } else if (isFlagged && hasAnswered) {
            itemStyle = 'border-purple-300 bg-purple-50 text-purple-800 font-bold';
          } else if (isFlagged) {
            itemStyle = 'border-amber-300 bg-amber-50 text-amber-800 font-bold';
          } else if (hasAnswered) {
            itemStyle = 'border-emerald-300 bg-emerald-50 text-emerald-800 font-bold';
          } else if (hasVisited) {
            itemStyle = 'border-rose-200 bg-rose-50 text-rose-700 font-semibold';
          }

          return (
            <button
              key={q.id}
              onClick={() => setCurrentIdx(idx)}
              className={`w-10 h-10 rounded-xl border text-xs flex flex-col items-center justify-center relative transition-all ${itemStyle}`}
            >
              <span>{idx + 1}</span>
              {isFlagged && (
                <span className="absolute -top-1 -right-1 text-[9px]">🔖</span>
              )}
              {hasAnswered && !isFlagged && (
                <span className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-500" />
              )}
            </button>
          );
        })}
      </div>

      <Button
        onClick={() => setShowSubmitModal(true)}
        disabled={isSubmitting || submittingCode || beforeLastSection}
        className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3 rounded-xl mt-4 border border-black shadow-sm transition-all"
      >
        <Send className="w-4 h-4 mr-2" />
        {isSubmitting ? 'Submitting Assessment...' : beforeLastSection ? 'Submit in the last section' : 'Submit Assessment'}
      </Button>
    </div>
  );
}
