
import { useRef, useEffect } from 'react';
import TeacherMessage from '../TeacherMessage';
import PeerMessage from '../PeerMessage';
import type { TutorMode } from './ConversationHeader';

interface Source {
  book: string;
  chapter: string;
  topic: string;
  score?: number;
  content_type?: string;
}

export interface ConversationMessage {
  id: string;
  type: TutorMode | 'user';
  content: string;
  sources?: Source[];
}

interface ConversationMessagesProps {
  messages: ConversationMessage[];
  isLoading: boolean;
}

const ConversationMessages = ({ messages, isLoading }: ConversationMessagesProps) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const scrollToBottom = () => {
    if (containerRef.current) {
      containerRef.current.scrollTo({
        top: containerRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  };

  return (
    <div
      ref={containerRef}
      role="log" aria-label="Tutor conversation" aria-busy={isLoading}
      className="min-h-0 flex-1 space-y-3.5 overflow-y-auto bg-white p-4"
    >
      {messages.map((message) => (
        message.type === 'teacher' || message.type === 'socratic' ? (
          <TeacherMessage key={message.id} label={message.type === 'socratic' ? 'Socratic tutor' : 'Teacher'}
            content={message.content} />
        ) : message.type === 'peer' ? (
          <PeerMessage key={message.id} content={message.content} />
        ) : (
          <div key={message.id} className="ml-auto max-w-[82%] rounded-lg bg-blue-700 px-3.5 py-2.5 text-sm text-white">
            {message.content}
          </div>
        )
      ))}

      {isLoading && (
        <div role="status" aria-label="Tutor is composing a response" className="inline-flex items-center space-x-1.5 rounded-lg border border-ink-200 bg-paper-card px-3 py-2.5">
          <div className="h-2 w-2 rounded-full bg-blue-600 motion-safe:animate-pulse" />
          <div className="h-2 w-2 rounded-full bg-blue-600 motion-safe:animate-pulse animation-delay-200" />
          <div className="h-2 w-2 rounded-full bg-blue-600 motion-safe:animate-pulse animation-delay-400" />
        </div>
      )}
    </div>
  );
};

export default ConversationMessages;
