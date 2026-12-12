/** Route-level loading state: crisp progress rule on white instead of a spinner. */
export function PageLoading({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="min-h-screen bg-white grid place-items-center px-6">
      <div className="w-52">
        <p className="font-sans text-sm font-medium text-center text-ink-600">
          {label.replace(/\.+$/, '').replace(/…$/, '')}
        </p>
        <div className="mt-3 h-0.5 w-full overflow-hidden rounded-full bg-blue-100">
          <div className="h-full w-1/3 rounded-full bg-blue-700 page-loading-bar" />
        </div>
      </div>
      <style>{`
        .page-loading-bar { animation: page-loading 1.1s cubic-bezier(0.77,0,0.175,1) infinite; }
        @keyframes page-loading { from { transform: translateX(-100%); } to { transform: translateX(300%); } }
      `}</style>
    </div>
  );
}
