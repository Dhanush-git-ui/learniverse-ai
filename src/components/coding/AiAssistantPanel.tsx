import React, { useState } from 'react';
import { MessageSquare, Bug, TrendingUp } from 'lucide-react';

interface AiAssistantProps {
  challenge: any;
  userCode: string;
  codingHintMode: 'teacher' | 'peer';
  setCodingHintMode: (mode: 'teacher' | 'peer') => void;
  revealCodingHint1: boolean;
  setRevealCodingHint1: (reveal: boolean) => void;
  revealCodingHint2: boolean;
  setRevealCodingHint2: (reveal: boolean) => void;
}

export default function AiAssistantPanel(props: AiAssistantProps) {
  const [activeAction, setActiveAction] = useState<string | null>(null);

  return (
    <div className="h-full flex flex-col space-y-4 text-xs font-sans">
      <div className="flex items-center space-x-2 text-blue-700 font-heading font-semibold text-sm border-b border-ink-200 pb-2.5">
        <MessageSquare className="w-4 h-4" aria-hidden="true" />
        <span>Socratic AI Coach</span>
      </div>

      {/* AI Modes Selector */}
      <div className="flex justify-between items-center bg-white p-1 rounded-md border border-ink-200 gap-1">
        <button
          type="button"
          aria-pressed={props.codingHintMode === 'teacher'}
          onClick={() => props.setCodingHintMode('teacher')}
          className={`flex-1 py-1.5 rounded text-center text-xs font-semibold transition-colors ${
            props.codingHintMode === 'teacher' ? 'bg-blue-700 text-white' : 'text-ink-600 hover:text-ink-950'
          }`}
        >
          Teacher Mode
        </button>
        <button
          type="button"
          aria-pressed={props.codingHintMode === 'peer'}
          onClick={() => props.setCodingHintMode('peer')}
          className={`flex-1 py-1.5 rounded text-center text-xs font-semibold transition-colors ${
            props.codingHintMode === 'peer' ? 'bg-blue-700 text-white' : 'text-ink-600 hover:text-ink-950'
          }`}
        >
          Buddy Analogy
        </button>
      </div>

      {/* Socratic Hints */}
      <div className="space-y-2.5">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => props.setRevealCodingHint1(!props.revealCodingHint1)}
            className="flex-1 py-2 border border-ink-300 bg-white hover:bg-blue-50 hover:border-blue-300 rounded-md font-semibold text-ink-800 transition-colors"
          >
            {props.revealCodingHint1 ? 'Hide Hint 1' : 'Request Hint 1'}
          </button>
          <button
            type="button"
            onClick={() => props.setRevealCodingHint2(!props.revealCodingHint2)}
            className="flex-1 py-2 border border-ink-300 bg-white hover:bg-blue-50 hover:border-blue-300 rounded-md font-semibold text-ink-800 transition-colors"
          >
            {props.revealCodingHint2 ? 'Hide Hint 2' : 'Request Hint 2'}
          </button>
        </div>

        {props.revealCodingHint1 && (
          <div className="p-3 bg-mark-50 border border-mark-300 text-ink-900 rounded-md leading-relaxed">
            <strong className="text-ink-950">{props.codingHintMode === 'teacher' ? 'Socratic Hint 1:' : 'Peer Analogy 1:'}</strong>
            <p className="mt-1 text-ink-800">{props.codingHintMode === 'teacher' ? props.challenge.hint1_teacher : props.challenge.hint1_peer}</p>
          </div>
        )}

        {props.revealCodingHint2 && (
          <div className="p-3 bg-mark-50 border border-mark-300 text-ink-900 rounded-md leading-relaxed">
            <strong className="text-ink-950">{props.codingHintMode === 'teacher' ? 'Socratic Hint 2:' : 'Peer Analogy 2:'}</strong>
            <p className="mt-1 text-ink-800">{props.codingHintMode === 'teacher' ? props.challenge.hint2_teacher : props.challenge.hint2_peer}</p>
          </div>
        )}
      </div>

      <div className="h-px bg-ink-200" />

      {/* AI Assistant Toolkit */}
      <div className="space-y-2.5 flex-1">
        <span className="text-xs text-ink-700 font-semibold block">Tutor Actions</span>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setActiveAction('bugs')}
            className="p-2.5 border border-ink-200 bg-white hover:bg-blue-50 hover:border-blue-300 rounded-md flex flex-col items-center gap-1.5 text-center text-xs font-semibold text-ink-800 transition-colors"
          >
            <Bug className="w-4 h-4 text-redpen-600" aria-hidden="true" />
            <span>Identify Bugs</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveAction('complexity')}
            className="p-2.5 border border-ink-200 bg-white hover:bg-blue-50 hover:border-blue-300 rounded-md flex flex-col items-center gap-1.5 text-center text-xs font-semibold text-ink-800 transition-colors"
          >
            <TrendingUp className="w-4 h-4 text-tick-700" aria-hidden="true" />
            <span>Complexity</span>
          </button>
        </div>

        {activeAction === 'bugs' && (
          <div className="p-3 bg-redpen-50 border border-redpen-200 text-ink-900 rounded-md leading-relaxed animate-fade-in">
            <strong className="text-redpen-800 block mb-1">Bug Spotter:</strong>
            Let's dry-run your solution with an empty array `nums = []`. Does your loop pointer bounds guard against `IndexOutOfBounds`?
          </div>
        )}

        {activeAction === 'complexity' && (
          <div className="p-3 bg-tick-50 border border-tick-200 text-ink-900 rounded-md leading-relaxed animate-fade-in">
            <strong className="text-tick-800 block mb-1">Scaling Complexity:</strong>
            Your solution uses nested loops which takes O(N²) time. Since N can be up to 10⁴, this will time out. Can we use a hash map to look up targets in O(1) time?
          </div>
        )}
      </div>
    </div>
  );
}
