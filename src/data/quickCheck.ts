/**
 * The ten-question starting check on /start: two questions in each area a placement
 * test covers. The score per area (0-2) decides what the Today plan teaches first.
 */
export type StudyArea = 'quant' | 'logical' | 'verbal' | 'cs' | 'coding';

export const STUDY_AREAS: { id: StudyArea; label: string }[] = [
  { id: 'quant', label: 'Quantitative aptitude' },
  { id: 'logical', label: 'Logical reasoning' },
  { id: 'verbal', label: 'Verbal ability' },
  { id: 'cs', label: 'CS fundamentals' },
  { id: 'coding', label: 'Coding and DSA' },
];

export interface QuickCheckQuestion {
  id: string;
  area: StudyArea;
  prompt: string;
  code?: string;
  options: string[];
  /** Index into options. */
  answer: number;
  explanation: string;
}

export const QUICK_CHECK: QuickCheckQuestion[] = [
  {
    id: 'qc-quant-1',
    area: 'quant',
    prompt: 'A shirt marked at ₹800 is sold at a 15% discount. What is the selling price?',
    options: ['₹720', '₹680', '₹665', '₹640'],
    answer: 1,
    explanation: '15% of 800 is 120, so the price is 800 − 120 = ₹680.',
  },
  {
    id: 'qc-quant-2',
    area: 'quant',
    prompt: 'A train 150 m long runs at 54 km/h. How long does it take to pass a pole?',
    options: ['9 seconds', '12 seconds', '15 seconds', '10 seconds'],
    answer: 3,
    explanation: '54 km/h is 54 × 5/18 = 15 m/s, and 150 ÷ 15 = 10 seconds.',
  },
  {
    id: 'qc-logical-1',
    area: 'logical',
    prompt: 'What comes next: 3, 6, 12, 24, ?',
    options: ['48', '36', '30', '42'],
    answer: 0,
    explanation: 'Each term doubles: 24 × 2 = 48.',
  },
  {
    id: 'qc-logical-2',
    area: 'logical',
    prompt: 'Pointing to a man, Riya says, "He is the son of my mother\'s only brother." How is he related to Riya?',
    options: ['Brother', 'Nephew', 'Cousin', 'Uncle'],
    answer: 2,
    explanation: "Her mother's brother is her uncle, and her uncle's son is her cousin.",
  },
  {
    id: 'qc-verbal-1',
    area: 'verbal',
    prompt: 'Choose the word closest in meaning to ABUNDANT.',
    options: ['Scarce', 'Plentiful', 'Hidden', 'Careful'],
    answer: 1,
    explanation: 'Abundant means existing in large quantities, which is plentiful.',
  },
  {
    id: 'qc-verbal-2',
    area: 'verbal',
    prompt: 'Which sentence is grammatically correct?',
    options: [
      'Each of the students have submitted the form.',
      'Each of the student has submitted the form.',
      'Each of the students has submitted the form.',
      'Each of the students have submit the form.',
    ],
    answer: 2,
    explanation: '"Each" is singular, so it takes "has", and "of the" is followed by the plural "students".',
  },
  {
    id: 'qc-cs-1',
    area: 'cs',
    prompt: 'In SQL, which clause filters groups after GROUP BY?',
    options: ['WHERE', 'ORDER BY', 'LIMIT', 'HAVING'],
    answer: 3,
    explanation: 'WHERE filters rows before grouping; HAVING filters the groups afterwards.',
  },
  {
    id: 'qc-cs-2',
    area: 'cs',
    prompt: 'Which OOP feature lets the same method call behave differently depending on the object\'s class?',
    options: ['Polymorphism', 'Encapsulation', 'Abstraction', 'Inheritance'],
    answer: 0,
    explanation: 'Polymorphism: one interface, different behaviour per class (method overriding).',
  },
  {
    id: 'qc-coding-1',
    area: 'coding',
    prompt: 'A sorted list holds 10 lakh roll numbers. In the worst case, about how many comparisons does binary search need to find one?',
    options: ['About 1,000', 'About 20', 'About 5 lakh', 'About 10 lakh'],
    answer: 1,
    explanation: 'Each comparison halves what is left, and 2²⁰ is about 10.5 lakh, so roughly 20 comparisons: O(log n).',
  },
  {
    id: 'qc-coding-2',
    area: 'coding',
    prompt: 'What does this Python code print?',
    code: 'x = [1, 2, 3]\ny = x\ny.append(4)\nprint(len(x))',
    options: ['3', 'Error', '4', '1'],
    answer: 2,
    explanation: 'y = x makes both names point to the same list, so appending through y changes x too.',
  },
];

/** Correct answers per area, 0-2, from the answers chosen (index per question id). */
export function scoreQuickCheck(answers: Record<string, number>): Record<StudyArea, number> {
  const scores: Record<StudyArea, number> = { quant: 0, logical: 0, verbal: 0, cs: 0, coding: 0 };
  for (const q of QUICK_CHECK) {
    if (answers[q.id] === q.answer) scores[q.area] += 1;
  }
  return scores;
}
