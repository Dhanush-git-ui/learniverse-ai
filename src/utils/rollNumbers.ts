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
