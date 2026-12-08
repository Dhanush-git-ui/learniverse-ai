export function trainerTestLink(testId: string, openRegistration = false): string {
  return openRegistration
    ? `/join/${encodeURIComponent(testId)}`
    : `/assessment?trainerTestId=${encodeURIComponent(testId)}`;
}
