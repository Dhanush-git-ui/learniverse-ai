import { User } from 'lucide-react';
import { renderMarkdown } from '@/utils/markdown';

interface TeacherMessageProps {
  content: string;
  label?: string;
  className?: string;
}

const TeacherMessage = ({ content, label = 'Code Teacher', className = '' }: TeacherMessageProps) => {
  return (
    <div className={`flex items-start gap-2.5 max-w-[90%] ${className}`}>
      <div className="flex-shrink-0 rounded-full border border-blue-200 bg-blue-50 p-1.5">
        <User className="h-4 w-4 text-blue-700" aria-hidden="true" />
      </div>
      <div className="flex flex-col w-full min-w-0">
        <div className="text-xs font-semibold text-blue-700 mb-1">{label}</div>
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-3.5 py-2.5 text-sm text-ink-900">
          {renderMarkdown(content)}
        </div>
      </div>
    </div>
  );
};

export default TeacherMessage;
