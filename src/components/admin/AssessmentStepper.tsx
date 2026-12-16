import { Check } from 'lucide-react';

export type AssessmentStep = 'sections' | 'review' | 'schedule';

const STEPS: Array<{ id: AssessmentStep; label: string }> = [
  { id: 'sections', label: 'Sections' },
  { id: 'review', label: 'Review' },
  { id: 'schedule', label: 'Schedule and assign' },
];

interface AssessmentStepperProps {
  current: AssessmentStep;
  onSelect: (step: AssessmentStep) => void;
  /** Why the schedule step is closed, shown on hover; empty when it is open. */
  scheduleBlockedReason?: string;
  disabled?: boolean;
}

/** One progress bar for the whole builder: every step it can reach is a button. */
export function AssessmentStepper({ current, onSelect, scheduleBlockedReason = '', disabled = false }: AssessmentStepperProps) {
  const currentIndex = STEPS.findIndex(step => step.id === current);
  return (
    <nav aria-label="Assessment steps">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs">
        {STEPS.map((step, index) => {
          const active = step.id === current;
          const done = index < currentIndex;
          const blocked = step.id === 'schedule' && !!scheduleBlockedReason;
          return (
            <li key={step.id} className="flex items-center gap-1.5">
              {index > 0 && <span aria-hidden="true" className={`h-px w-5 ${done || active ? 'bg-blue-700' : 'bg-ink-200'}`} />}
              <button
                type="button"
                aria-current={active ? 'step' : undefined}
                disabled={disabled || active || blocked}
                title={blocked ? scheduleBlockedReason : undefined}
                onClick={() => onSelect(step.id)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold transition-colors ${
                  active ? 'border-blue-700 bg-blue-700 text-white'
                    : done ? 'border-blue-200 bg-blue-50 text-blue-800 hover:border-blue-400'
                      : 'border-ink-200 bg-white text-ink-700 hover:border-blue-300 hover:text-blue-700'
                } disabled:cursor-default ${blocked ? 'opacity-50' : ''}`}
              >
                <span className={`grid h-4 w-4 place-items-center rounded-full text-[10px] ${active ? 'bg-white text-blue-700' : done ? 'bg-blue-700 text-white' : 'bg-ink-100 text-ink-700'}`}>
                  {done ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : index + 1}
                </span>
                {step.label}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
