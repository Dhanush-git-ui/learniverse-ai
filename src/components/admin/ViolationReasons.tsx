export type ViolationEntry = { type: string; label: string; details?: string; at?: string; counted?: boolean };

const clock = (at?: string) => {
  if (!at) return '';
  const moment = new Date(at);
  return Number.isNaN(moment.getTime())
    ? ''
    : moment.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
};

/** Each proctoring event of one student: when it happened (IST), what it was, what the browser saw and whether it counted. */
export function ViolationReasons({ log }: { log?: ViolationEntry[] }) {
  if (!log?.length) return null;
  return (
    <ol aria-label="Violation reasons" className="mt-1.5 space-y-1 font-sans text-[11px] leading-snug">
      {log.map((v, i) => (
        <li key={`${v.at}-${i}`} className="text-ink-800" title={v.details || undefined}>
          <span className="tabular-nums text-ink-500">{i + 1}. {clock(v.at)}</span>{' '}
          <span className={`font-semibold ${v.counted === false ? 'text-ink-700' : 'text-redpen-700'}`}>{v.label || v.type}</span>
          {v.counted === false && <span className="text-ink-500"> (not counted)</span>}
          {v.details && <span className="block text-ink-600">{v.details}</span>}
        </li>
      ))}
    </ol>
  );
}
