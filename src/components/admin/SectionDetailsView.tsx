import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AssessmentSection } from '../../types/adminAssessment';

interface SectionDetailsViewProps {
  section: AssessmentSection;
  onBack: () => void;
  onSave: (section: AssessmentSection) => void;
  onOpenQuestionPicker: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onAutoFill?: () => void;
  autoFilling?: boolean;
  autoFillMessage?: string;
}

export function SectionDetailsView({ section, onBack, onSave, onOpenQuestionPicker, onDirtyChange, onAutoFill, autoFilling = false, autoFillMessage = '' }: SectionDetailsViewProps) {
  const [name, setName] = useState(section.name);
  const [minutes, setMinutes] = useState(String(section.timeLimit));
  const [points, setPoints] = useState(String(section.marksPerQuestion ?? 1));
  const dirty = name !== section.name || minutes !== String(section.timeLimit) || points !== String(section.marksPerQuestion ?? 1);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const count = section.selectedQuestionIds?.length ?? 0;
  const marks = Math.round(count * Number(points) * 100) / 100;
  const valid = name.trim().length > 0 && Number.isInteger(Number(minutes)) && Number(minutes) >= 1
    && Number(minutes) <= 480 && /^\d+(?:\.\d{1,2})?$/.test(points) && Number(points) >= 0.01 && Number(points) <= 100;

  const save = (next: () => void) => {
    if (!valid) return;
    onSave({ ...section, name: name.trim(), timeLimit: Number(minutes), questionsCount: count, marksPerQuestion: Number(points), score: marks });
    next();
  };

  return (
    <section className="mx-auto max-w-4xl space-y-4 p-4">
      <header>
        <Button variant="ghost" size="sm" className="-ml-2 h-7 gap-1.5 px-2" disabled={!valid} onClick={() => save(onBack)}>
          <ArrowLeft className="h-4 w-4" /> Back to sections
        </Button>
        <h1 className="mt-1 text-xl font-semibold">Configure {section.type} section</h1>
        <p className="text-xs text-muted-foreground">
          {section.targetQuestionsCount ? `${count} of ${section.targetQuestionsCount} target questions` : `${count} selected questions`} · {marks} marks
        </p>
      </header>
      <fieldset className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-3">
        <label className="space-y-1 text-sm">Section name
          <Input value={name} maxLength={160} onChange={event => setName(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">{section.useSectionTimer ? 'Section timer (minutes)' : 'Minutes toward exam total'}
          <Input type="number" min="1" max="480" step="1" value={minutes} onChange={event => setMinutes(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">Marks per question
          <Input type="number" min="0.01" max="100" step="0.01" value={points} onChange={event => setPoints(event.target.value)} />
        </label>
      </fieldset>
      {!valid && <p role="status" className="text-sm text-muted-foreground">Enter a name, 1–480 whole minutes, and 0.01–100 marks per question.</p>}
      <div className="space-y-2 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Selected questions</h2>
          <div className="flex flex-wrap gap-2">
            {onAutoFill && section.targetBreakdown?.length ? (
              <Button variant="outline" size="sm" className="gap-1.5" disabled={!valid || autoFilling} onClick={() => save(onAutoFill)}>
                <Sparkles className="h-4 w-4" /> {autoFilling ? 'Filling…' : 'Auto-fill to target'}
              </Button>
            ) : null}
            <Button variant="outline" size="sm" className="gap-1.5" disabled={!valid} onClick={() => save(onOpenQuestionPicker)}>
              <Plus className="h-4 w-4" /> Choose questions
            </Button>
          </div>
        </div>
        {autoFillMessage && <p role="status" className="text-xs text-ink-700">{autoFillMessage}</p>}
        {section.targetBreakdown?.length ? (
          <p className="text-xs text-muted-foreground">Template mix: {section.targetBreakdown.map(item => `${item.count} ${item.topic} (${item.difficulty})`).join(', ')}</p>
        ) : null}
        {!count ? <p className="text-sm text-muted-foreground">Choose approved questions from the bank.</p> : (
          <ul className="divide-y text-sm">
            {section.questionBreakdown.map(item => (
              <li key={item.id} className="flex justify-between gap-2 py-1.5">
                <span>{item.topic} · {item.difficulty}</span><strong>{item.count}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-end"><Button size="sm" disabled={!valid} onClick={() => save(onBack)}>Done</Button></div>
    </section>
  );
}
