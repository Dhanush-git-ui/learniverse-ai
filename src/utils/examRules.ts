export type ExamRules = {
  negative_marks?: number;
  sections?: { name: string; minutes: number }[];
  all_or_nothing_coding?: boolean;
};

export function examRuleLines(rules: ExamRules | null | undefined): string[] {
  if (!rules) return [];
  const lines: string[] = [];
  if (rules.sections?.length) {
    lines.push(`Each section has its own timer: ${rules.sections.map(s => `${s.name} ${s.minutes} min`).join(', ')}. You cannot return to a section once it closes.`);
    if (rules.sections.length > 1) {
      lines.push('You can finish a section early and move on. Unused time is added to the next section, but you cannot come back.');
    }
  }
  if (rules.negative_marks) lines.push(`A wrong answer costs ${rules.negative_marks} marks. A blank answer costs nothing.`);
  if (rules.all_or_nothing_coding) lines.push('A coding question earns marks only if every test case passes. Press Submit code.');
  return lines;
}
