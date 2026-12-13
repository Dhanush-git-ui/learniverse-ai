import { Link, useLocation } from "react-router-dom";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";

const NotFound = () => {
  const { pathname } = useLocation();
  return (
    <div className="min-h-screen bg-white text-ink-900 flex flex-col">
      <Navbar />
      <main className="flex-1 mx-auto w-full max-w-[1100px] px-5 sm:px-8 pt-32 pb-24 grid gap-12 lg:grid-cols-[1fr_auto] lg:items-center">
        <div>
          <p className="font-sans text-sm font-semibold text-blue-700">Error 404</p>
          <h1 className="mt-3 font-display text-4xl sm:text-6xl font-semibold tracking-[-0.025em] text-ink-950 max-w-2xl">
            This page isn't in the syllabus.
          </h1>
          <p className="mt-5 max-w-lg font-sans text-lg text-ink-600">
            Nothing lives at <code className="rounded bg-paper-deep border border-ink-200 px-1.5 py-0.5 text-[0.9em] text-ink-950 break-all">{pathname}</code>.
            The link may be old, or mistyped.
          </p>
          <div className="mt-9 flex flex-wrap gap-3.5">
            <Link to="/topics" className="btn-primary">Go to topics</Link>
            <Link to="/" className="btn-ghost">Home</Link>
          </div>
        </div>
        <figure aria-hidden="true" className="paper-grid rounded-xl border border-ink-200 p-6 w-full max-w-sm">
          <div className="grid grid-cols-5 gap-1.5">
            {[2, 5, 8, 13, 21].map(n => (
              <span key={n} className="aspect-square grid place-items-center rounded-md border border-ink-200 bg-white font-mono text-sm text-ink-400 line-through decoration-redpen-600 decoration-2">{n}</span>
            ))}
          </div>
          <p className="mt-3 font-mono text-xs text-ink-600">
            search({pathname.length > 18 ? pathname.slice(0, 18) + "…" : pathname}) -&gt; <span className="text-redpen-700 font-semibold">-1</span>
          </p>
          <p className="mt-3 font-sans text-xs text-ink-600">Every cell checked. Index not found.</p>
        </figure>
      </main>
      <Footer />
    </div>
  );
};

export default NotFound;
