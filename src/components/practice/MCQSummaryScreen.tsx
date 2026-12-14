import React from 'react';
import { Award, CheckCircle2, XCircle, RotateCcw, ArrowRight, BookOpen, Clock, Target, Lightbulb } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface MCQQuestion {
  id: string;
  question: string;
  options: string[];
  answer: string;
  topic?: string;
  concept?: string;
  explanation_teacher?: string;
  explanation_peer?: string;
  hint_teacher?: string;
  hint_peer?: string;
}

interface MCQSummaryScreenProps {
  topicTitle: string;
  questions: MCQQuestion[];
  selectedAnswers: Record<string, string>;
  timeTakenSeconds?: number;
  onRetry: () => void;
  /** Omitted for lessons that have no coding challenge. */
  onProceedToCoding?: () => void;
}

export default function MCQSummaryScreen({
  topicTitle,
  questions,
  selectedAnswers,
  timeTakenSeconds = 0,
  onRetry,
  onProceedToCoding,
}: MCQSummaryScreenProps) {
  const normalize = (s: string | undefined | null) => (s || '').toString().trim().replace(/\s+/g, ' ').toLowerCase();

  // Compute stats
  let correctCount = 0;
  const answeredCount = Object.keys(selectedAnswers).length;
  const totalCount = questions.length || 1;

  const conceptStats: Record<string, { correct: number; total: number }> = {};

  questions.forEach((q, idx) => {
    const selected = selectedAnswers[q.id];
    const isCorrect = selected && normalize(selected) === normalize(q.answer);
    if (isCorrect) correctCount++;

    const concept = q.concept || q.topic || `Concept ${Math.floor(idx / 3) + 1}`;
    if (!conceptStats[concept]) conceptStats[concept] = { correct: 0, total: 0 };
    conceptStats[concept].total++;
    if (isCorrect) conceptStats[concept].correct++;
  });

  const accuracyPct = Math.round((correctCount / totalCount) * 100);

  const strongConcepts = Object.entries(conceptStats)
    .filter(([_, s]) => s.correct === s.total && s.total > 0)
    .map(([c]) => c);

  const weakConcepts = Object.entries(conceptStats)
    .filter(([_, s]) => s.correct < s.total)
    .map(([c]) => c);

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    if (m === 0) return `${s}s`;
    return `${m}m ${s.toString().padStart(2, '0')}s`;
  };

  const getGradeInfo = (pct: number) => {
    if (pct >= 85) return { label: 'Mastery Level', color: 'text-tick-700', bg: 'bg-paper-card border-tick-200', bar: 'bg-tick-600' };
    if (pct >= 70) return { label: 'Proficient', color: 'text-blue-700', bg: 'bg-paper-card border-blue-200', bar: 'bg-blue-700' };
    if (pct >= 50) return { label: 'Developing', color: 'text-ink-900', bg: 'bg-paper-card border-mark-300', bar: 'bg-mark-500' };
    return { label: 'Needs Remedial Review', color: 'text-redpen-700', bg: 'bg-paper-card border-redpen-200', bar: 'bg-redpen-600' };
  };

  const grade = getGradeInfo(accuracyPct);

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12 animate-fade-in">
      {/* 1. Hero Score Banner */}
      <div className={`p-6 sm:p-8 rounded-lg border ${grade.bg}`}>
        <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="space-y-2 text-center sm:text-left">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-white border border-ink-200 text-ink-700">
              <Award className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              <span>Assessment Completed · {topicTitle}</span>
            </div>
            <h2 className="font-heading text-2xl sm:text-3xl font-semibold text-ink-950">
              Quiz Results & Performance Review
            </h2>
            <p className="text-sm text-ink-600 max-w-xl">
              You answered {correctCount} out of {totalCount} questions accurately. Review the step-by-step solutions below to solidify your understanding.
            </p>
          </div>

          {/* Score Badge */}
          <div className="flex flex-col items-center justify-center p-5 bg-white rounded-lg border border-ink-200 min-w-[150px]">
            <div className="font-display text-4xl font-semibold text-ink-950 tracking-tight tabular">
              {correctCount}<span className="text-ink-500 text-2xl font-medium">/{totalCount}</span>
            </div>
            <div className={`text-base font-semibold mt-0.5 tabular ${grade.color}`}>
              {accuracyPct}% Score
            </div>
            <span className="text-xs font-medium text-ink-600 mt-1">
              {grade.label}
            </span>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-6 w-full h-2.5 rounded-full bg-ink-200 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${grade.bar}`}
            style={{ width: `${Math.max(4, accuracyPct)}%` }}
          />
        </div>
      </div>

      {/* 2. Key Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-lg border border-ink-200 text-center sm:text-left">
          <div className="flex items-center justify-center sm:justify-start gap-2 text-ink-600 text-xs font-medium mb-1">
            <Target className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Accuracy
          </div>
          <div className="text-2xl font-semibold text-ink-950 tabular">{accuracyPct}%</div>
        </div>

        <div className="bg-white p-4 rounded-lg border border-ink-200 text-center sm:text-left">
          <div className="flex items-center justify-center sm:justify-start gap-2 text-ink-600 text-xs font-medium mb-1">
            <CheckCircle2 className="w-4 h-4 text-tick-700" aria-hidden="true" />
            Correct Answers
          </div>
          <div className="text-2xl font-semibold text-tick-700 tabular">{correctCount} <span className="text-xs text-ink-600 font-medium">of {totalCount}</span></div>
        </div>

        <div className="bg-white p-4 rounded-lg border border-ink-200 text-center sm:text-left">
          <div className="flex items-center justify-center sm:justify-start gap-2 text-ink-600 text-xs font-medium mb-1">
            <Clock className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Time Taken
          </div>
          <div className="text-2xl font-semibold text-ink-950 tabular">
            {timeTakenSeconds > 0 ? formatTime(timeTakenSeconds) : '--'}
          </div>
        </div>

        <div className="bg-white p-4 rounded-lg border border-ink-200 text-center sm:text-left">
          <div className="flex items-center justify-center sm:justify-start gap-2 text-ink-600 text-xs font-medium mb-1">
            <Award className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Status
          </div>
          <div className="text-xl font-semibold text-ink-950">
            {accuracyPct >= 70 ? 'Passed' : 'Needs Practice'}
          </div>
        </div>
      </div>

      {/* 3. Concept Mastery Analysis */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Strong Areas */}
        <div className="bg-white p-5 rounded-lg border border-ink-200 space-y-3">
          <div className="flex items-center gap-2 text-tick-700 font-heading font-semibold text-sm">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Demonstrated Strengths</span>
          </div>
          {strongConcepts.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {strongConcepts.map(c => (
                <span key={c} className="px-3 py-1 bg-tick-50 text-tick-800 text-xs font-medium rounded-md border border-tick-200">
                  {c}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-ink-600">Continue practicing to identify your core strong subtopics.</p>
          )}
        </div>

        {/* Growth Areas */}
        <div className="bg-white p-5 rounded-lg border border-ink-200 space-y-3">
          <div className="flex items-center gap-2 text-ink-900 font-heading font-semibold text-sm">
            <Lightbulb className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <span>Recommended Focus Areas</span>
          </div>
          {weakConcepts.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {weakConcepts.map(c => (
                <span key={c} className="px-3 py-1 bg-mark-50 text-ink-900 text-xs font-medium rounded-md border border-mark-300">
                  {c}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-tick-700 font-semibold">Perfect run! No immediate weak areas detected on this topic.</p>
          )}
        </div>
      </div>

      {/* 4. Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-paper-card rounded-lg border border-ink-200">
        <Button
          variant="outline"
          onClick={onRetry}
          className="flex items-center gap-2"
        >
          <RotateCcw className="w-4 h-4" />
          Retry All Questions
        </Button>

        {onProceedToCoding && (
        <Button
          onClick={onProceedToCoding}
          className="flex items-center gap-2"
        >
          <span>Next: Try Coding Challenge</span>
          <ArrowRight className="w-4 h-4" />
        </Button>
        )}
      </div>

      {/* 5. Detailed Question Review */}
      <div className="space-y-4 pt-2">
        <div className="flex items-center justify-between">
          <h3 className="font-heading text-base font-semibold text-ink-950 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-700" aria-hidden="true" />
            Step-by-Step Question Breakdown
          </h3>
          <span className="text-xs text-ink-600 font-medium tabular">
            {answeredCount} of {totalCount} Attempted
          </span>
        </div>

        <div className="space-y-3">
          {questions.map((q, idx) => {
            const selected = selectedAnswers[q.id];
            const isCorrect = selected && normalize(selected) === normalize(q.answer);

            return (
              <div
                key={q.id || idx}
                className={`p-5 rounded-lg border bg-white ${
                  isCorrect
                    ? 'border-tick-200'
                    : 'border-redpen-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-start gap-3">
                    <span className="font-mono text-xs font-semibold text-ink-600 mt-0.5">
                      Q{idx + 1}.
                    </span>
                    <h4 className="text-sm font-semibold text-ink-950 leading-snug">
                      {q.question}
                    </h4>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
                      isCorrect
                        ? 'bg-tick-50 text-tick-800 border border-tick-200'
                        : 'bg-redpen-50 text-redpen-800 border border-redpen-200'
                    }`}
                  >
                    {isCorrect ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                    {isCorrect ? 'Correct' : 'Incorrect'}
                  </span>
                </div>

                {/* Answers Comparison */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs mb-3">
                  <div className={`p-2.5 rounded-md border ${
                    isCorrect
                      ? 'bg-tick-50 border-tick-200 text-tick-800'
                      : 'bg-redpen-50 border-redpen-200 text-redpen-800'
                  }`}>
                    <span className="font-semibold block text-ink-700 mb-0.5">
                      Your Selected Answer:
                    </span>
                    <span className="font-medium">{selected || 'None (Skipped)'}</span>
                  </div>

                  {!isCorrect && (
                    <div className="p-2.5 rounded-md border bg-paper-card border-ink-200 text-ink-900">
                      <span className="font-semibold block text-tick-700 mb-0.5">
                        Correct Answer:
                      </span>
                      <span className="font-semibold">{q.answer}</span>
                    </div>
                  )}
                </div>

                {/* Explanation */}
                {(q.explanation_teacher || q.explanation_peer) && (
                  <div className="p-3 bg-paper-card rounded-md border border-ink-200 text-xs space-y-1">
                    <span className="font-semibold text-ink-900 block">
                      Concept Explanation:
                    </span>
                    <p className="text-ink-700 leading-relaxed">
                      {q.explanation_teacher || q.explanation_peer}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
