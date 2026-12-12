import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

const modes = ['socratic', 'teacher', 'peer'] as const;
export type TutorMode = typeof modes[number];
export const tutorLabels: Record<TutorMode, string> = { socratic: 'Socratic', teacher: 'Teacher', peer: 'Peer' };
const modeDescription: Record<TutorMode, string> = {
  socratic: 'One guiding question or small hint at a time.',
  teacher: 'A structured explanation, a worked example, and a quick check.',
  peer: 'A relatable analogy connected back to the code.',
};

interface ConversationHeaderProps {
  sessionTitle: string;
  mode: TutorMode;
  disabled: boolean;
  onModeChange: (mode: TutorMode) => void;
  onResetConversation: () => void;
}

export default function ConversationHeader({ sessionTitle, mode, disabled, onModeChange, onResetConversation }: ConversationHeaderProps) {
  return (
    <header className="space-y-2.5 border-b border-ink-200 bg-paper-card px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 font-heading text-base font-semibold text-ink-950">{sessionTitle}</h3>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0 text-ink-600 hover:bg-blue-50 hover:text-blue-700"
          aria-label="Reset conversation"
          onClick={onResetConversation}
        >
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
        </Button>
      </div>
      <div role="group" aria-label="Tutor mode" className="flex flex-wrap gap-1.5">
        {modes.map(option => (
          <Button
            key={option}
            type="button"
            size="sm"
            variant={option === mode ? 'default' : 'outline'}
            disabled={disabled}
            aria-pressed={option === mode}
            onClick={() => onModeChange(option)}
          >
            {tutorLabels[option]}
          </Button>
        ))}
      </div>
      <p className="text-xs text-ink-600">{modeDescription[mode]}</p>
    </header>
  );
}
