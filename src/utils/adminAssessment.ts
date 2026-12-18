import type { AdminAssessment, AssessmentSection } from '@/types/adminAssessment';

export function buildAssessmentDraft(id: string, title: string, sections: AssessmentSection[]): AdminAssessment {
  const normalizedSections = sections.map(section => {
    const questionsCount = section.selectedQuestionIds?.length ?? 0;
    return { ...section, questionsCount, score: Math.round(questionsCount * (section.marksPerQuestion ?? 1) * 100) / 100 };
  });
  return {
    id, title: title.trim(), publishedOn: '', startTime: '', endTime: '', status: 'Draft',
    totalTime: normalizedSections.reduce((sum, section) => sum + section.timeLimit, 0),
    totalScore: Math.round(normalizedSections.reduce((sum, section) => sum + section.score, 0) * 100) / 100,
    sections: normalizedSections,
  };
}

export function confirmDiscardAssessmentDraft() {
  return window.confirm('Leave this assessment? Unsaved changes will be lost.');
}

export const SUPPORTED_SECTION_TYPES = ['MCQ', 'Coding', 'SQL', 'Written'] as const;
export const MAX_ASSESSMENT_MINUTES = 480;

/** What is still missing from one section, or null when it is ready. */
export function sectionIssue(section: AssessmentSection): string | null {
  const count = section.selectedQuestionIds?.length ?? 0;
  if (!(SUPPORTED_SECTION_TYPES as readonly string[]).includes(section.type)) return `${section.type} sections can't be published`;
  if (!count) return 'No questions yet';
  if (section.targetQuestionsCount && count < section.targetQuestionsCount) {
    return `${section.targetQuestionsCount - count} short of ${section.targetQuestionsCount}`;
  }
  return null;
}

/** Reasons the assessment can't be scheduled yet. A shortfall against a template target is only a warning. */
export function assessmentBlockers(title: string, sections: AssessmentSection[]): string[] {
  const blockers: string[] = [];
  if (title.trim().length < 2) blockers.push('Give the assessment a name.');
  if (!sections.length) blockers.push('Add at least one section.');
  const empty = sections.filter(section => !(section.selectedQuestionIds?.length));
  if (empty.length) blockers.push(`Add questions to ${empty.map(section => section.name).join(', ')}.`);
  const unsupported = sections.filter(section => !(SUPPORTED_SECTION_TYPES as readonly string[]).includes(section.type));
  if (unsupported.length) blockers.push(`Remove ${unsupported.map(section => section.name).join(', ')}: that section type can't be published.`);
  const minutes = sections.reduce((sum, section) => sum + (section.timeLimit || 0), 0);
  if (minutes > MAX_ASSESSMENT_MINUTES) blockers.push(`Cut the total time to ${MAX_ASSESSMENT_MINUTES} minutes or less (now ${minutes}).`);
  return blockers;
}

/** A fresh, unsaved copy of a test's sections, for starting a new draft from a published test. */
export function copySectionsForDraft(sections: AssessmentSection[]): AssessmentSection[] {
  return sections.map(section => {
    const selectedQuestionIds = [...(section.selectedQuestionIds ?? [])];
    return {
      ...section,
      id: crypto.randomUUID(),
      selectedQuestionIds,
      questionBreakdown: section.questionBreakdown?.map(item => ({ ...item })) ?? [],
      questionsCount: selectedQuestionIds.length,
      score: Math.round(selectedQuestionIds.length * (section.marksPerQuestion ?? 1) * 100) / 100,
    };
  });
}

/** True when a saved test was built from bank questions, so its sections can seed a new draft. */
export function canDuplicateAssessment(assessment: AdminAssessment): boolean {
  return !assessment.scheduledUpload && assessment.sections.length > 0
    && assessment.sections.every(section => (section.selectedQuestionIds?.length ?? 0) > 0);
}

/** Today's date in Asia/Kolkata as YYYY-MM-DD, the zone exam windows are entered in. */
export function kolkataToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function kolkataInstant(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+05:30`);
}

/** Mirrors the server's window rules so the admin sees the problem before publishing. */
export function scheduleWindowError(date: string, start: string, end: string, durationMinutes: number, now = new Date()): string | null {
  if (!date || !start || !end) return null;
  const opens = kolkataInstant(date, start);
  const closes = kolkataInstant(date, end);
  if (Number.isNaN(opens) || Number.isNaN(closes)) return 'Enter a valid date and times.';
  if (closes <= opens) return 'The closing time must be after the opening time.';
  if (closes <= now.getTime()) return 'This window has already closed. Pick a later date or time.';
  const available = (closes - Math.max(opens, now.getTime())) / 60000;
  if (available < durationMinutes) {
    return `The window leaves ${Math.floor(available)} minutes, but the test takes ${durationMinutes}. Widen it.`;
  }
  return null;
}

/** A stored instant as the Asia/Kolkata date and time the admin typed (seconds kept if it had any). */
export function kolkataParts(iso?: string): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso)).map(part => [part.type, part.value]));
  const time = `${parts.hour}:${parts.minute}${parts.second !== '00' ? `:${parts.second}` : ''}`;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time };
}

/** Roll numbers typed or pasted, one per line or separated by commas or spaces. */
export function parseRollNumbers(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map(roll => roll.trim().toUpperCase()).filter(Boolean))];
}

/** How a picked list differs from the test's current one. */
export function pickChanges(initial: Set<string>, picked: Set<string>) {
  return {
    added: [...picked].filter(roll => !initial.has(roll)),
    removed: [...initial].filter(roll => !picked.has(roll)),
  };
}
