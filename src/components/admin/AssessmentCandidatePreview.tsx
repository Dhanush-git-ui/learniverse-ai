import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { previewTrainerTest, type CandidatePreviewQuestion } from '@/services/adminQuestionBankService';
import type { AdminAssessment } from '@/types/adminAssessment';

interface AssessmentCandidatePreviewProps {
  assessment: AdminAssessment;
  instructions: string;
  shuffled: boolean;
  sectionTimers?: boolean;
  negativeMarks?: number;
  onClose: () => void;
}

export function AssessmentCandidatePreview({ assessment, instructions, shuffled, sectionTimers = false, negativeMarks = 0, onClose }: AssessmentCandidatePreviewProps) {
  const [questions, setQuestions] = useState<CandidatePreviewQuestion[] | null>(null);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setQuestions(null);
    setIndex(0);
    previewTrainerTest(assessment, controller.signal).then(result => {
      if (!controller.signal.aborted) setQuestions(result.questions);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load the preview.');
    });
    return () => controller.abort();
  }, [assessment, attempt]);

  const question = questions?.[index];
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Candidate preview</DialogTitle>
          <DialogDescription>{assessment.title} · {assessment.totalTime} minutes · {assessment.totalScore} marks</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-md border bg-muted/40 p-4 text-sm">
          <h3 className="font-semibold">Assessment instructions</h3>
          {instructions.trim() && <p className="whitespace-pre-wrap break-words">{instructions.trim()}</p>}
          <p>Full screen and a webcam are required. {sectionTimers ? 'Each section has its own timer and closes when it runs out.' : 'One timer covers all sections.'} Leaving full screen or switching tabs pauses the assessment. The third violation flags the attempt for review; the fifth submits and disqualifies it.</p>
          {negativeMarks > 0 && <p>A wrong multiple-choice answer costs {negativeMarks} marks. Unanswered questions cost nothing.</p>}
          {shuffled && <p className="text-muted-foreground">The preview shows the original order. Enabled shuffle settings apply during the assessment.</p>}
        </div>
        <ol className="space-y-1 text-sm">
          {assessment.sections.map(section => (
            <li key={section.id} className="flex flex-wrap justify-between gap-x-2">
              <span className="font-medium">{section.name}</span>
              <span className="text-muted-foreground">{section.questionsCount} questions · {section.timeLimit} min · {section.score} marks</span>
            </li>
          ))}
        </ol>
        {error ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">{error}</p>
            <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Retry preview</Button>
          </div>
        ) : !questions ? (
          <p role="status" className="text-sm text-muted-foreground">Loading candidate questions…</p>
        ) : question && (
          <div className="space-y-4 rounded-lg border p-4">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="font-semibold">{question.section_name} · Question {index + 1} of {questions.length}</span>
              <span className="text-muted-foreground">{question.marks} {question.marks === 1 ? 'mark' : 'marks'}</span>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">{question.question}</p>
            {question.options.length > 0 && (
              <ol className="list-[upper-alpha] space-y-2 pl-6 text-sm">
                {question.options.map((option, number) => <li key={number} className="break-words">{option}</li>)}
              </ol>
            )}
            {question.examples?.map((example, number) => (
              <div className="space-y-2 rounded-md bg-muted p-3 text-sm" key={number}>
                <p className="font-medium">Example {number + 1}</p>
                {'input' in example && <pre className="whitespace-pre-wrap break-words">{String(example.input)}</pre>}
                <pre className="whitespace-pre-wrap break-words">{String(example.output ?? example.expected ?? '')}</pre>
              </div>
            ))}
            <div className="flex justify-between gap-2">
              <Button variant="outline" disabled={index === 0} onClick={() => setIndex(value => value - 1)}>Previous question</Button>
              <Button variant="outline" disabled={index + 1 === questions.length} onClick={() => setIndex(value => value + 1)}>Next question</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
