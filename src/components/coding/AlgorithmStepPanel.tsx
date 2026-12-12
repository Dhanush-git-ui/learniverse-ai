import { useState } from 'react';
import { BookOpen, CheckCircle2 } from 'lucide-react';

interface AlgorithmStepPanelProps {
  algorithmText: string;
  setAlgorithmText: (text: string) => void;
  timeComplexity?: string;
  setTimeComplexity?: (tc: string) => void;
  spaceComplexity?: string;
  setSpaceComplexity?: (sc: string) => void;
  onConfirmAlgorithm?: () => void;
  onSkipAlgorithm?: () => void;
}

export default function AlgorithmStepPanel({
  algorithmText,
  setAlgorithmText,
  timeComplexity = '',
  setTimeComplexity,
  spaceComplexity = '',
  setSpaceComplexity,
  onConfirmAlgorithm,
  onSkipAlgorithm
}: AlgorithmStepPanelProps) {
  const [isSaved, setIsSaved] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);

  const handleSave = () => {
    setIsSaved(true);
    setIsExpanded(false);
    if (onConfirmAlgorithm) onConfirmAlgorithm();
  };

  const handleSkip = () => {
    setIsExpanded(false);
    if (onSkipAlgorithm) onSkipAlgorithm();
  };

  return (
    <div className="bg-white border border-ink-200 rounded-md p-4 mb-4">
      {/* 4-Step Workflow Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-ink-200 mb-3 text-xs font-mono">
        <div className="flex items-center space-x-2 text-blue-700 font-semibold">
          <BookOpen className="w-4 h-4" aria-hidden="true" />
          <span>Step 1: Algorithm & Approach (Recommended)</span>
        </div>
        <div className="flex items-center space-x-2 text-xs text-ink-600">
          <span className={algorithmText.trim() ? "text-tick-700 font-semibold" : "text-ink-600"}>
            {algorithmText.trim() ? "Algorithm documented" : "Optional"}
          </span>
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="text-xs text-blue-700 hover:underline font-sans cursor-pointer font-medium"
          >
            {isExpanded ? 'Collapse' : (algorithmText.trim() ? 'Edit Algorithm' : 'Write Approach')}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="space-y-3">
          <p className="text-xs text-ink-600 leading-relaxed font-sans">
            Describe your problem-solving approach, algorithm steps, or data structures before coding:
          </p>

          <textarea
            value={algorithmText}
            onChange={(e) => {
              setAlgorithmText(e.target.value);
              setIsSaved(false);
            }}
            placeholder="e.g. 1. Initialize two pointers left=0, right=len-1&#10;2. Loop while left < right and check sum&#10;3. Return indices matching target"
            rows={3}
            className="w-full text-xs font-mono p-3 bg-white border border-ink-300 rounded-md focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20 text-ink-950"
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-mono text-ink-600 mb-1">Time Complexity</label>
              <input
                type="text"
                value={timeComplexity}
                onChange={(e) => setTimeComplexity && setTimeComplexity(e.target.value)}
                placeholder="e.g. O(N)"
                className="w-full text-xs font-mono px-2.5 py-1.5 bg-white border border-ink-300 rounded-md focus:outline-none focus:border-blue-700 text-ink-950"
              />
            </div>
            <div>
              <label className="block text-xs font-mono text-ink-600 mb-1">Space Complexity</label>
              <input
                type="text"
                value={spaceComplexity}
                onChange={(e) => setSpaceComplexity && setSpaceComplexity(e.target.value)}
                placeholder="e.g. O(1)"
                className="w-full text-xs font-mono px-2.5 py-1.5 bg-white border border-ink-300 rounded-md focus:outline-none focus:border-blue-700 text-ink-950"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleSkip}
              className="px-3 py-1.5 border border-ink-300 bg-white hover:bg-paper-card text-ink-800 rounded-md text-xs font-medium transition-colors"
            >
              Skip for Now & Start Coding
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-md text-xs font-semibold transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isSaved ? "Algorithm Saved" : "Save Approach & Start Coding"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
