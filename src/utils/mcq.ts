/** Resolve answer formats used by both authored text options and letter-keyed banks. */
export function resolveCorrectOption(options: string[] = [], answer: string | number | null | undefined): string | undefined {
  if (answer === null || answer === undefined) return undefined;
  const normalizedAnswer = String(answer).trim();
  const directMatch = options.find((option) => option.trim().toLowerCase() === normalizedAnswer.toLowerCase());
  if (directMatch) return directMatch;

  const labelMatch = normalizedAnswer.match(/^(?:option\s*)?([a-z])(?:\s*:.*)?$/i);
  if (labelMatch) {
    const index = labelMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (index >= 0 && index < options.length) return options[index];
  }

  const prefixedOptionMatch = options.find((option) =>
    option.trim().toLowerCase().startsWith(`${normalizedAnswer.toLowerCase()}:`),
  );
  return prefixedOptionMatch;
}

export function getStableQuestionId(topicSlug: string, questionId: string | number | undefined, index: number): string {
  return `${topicSlug || 'topic'}:${questionId ?? `question-${index + 1}`}`;
}
