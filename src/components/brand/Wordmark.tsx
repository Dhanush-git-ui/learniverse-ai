/** The Learniverse mark: a three-node graph with the "you are here" node highlighted. */
export function Glyph({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M6 18 L12 6.5 L18 18" fill="none" stroke="#1B1A17" strokeWidth={1.8} strokeLinejoin="round" />
      <path d="M6 18 H18" fill="none" stroke="#1B1A17" strokeWidth={1.8} strokeDasharray="2 2.5" />
      <circle cx={6} cy={18} r={3.1} fill="#FFFDF8" stroke="#1B1A17" strokeWidth={1.8} />
      <circle cx={18} cy={18} r={3.1} fill="#FFFDF8" stroke="#1B1A17" strokeWidth={1.8} />
      <circle cx={12} cy={6.5} r={3.6} fill="#F6D447" stroke="#1B1A17" strokeWidth={1.8} />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2 select-none">
      <Glyph className="w-7 h-7 flex-none" />
      <span className="font-display text-[22px] font-semibold tracking-[-0.02em] leading-none text-ink-950">Learniverse</span>
    </span>
  );
}
