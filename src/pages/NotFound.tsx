import { Link, useLocation } from "react-router-dom";
import Navbar from "@/components/Navbar";

const NotFound = () => {
  const { pathname } = useLocation();
  return (
    <div className="min-h-screen bg-paper flex flex-col">
      <Navbar />
      <main className="flex-1 mx-auto w-full max-w-[1100px] px-5 sm:px-8 pt-32 pb-24 grid gap-12 lg:grid-cols-[1fr_auto] lg:items-center">
        <div>
          <p className="label-mono">Error 404</p>
          <h1 className="mt-3 text-5xl sm:text-7xl font-semibold tracking-[-0.03em] text-ink-950 max-w-2xl">
            This page isn't in the syllabus.
          </h1>
          <p className="mt-5 max-w-lg text-lg text-ink-600">
            Nothing lives at <code className="rounded-sm bg-ink-100 px-1.5 py-0.5 text-[0.9em] text-ink-900 break-all">{pathname}</code>.
            The link may be old, or mistyped.
          </p>
          <div className="mt-9 flex flex-wrap gap-4">
            <Link to="/topics" className="btn-primary">Go to topics</Link>
            <Link to="/" className="btn-ghost">Home</Link>
          </div>
        </div>
        {/* A search that ran off the end of the array. */}
        <figure aria-hidden="true" className="paper-grid rounded-xl border border-ink-300 p-6 w-full max-w-sm">
          <div className="grid grid-cols-5 gap-1.5">
            {[2, 5, 8, 13, 21].map(n => (
              <span key={n} className="aspect-square grid place-items-center rounded-[4px] border border-ink-300 font-mono text-sm text-ink-400 line-through decoration-redpen-500 decoration-2">{n}</span>
            ))}
          </div>
          <p className="mt-3 font-mono text-xs text-ink-600">search({pathname.length > 18 ? pathname.slice(0, 18) + "…" : pathname}) → <span className="text-redpen-600 font-semibold">-1</span></p>
          <p className="mt-4 font-hand text-2xl text-redpen-600 -rotate-2">checked every cell. not here.</p>
        </figure>
      </main>
    </div>
  );
};

export default NotFound;
