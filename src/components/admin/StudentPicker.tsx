import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  listScheduledTestCohorts, listYearStudents, type RosterStudent, type StudentCohort,
} from '../../services/adminQuestionBankService';
import { parseRollNumbers } from '../../utils/adminAssessment';

const fieldStyle = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** What the picker knows about a student who is already on the test, for showing students of other years. */
export type KnownStudent = { name: string; academic_year: string; department: string; section: string };

/** A checkbox that also shows "some of these", for a class where only some students are ticked. */
function GroupCheckbox({ checked, some, label, disabled, onChange }: {
  checked: boolean; some: boolean; label: string; disabled?: boolean; onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !checked; }, [some, checked]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} disabled={disabled}
    onChange={event => onChange(event.target.checked)} />;
}

/**
 * Tick and untick students one by one, or a whole class at once. Students in `locked` have started and stay ticked.
 * Students on the test from another year, or typed in by roll number, are listed under "Other students".
 */
export function StudentPicker({ selected, locked, known, onChange, disabled }: {
  selected: Set<string>; locked: Set<string>; known: Map<string, KnownStudent>;
  onChange: (next: Set<string>) => void; disabled?: boolean;
}) {
  const [cohorts, setCohorts] = useState<StudentCohort[]>([]);
  const [year, setYear] = useState('');
  const [students, setStudents] = useState<RosterStudent[] | null>(null);
  const [search, setSearch] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [rolls, setRolls] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    listScheduledTestCohorts().then(({ groups }) => {
      if (cancelled) return;
      setCohorts(groups);
      // Open the year most of the test's students are in, so its current list shows straight away.
      const counts = new Map<string, number>();
      known.forEach(student => counts.set(student.academic_year, (counts.get(student.academic_year) ?? 0) + 1));
      const years = [...new Set(groups.map(group => group.academic_year))];
      const likely = [...counts.entries()].filter(([value]) => years.includes(value)).sort((a, b) => b[1] - a[1])[0]?.[0];
      setYear(current => current || likely || years[0] || '');
    }).catch(cause => { if (!cancelled) setError(errorText(cause, 'Could not load classes.')); });
    return () => { cancelled = true; };
    // The year is chosen once, from the students the test had when the picker opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!year) return;
    let cancelled = false;
    setStudents(null);
    listYearStudents(year)
      .then(result => { if (!cancelled) setStudents(result.students); })
      .catch(cause => { if (!cancelled) setError(errorText(cause, 'Could not load the students.')); });
    return () => { cancelled = true; };
  }, [year]);

  const needle = search.trim().toLowerCase();
  const matches = (roll: string, name: string) =>
    (!needle || roll.toLowerCase().includes(needle) || name.toLowerCase().includes(needle))
    && (!onlySelected || selected.has(roll));

  const classes = useMemo(() => {
    const byClass = new Map<string, RosterStudent[]>();
    for (const student of students ?? []) {
      const label = `${student.department} · ${student.section}`;
      byClass.set(label, [...(byClass.get(label) ?? []), student]);
    }
    return [...byClass.entries()];
  }, [students]);
  const inYear = useMemo(() => new Set((students ?? []).map(student => student.roll_number)), [students]);
  const others = [...selected].filter(roll => !inYear.has(roll)).sort();

  const update = (rollsToChange: string[], checked: boolean) => {
    const next = new Set(selected);
    for (const roll of rollsToChange) {
      if (checked) next.add(roll);
      else if (!locked.has(roll)) next.delete(roll);
    }
    onChange(next);
  };

  const addTyped = () => {
    const typed = parseRollNumbers(rolls);
    if (!typed.length) return;
    update(typed, true);
    setRolls('');
  };

  const row = (roll: string, name: string, detail?: string) => (
    <label key={roll} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted/50">
      <input type="checkbox" aria-label={`Select ${roll}`} checked={selected.has(roll)} disabled={disabled || locked.has(roll)}
        title={locked.has(roll) ? 'Started students stay on the test' : undefined}
        onChange={event => update([roll], event.target.checked)} />
      <span className="tabular-nums font-medium">{roll}</span>
      <span className="truncate text-muted-foreground">{name || '—'}</span>
      {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
      {locked.has(roll) && <span className="ml-auto shrink-0 text-xs text-muted-foreground">Started</span>}
    </label>
  );

  const shownOthers = others.filter(roll => matches(roll, known.get(roll)?.name ?? ''));
  const years = [...new Set(cohorts.map(group => group.academic_year))];

  return (
    <div className="space-y-2">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-end gap-2">
        {years.length > 0 && <label className="w-40 space-y-1 text-sm">Academic year
          <select value={year} className={fieldStyle} disabled={disabled} onChange={event => setYear(event.target.value)}>
            {years.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>}
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search students to pick" placeholder="Search roll or name" className="h-9 pl-9"
            value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={onlySelected} onChange={event => setOnlySelected(event.target.checked)} />Selected only
        </label>
      </div>

      <div className="max-h-80 overflow-y-auto rounded-md border">
        {year && !students && !error && <p role="status" className="p-3 text-sm text-muted-foreground">Loading students…</p>}
        {students && !students.length && <p className="p-3 text-sm text-muted-foreground">No students in {year}.</p>}
        {classes.map(([label, members]) => {
          const shown = members.filter(student => matches(student.roll_number, student.name));
          if (!shown.length) return null;
          const picked = members.filter(student => selected.has(student.roll_number)).length;
          return (
            <section key={label} aria-label={label} className="border-b last:border-b-0">
              <div className="sticky top-0 flex items-center gap-2 bg-muted/60 px-2 py-1.5 text-sm font-medium backdrop-blur">
                <GroupCheckbox label={`Select all of ${label}`} checked={picked === members.length} some={picked > 0}
                  disabled={disabled} onChange={checked => update(members.map(student => student.roll_number), checked)} />
                {label}<span className="ml-auto text-xs font-normal text-muted-foreground">{picked} / {members.length}</span>
              </div>
              <div className="py-1">{shown.map(student => row(student.roll_number, student.name))}</div>
            </section>
          );
        })}
        {shownOthers.length > 0 && <section aria-label="Other students" className="border-t">
          <p className="bg-muted/60 px-2 py-1.5 text-sm font-medium">Other students on this test</p>
          <div className="py-1">{shownOthers.map(roll => {
            const student = known.get(roll);
            return row(roll, student?.name ?? '', student
              ? [student.academic_year, student.department, student.section].filter(Boolean).join(' · ')
              : 'Added by roll number');
          })}</div>
        </section>}
      </div>

      <div className="flex gap-2">
        <Input aria-label="Add roll numbers" placeholder="Add roll numbers, comma separated" className="h-9"
          value={rolls} disabled={disabled} onChange={event => setRolls(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addTyped(); } }} />
        <Button type="button" variant="outline" size="sm" className="h-9" disabled={disabled || !rolls.trim()} onClick={addTyped}>Add</Button>
      </div>
    </div>
  );
}
