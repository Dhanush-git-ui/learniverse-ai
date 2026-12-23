/** The domain a training batch belongs to: AIML n, CDS n, software (SW n, FSD) or core (DES, ES, EV, M, VLSI).
 * Year 3 names carry a "CST-" prefix, such as "CST-SW 1". */
export function domainOf(name: string): string {
  const prefix = name.trim().toUpperCase().replace(/^CST-/, '').replace(/\s*\d+$/, '');
  if (prefix === 'AIML') return 'AIML';
  if (prefix === 'CDS') return 'CDS';
  if (prefix === 'SW' || prefix === 'FSD') return 'Software';
  if (['DES', 'ES', 'EV', 'M', 'VLSI'].includes(prefix)) return 'Core';
  return 'Other';
}

export const DOMAIN_ORDER = ['AIML', 'CDS', 'Software', 'Core', 'Other'];

/** "AIML" or "AIML, CDS": the domains of the batches a test was scheduled for, or "" with no batches. */
export function domainLabel(batches: readonly string[] | undefined): string {
  const found = new Set((batches ?? []).map(domainOf));
  return DOMAIN_ORDER.filter(name => found.has(name)).join(', ');
}
