import { HelpCircle } from 'lucide-react';
import { renderMarkdown } from '@/utils/markdown';

interface PeerMessageProps {
  content: string;
  className?: string;
}

const PeerMessage = ({ content, className = '' }: PeerMessageProps) => {
  return (
    <div className={`flex items-start gap-2.5 max-w-[90%] ${className}`}>
      <div className="flex-shrink-0 rounded-full border border-ink-200 bg-paper-card p-1.5">
        <HelpCircle className="h-4 w-4 text-blue-700" aria-hidden="true" />
      </div>
      <div className="flex flex-col min-w-0">
        <div className="text-xs font-semibold text-ink-700 mb-1">Peer tutor</div>
        <div className="rounded-lg border border-ink-200 bg-paper-card px-3.5 py-2.5 text-sm text-ink-900">
          {renderMarkdown(content)}
        </div>
      </div>
    </div>
  );
};

export default PeerMessage;
