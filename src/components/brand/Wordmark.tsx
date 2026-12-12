/** The Learniverse mark: a three-node progression graph anchored in cobalt blue. */
export function Glyph({ className = 'w-6 h-6', inverted = false }: { className?: string; inverted?: boolean }) {
  const stroke = inverted ? '#E2E8F0' : '#0A1628';
  const baseFill = inverted ? '#0B1736' : '#FFFFFF';
  const nodeFill = inverted ? '#60A5FA' : '#1D4ED8';
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M6 18 L12 6.5 L18 18" fill="none" stroke={stroke} strokeWidth={1.8} strokeLinejoin="round" />
      <path d="M6 18 H18" fill="none" stroke={inverted ? '#60A5FA' : '#1D4ED8'} strokeWidth={1.6} strokeDasharray="2 2.5" />
      <circle cx={6} cy={18} r={3.0} fill={baseFill} stroke={stroke} strokeWidth={1.8} />
      <circle cx={18} cy={18} r={3.0} fill={baseFill} stroke={stroke} strokeWidth={1.8} />
      <circle cx={12} cy={6.5} r={3.5} fill={nodeFill} stroke={stroke} strokeWidth={1.8} />
    </svg>
  );
}

export function Wordmark({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 select-none">
      <Glyph className="w-7 h-7 flex-none" inverted={inverted} />
      <span
        className={`font-display text-[22px] font-semibold tracking-[-0.025em] leading-none ${
          inverted ? 'text-white' : 'text-ink-950'
        }`}
      >
        Learniverse
      </span>
    </span>
  );
}
