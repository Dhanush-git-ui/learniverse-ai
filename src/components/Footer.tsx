import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Wordmark } from "@/components/brand/Wordmark";

const COLUMNS = [
  {
    title: "Learn",
    links: [
      { label: "Topics", to: "/topics" },
      { label: "Coding practice", to: "/top-100-codes" },
      { label: "AI mock interview", to: "/interview" },
      { label: "Placement test", to: "/assessment" },
    ],
  },
  {
    title: "About",
    links: [
      { label: "How it works", to: "/how-it-works" },
      { label: "About Learniverse", to: "/about" },
      { label: "Your dashboard", to: "/dashboard" },
      { label: "Admin console", to: "/assessment?admin=true" },
    ],
  },
  {
    title: "HITAM",
    links: [
      { label: "CDC HITAM", to: "https://cdc-hitam.onrender.com/", external: true },
      { label: "Check your score", to: "https://cdc-hitam.onrender.com/dashboard", external: true },
    ],
  },
];

const Footer = () => {
  return (
    <footer className="bg-blue-950 text-ink-200 border-t border-blue-900">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 pt-16 pb-12">
        <div className="grid gap-10 md:grid-cols-[1.5fr_repeat(3,1fr)]">
          <div>
            <Wordmark inverted />
            <p className="mt-4 text-sm leading-relaxed max-w-xs text-ink-300">
              DSA lessons, practice, mock interviews and the placement test, built at HITAM for HITAM students.
            </p>
          </div>
          {COLUMNS.map(col => (
            <nav key={col.title} aria-label={col.title}>
              <p className="font-heading text-sm font-semibold text-blue-200">{col.title}</p>
              <ul className="mt-4 space-y-2.5">
                {col.links.map(l => (
                  <li key={l.label}>
                    {"external" in l && l.external ? (
                      <a
                        href={l.to}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group inline-flex items-center gap-1 text-sm text-ink-200 hover:text-white transition-colors"
                      >
                        <span>{l.label}</span>
                        <ArrowUpRight
                          className="w-3.5 h-3.5 opacity-75 transition-transform duration-150 ease-out group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </a>
                    ) : (
                      <Link to={l.to} className="text-sm text-ink-200 hover:text-white transition-colors">
                        {l.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-blue-900 pt-6 text-xs text-ink-300">
          <span>© {new Date().getFullYear()} Learniverse · HITAM Hyderabad</span>
          <span className="font-mono text-blue-200">O(log n) beats O(n). Usually.</span>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
