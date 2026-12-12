import React, { useState } from 'react';
import { 
  X, 
  HelpCircle, 
  Plus, 
  MoreVertical, 
  Trash2, 
  Edit3, 
  ArrowLeft,
  Check
} from 'lucide-react';
import { AssessmentSection, QuestionBreakdownItem } from '../../types/adminAssessment';

interface SectionEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  section: AssessmentSection;
  onSave: (updatedSection: AssessmentSection) => void;
  onOpenQuestionPicker: () => void;
}

export const SectionEditorModal: React.FC<SectionEditorModalProps> = ({
  isOpen,
  onClose,
  section,
  onSave,
  onOpenQuestionPicker,
}) => {
  const [sectionName, setSectionName] = useState(section.name);
  const [timeLimit, setTimeLimit] = useState(section.timeLimit);
  const [breakdown, setBreakdown] = useState<QuestionBreakdownItem[]>(
    section.questionBreakdown || []
  );

  if (!isOpen) return null;

  const totalQuestions = breakdown.reduce((acc, curr) => acc + curr.count, 0);

  const handleSave = () => {
    onSave({
      ...section,
      name: sectionName,
      timeLimit: Number(timeLimit) || 25,
      questionsCount: totalQuestions,
      score: totalQuestions,
      questionBreakdown: breakdown,
    });
    onClose();
  };

  const handleDeleteRow = (id: string) => {
    setBreakdown(breakdown.filter((item) => item.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/45 backdrop-blur-xs">
      <div
        className="bg-white w-full max-w-4xl rounded-lg border border-ink-200 overflow-hidden relative flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="px-8 py-5 border-b border-ink-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="text-ink-600 hover:text-blue-700 p-1.5 rounded-md hover:bg-paper-card transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="font-heading text-xl font-semibold text-ink-950">
              Section Details
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-ink-500 hover:text-ink-950 p-1.5 rounded-md hover:bg-paper-card transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Scrollable Content */}
        <div className="p-8 overflow-y-auto space-y-8 flex-1">
          {/* Section Inputs: Name & Time Limit */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-semibold text-ink-900 mb-2">
                Name of Section
              </label>
              <input
                type="text"
                value={sectionName}
                onChange={(e) => setSectionName(e.target.value)}
                placeholder="e.g. Front End Technical MCQ Test"
                className="w-full min-h-[44px] px-4 py-2.5 bg-white border border-ink-300 rounded-md text-sm text-ink-950 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 transition-colors"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-ink-900 mb-2">
                Time Limit (in Mins)
              </label>
              <input
                type="number"
                value={timeLimit}
                onChange={(e) => setTimeLimit(Number(e.target.value))}
                placeholder="25"
                className="w-full min-h-[44px] px-4 py-2.5 bg-white border border-ink-300 rounded-md text-sm text-ink-950 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 transition-colors"
              />
            </div>
          </div>

          <hr className="border-ink-200" />

          {/* Questions Details Header */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-heading text-base font-semibold text-ink-950 flex items-center gap-1.5">
                <span>Questions Details</span>
                <HelpCircle className="w-4 h-4 text-ink-500" aria-hidden="true" />
              </h3>
            </div>

            {/* Questions Table */}
            <div className="border border-ink-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-paper-card border-b border-ink-200 text-ink-700 text-xs font-semibold">
                    <th className="py-3 px-4 w-14 text-center">S.No</th>
                    <th className="py-3 px-6">Topic</th>
                    <th className="py-3 px-6">Sub Topic</th>
                    <th className="py-3 px-4 text-center">Difficulty Level</th>
                    <th className="py-3 px-4 text-center">Exclusive Tags</th>
                    <th className="py-3 px-4 text-center">No.of Questions</th>
                    <th className="py-3 px-4 text-center w-16">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-200 text-sm text-ink-900">
                  {breakdown.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-ink-600 text-xs">
                        No question groups added yet. Click <strong>Add More Questions</strong> below.
                      </td>
                    </tr>
                  ) : (
                    breakdown.map((row, idx) => (
                      <tr key={row.id} className="hover:bg-paper-card">
                        <td className="py-3.5 px-4 text-center text-ink-600 font-medium tabular">
                          {idx + 1}
                        </td>
                        <td className="py-3.5 px-6 font-semibold text-ink-950">
                          {row.topic}
                        </td>
                        <td className="py-3.5 px-6 text-ink-700 text-xs">
                          {row.subTopic}
                        </td>
                        <td className="py-3.5 px-4 text-center text-xs">
                          <span className={`px-2 py-0.5 rounded font-medium border ${
                            row.difficulty === 'Easy'
                              ? 'bg-tick-50 text-tick-800 border-tick-200'
                              : row.difficulty === 'Medium'
                              ? 'bg-blue-50 text-blue-800 border-blue-200'
                              : 'bg-redpen-50 text-redpen-800 border-redpen-200'
                          }`}>
                            {row.difficulty}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-center text-ink-600 text-xs">
                          {row.tags || '-'}
                        </td>
                        <td className="py-3.5 px-4 text-center font-semibold text-ink-900 tabular">
                          {row.count}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row.id)}
                            className="p-1.5 rounded text-ink-500 hover:text-redpen-700 hover:bg-redpen-50 transition-colors"
                            title="Remove group"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Add More Questions Link Button */}
            <div className="mt-4">
              <button
                type="button"
                onClick={onOpenQuestionPicker}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add More Questions</span>
              </button>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-8 py-4 border-t border-ink-200 bg-paper-card flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 border border-ink-300 bg-white text-ink-800 hover:bg-blue-50 text-xs font-semibold rounded-md transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex items-center gap-1.5 px-6 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-md transition-colors"
          >
            <Check className="w-4 h-4" />
            <span>Save Section</span>
          </button>
        </div>
      </div>
    </div>
  );
};
