/** Roll numbers in pasted text or a CSV: 8 to 12 letters and digits with at least one digit, so names are skipped. */
export function parseRollNumbers(text: string): string[] {
  return [...new Set(text.toUpperCase().split(/[^A-Z0-9]+/).filter(token => /^(?=.*\d)[A-Z0-9]{8,12}$/.test(token)))];
}
/** The roll-number column of a CSV: the column whose header mentions "roll", else the first column. */
export function rollColumn(text: string): string {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  const cells = (line: string) => line.split(/[,;\t]/).map(cell => cell.trim().replace(/^"|"$/g, ''));
  const column = lines.length ? cells(lines[0]).findIndex(cell => /roll/i.test(cell)) : -1;
  return (column >= 0 ? lines.slice(1) : lines).map(line => cells(line)[Math.max(column, 0)] ?? '').join('\n');
}
export function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

const ROSTER_ROLL = /^(?=.*\d)[A-Z0-9./_-]{6,30}$/;

/** Students in pasted text or a CSV: one per line as "roll", "roll, name", "S.No, roll, name" or tab-separated
 *  cells from a spreadsheet. Header rows and serial numbers are skipped; a repeated roll number is kept once. */
export function parseRoster(text: string): { roll_number: string; name: string }[] {
  const found = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = /[\t,;]/.test(line)
      ? line.split(/[\t,;]/).map(cell => cell.trim().replace(/^"|"$/g, '').trim()).filter(Boolean)
      : line.trim().split(/\s+/).filter(Boolean);
    const rollIndex = cells.findIndex(cell => ROSTER_ROLL.test(cell.toUpperCase()));
    if (rollIndex < 0) continue;
    const rolls = cells.filter(cell => ROSTER_ROLL.test(cell.toUpperCase()));
    // A line of several roll numbers (no names) lists several students.
    if (!/[\t,;]/.test(line) && rolls.length === cells.length) {
      rolls.forEach(roll => { if (!found.has(roll.toUpperCase())) found.set(roll.toUpperCase(), ''); });
      continue;
    }
    const roll = cells[rollIndex].toUpperCase();
    const words = cells.filter((cell, index) => index !== rollIndex && !/^\d{1,5}\.?$/.test(cell) && /[A-Za-z]/.test(cell)
      && !ROSTER_ROLL.test(cell.toUpperCase()));
    // Spreadsheet cells: the first text cell is the name (later ones are branch, section…). Plain text: all words.
    const name = /[\t,;]/.test(line) ? (words[0] ?? '') : words.join(' ');
    if (!found.get(roll)) found.set(roll, name);
  }
  return [...found].map(([roll_number, name]) => ({ roll_number, name }));
}
