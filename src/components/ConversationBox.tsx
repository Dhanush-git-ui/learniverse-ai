import { useEffect, useRef, useState } from 'react';
import type { Question, Topic } from '@/models/Topic';
import { authorizedFetch, hasAuthSession } from '@/utils/apiAuth';
import ConversationHeader, { tutorLabels, type TutorMode } from './conversation/ConversationHeader';
import ConversationMessages, { type ConversationMessage } from './conversation/ConversationMessages';
import MessageInput from './conversation/MessageInput';

interface ConversationBoxProps {
  initialMessages?: ConversationMessage[];
  sessionTitle?: string;
  onSendMessage?: (message: string) => void;
  onMessageSent?: (role: string, content: string, mode: TutorMode) => void;
  currentQuestion?: Question;
  topic?: Topic;
  chatMode?: TutorMode;
}

const unavailable = 'The tutor is temporarily unavailable. Please try again.';

export default function ConversationBox({
  initialMessages = [],
  sessionTitle = 'Interactive Learning Session',
  onSendMessage,
  onMessageSent,
  topic,
  chatMode = 'teacher',
}: ConversationBoxProps) {
  const [mode, setMode] = useState<TutorMode>(chatMode);
  const [history, setHistory] = useState<Record<TutorMode, ConversationMessage[]>>(() => ({
    teacher: initialMessages.filter(message => message.type === 'teacher' || message.type === 'user'),
    peer: initialMessages.filter(message => message.type === 'peer' || message.type === 'user'),
    socratic: initialMessages.filter(message => message.type === 'socratic' || message.type === 'user'),
  }));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const activeRequest = useRef<AbortController | null>(null);
  const messages = history[mode];
  const latestReply = [...messages].reverse().find(message => message.type !== 'user');

  useEffect(() => () => activeRequest.current?.abort(), []);

  const sendMessage = async (content: string) => {
    if (activeRequest.current) return false;
    if (!hasAuthSession()) {
      setError('Sign in with your college account to use chat.');
      return false;
    }

    const controller = new AbortController();
    activeRequest.current = controller;
    const message: ConversationMessage = { id: crypto.randomUUID(), type: 'user', content };
    setError('');
    setIsLoading(true);
    setHistory(previous => ({ ...previous, [mode]: [...previous[mode], message] }));
    let errorMessage = unavailable;
    try {
      onSendMessage?.(content);
      const response = await authorizedFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: content,
          topic: topic?.title || 'General',
          category: topic?.category || 'DSA',
          mode,
          history: messages.slice(-12).map(entry => ({ role: entry.type, content: entry.content.slice(0, 8000) })),
        }),
      });
      if (response.status === 401) errorMessage = 'Sign in with your college account to use chat.';
      if (response.status === 429) errorMessage = 'Too many tutor requests. Wait a moment and try again.';
      if (!response.ok) throw new Error(errorMessage);

      const data = await response.json();
      if (controller.signal.aborted) return false;
      // The legacy persona fields allow the frontend and backend to be released independently.
      const answer = data.answer ?? (mode === 'peer' ? data.peer_answer : data.teacher_answer);
      if (typeof answer !== 'string' || !answer.trim()) {
        errorMessage = 'The tutor returned an empty reply. Please try again.';
        throw new Error(errorMessage);
      }
      const reply: ConversationMessage = {
        id: crypto.randomUUID(),
        type: mode,
        content: answer,
        sources: Array.isArray(data.sources) ? data.sources : [],
      };
      setHistory(previous => ({ ...previous, [mode]: [...previous[mode], reply] }));
      onMessageSent?.('user', content, mode);
      onMessageSent?.('assistant', answer, mode);
      return true;
    } catch {
      if (!controller.signal.aborted) {
        setHistory(previous => ({ ...previous, [mode]: previous[mode].filter(entry => entry.id !== message.id) }));
        setError(errorMessage);
      }
      return false;
    } finally {
      if (activeRequest.current === controller && !controller.signal.aborted) {
        activeRequest.current = null;
        setIsLoading(false);
      }
    }
  };

  const resetConversation = () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setHistory(previous => ({ ...previous, [mode]: [] }));
    setIsLoading(false);
    setError('');
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-ink-200 bg-white">
      <ConversationHeader sessionTitle={sessionTitle} mode={mode} disabled={isLoading} onModeChange={next => {
        setMode(next);
        setError('');
      }} onResetConversation={resetConversation} />
      <ConversationMessages messages={messages} isLoading={isLoading} />
      {Boolean(latestReply?.sources?.length) && (
        <details className="mx-4 mb-2 rounded-md border border-ink-200 bg-paper-card px-3 py-2 text-xs text-ink-600">
          <summary className="cursor-pointer font-medium text-ink-800">Retrieved course sources</summary>
          <ul className="mt-1.5 list-disc pl-5 space-y-0.5">
            {latestReply?.sources?.map(source => (
              <li key={JSON.stringify([source.book, source.chapter, source.topic, source.content_type])}>
                {source.book} · {source.chapter} · {source.topic}
              </li>
            ))}
          </ul>
        </details>
      )}
      {latestReply?.sources?.length === 0 && (
        <p role="status" className="mx-4 mb-2 rounded-md border border-mark-300 bg-mark-50 px-3 py-2 text-xs text-ink-900">
          No matching textbook passage was found for this reply.
        </p>
      )}
      {error && <p role="alert" className="border-t border-redpen-200 bg-redpen-50 px-4 py-2.5 text-sm text-redpen-800">{error}</p>}
      <MessageInput key={mode} modeLabel={tutorLabels[mode]} onSendMessage={sendMessage} isLoading={isLoading} hasMessages={messages.length > 0} />
    </div>
  );
}
