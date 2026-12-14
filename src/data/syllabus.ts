/** The order topics are taught in, and what each one builds on. Used by the Topics contents page. */
export const SYLLABUS_ORDER = [
  'complexity-analysis',
  'searching-algorithms',
  'sorting-algorithms',
  'hash-tables',
  'linked-lists',
  'stack-queue',
  'binary-trees',
  'graph-algorithms',
  'greedy-algorithms',
  'dynamic-programming',
];

export const BUILDS_ON: Record<string, string[]> = {
  'searching-algorithms': ['complexity-analysis'],
  'sorting-algorithms': ['searching-algorithms'],
  'hash-tables': ['searching-algorithms'],
  'stack-queue': ['linked-lists'],
  'binary-trees': ['linked-lists'],
  'graph-algorithms': ['stack-queue', 'binary-trees'],
  'greedy-algorithms': ['sorting-algorithms'],
  'dynamic-programming': ['sorting-algorithms', 'hash-tables', 'binary-trees'],
};

/** The placement-test track: aptitude, English and the CS subjects in the technical MCQ and SQL rounds. */
export const PLACEMENT_ORDER = [
  'quantitative-aptitude',
  'logical-reasoning',
  'verbal-ability',
  'sql-queries',
  'dbms-fundamentals',
  'operating-systems',
  'computer-networks',
  'oop-concepts',
];

export const PLACEMENT_BUILDS_ON: Record<string, string[]> = {
  'dbms-fundamentals': ['sql-queries'],
};

export interface SyllabusTrack {
  id: 'dsa' | 'placement';
  title: string;
  description: string;
  order: string[];
  buildsOn: Record<string, string[]>;
}

export const TRACKS: SyllabusTrack[] = [
  {
    id: 'dsa',
    title: 'Data structures and algorithms',
    description: 'The coding round: each chapter has an explanation, practice questions, a coding challenge and the AI tutor.',
    order: SYLLABUS_ORDER,
    buildsOn: BUILDS_ON,
  },
  {
    id: 'placement',
    title: 'Aptitude and CS fundamentals',
    description: 'The aptitude, verbal, technical MCQ and SQL rounds: key facts, worked examples, practice questions and the AI tutor.',
    order: PLACEMENT_ORDER,
    buildsOn: PLACEMENT_BUILDS_ON,
  },
];

/** The track a topic belongs to and its position in that track, or undefined for an unknown slug. */
export function trackPosition(slug: string): { track: SyllabusTrack; index: number } | undefined {
  for (const track of TRACKS) {
    const index = track.order.indexOf(slug);
    if (index !== -1) return { track, index };
  }
  return undefined;
}

export function prerequisitesOf(slug: string): string[] {
  return trackPosition(slug)?.track.buildsOn[slug] ?? [];
}
