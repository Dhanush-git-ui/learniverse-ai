import { useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AssessmentSection } from '../../types/adminAssessment';

interface SectionDetailsViewProps {
  section: AssessmentSection;
  onBack: () => void;
  onSave: (section: AssessmentSection) => void;
  onOpenQuestionPicker: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function SectionDetailsView({ section, onBack, onSave, onOpenQuestionPicker, onDirtyChange }: SectionDetailsViewProps) {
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
    <section className="mx-auto max-w-4xl space-y-6 p-6">
      <header>
        <Button variant="ghost" className="-ml-3 gap-2" disabled={!valid} onClick={() => save(onBack)}>
          <ArrowLeft className="h-4 w-4" /> Back to sections
        </Button>
        <h1 className="mt-2 text-2xl font-semibold">Configure {section.type} section</h1>
        <p className="mt-1 text-sm text-muted-foreground">{count} selected questions · {marks} marks</p>
      </header>
      <fieldset className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-3">
        <label className="space-y-1 text-sm">Section name
          <Input value={name} maxLength={160} onChange={event => setName(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">Minutes toward exam total
          <Input type="number" min="1" max="480" step="1" value={minutes} onChange={event => setMinutes(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">Marks per question
          <Input type="number" min="0.01" max="100" step="0.01" value={points} onChange={event => setPoints(event.target.value)} />
        </label>
      </fieldset>
      {!valid && <p role="status" className="text-sm text-muted-foreground">Enter a name, 1–480 whole minutes, and 0.01–100 marks per question.</p>}
      <div className="space-y-3 rounded-lg border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Selected questions</h2>
          <Button variant="outline" className="gap-2" disabled={!valid} onClick={() => save(onOpenQuestionPicker)}>
            <Plus className="h-4 w-4" /> Choose questions
          </Button>
        </div>
        {!count ? <p className="text-sm text-muted-foreground">Choose approved questions from the bank.</p> : (
          <ul className="divide-y text-sm">
            {section.questionBreakdown.map(item => (
              <li key={item.id} className="flex justify-between gap-2 py-2">
                <span>{item.topic} · {item.difficulty}</span><strong>{item.count}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-end"><Button disabled={!valid} onClick={() => save(onBack)}>Done</Button></div>
    </section>
  );
}
