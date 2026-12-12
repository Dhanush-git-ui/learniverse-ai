/** Route-level loading state: a quiet label and a line being drawn, instead of a spinner. */
export function PageLoading({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="min-h-screen bg-paper grid place-items-center">
      <div className="w-48">
        <p className="label-mono text-center">{label.replace(/\.+$/, '').replace(/…$/, '')}</p>
        <div className="mt-3 h-px w-full overflow-hidden bg-ink-200">
          <div className="h-full w-1/3 bg-ink-900 page-loading-bar" />
        </div>
      </div>
      <style>{`
        .page-loading-bar { animation: page-loading 1.1s cubic-bezier(0.77,0,0.175,1) infinite; }
        @keyframes page-loading { from { transform: translateX(-100%); } to { transform: translateX(300%); } }
      `}</style>
    </div>
  );
}
