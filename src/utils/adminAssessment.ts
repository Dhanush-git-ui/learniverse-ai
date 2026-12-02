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
