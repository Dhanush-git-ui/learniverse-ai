export function trainerTestLink(testId: string): string {
  return `/assessment?trainerTestId=${encodeURIComponent(testId)}`;
}
