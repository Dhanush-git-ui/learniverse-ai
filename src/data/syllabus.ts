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
