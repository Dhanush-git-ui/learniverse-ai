import { useEffect, useState } from 'react';
import { listTestStudents } from '@/services/adminQuestionBankService';
import type { KnownStudent } from '@/components/admin/StudentPicker';

const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** A test's students as they are now: who is on it, who has started, and their details. */
export function useCurrentStudents(testId: string, enabled: boolean) {
  const [state, setState] = useState<{ initial: Set<string>; locked: Set<string>; known: Map<string, KnownStudent> } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listTestStudents(testId).then(result => {
      if (cancelled) return;
      setState({
        initial: new Set(result.students.map(student => student.key)),
        locked: new Set(result.students.filter(student => student.attempts > 0).map(student => student.key)),
        known: new Map(result.students.map(student => [student.key, {
          name: student.name, academic_year: student.academic_year, department: student.department, section: student.section,
        }])),
      });
    }).catch(cause => { if (!cancelled) setError(errorText(cause, 'Could not load the students.')); });
    return () => { cancelled = true; };
  }, [testId, enabled]);
  return { current: state, error };
}
