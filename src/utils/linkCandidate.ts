/** Details of a student who registered through a test link, kept for display only. */
export interface LinkCandidate {
  roll_number: string;
  display_roll: string;
  name: string;
  branch?: string;
  section?: string;
  guest_test_id: string;
}

export function linkCandidate(testId: string | null | undefined): LinkCandidate | null {
  try {
    const stored = JSON.parse(localStorage.getItem('learniverse_student') || 'null');
    return testId && stored?.guest_test_id === testId && stored.display_roll ? stored : null;
  } catch {
    return null;
  }
}
