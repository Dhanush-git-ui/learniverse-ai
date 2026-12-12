
import { useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

interface MessageInputProps {
  onSendMessage: (message: string) => Promise<boolean>;
  modeLabel: string;
  isLoading: boolean;
  hasMessages: boolean;
}

const MessageInput = ({ onSendMessage, modeLabel, isLoading, hasMessages }: MessageInputProps) => {
  const [inputValue, setInputValue] = useState('');

  const handleSendMessage = async () => {
    const message = inputValue.trim();
    if (isLoading || !message) return;
    if (await onSendMessage(message)) {
      setInputValue(current => current.trim() === message ? '' : current);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  return (
    <div className={`border-ink-200 p-3.5 bg-paper-card ${hasMessages ? 'border-t' : 'border-t'}`}>
      <div className="flex items-end gap-2">
        <Textarea
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleInputKeyDown}
          maxLength={2000}
          placeholder="Ask about this topic or share what you tried"
          aria-label={`Ask ${modeLabel} tutor`}
          className="min-h-[44px] max-h-28 resize-none rounded-md border border-ink-300 bg-white text-ink-950 placeholder:text-ink-500 focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20"
        />
        <Button
          onClick={handleSendMessage}
          disabled={isLoading || inputValue.trim() === ''}
          aria-label="Send question"
          className="h-11 w-11 shrink-0 rounded-md bg-blue-700 hover:bg-blue-800 text-white flex items-center justify-center transition-colors"
        >
          <Send className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );
};

export default MessageInput;
