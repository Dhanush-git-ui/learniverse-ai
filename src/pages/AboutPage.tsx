import { Link } from "react-router-dom";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";

const PARTS = [
  ['Topics', 'Ten DSA topics in teaching order, with explanations and practice questions. The home page has a step-through binary-search figure.', '/topics'],
  ['The tutor', 'Three modes: Teacher explains, Peer pushes back with edge cases, Socratic only asks questions. Answers are grounded in textbook passages.', '/topics'],
  ['Coding practice', 'Coding problems in Python, C++, Java or JavaScript, checked against the examples shown with each problem.', '/top-100-codes'],
  ['AI mock interview', 'Technical, HR, resume and company-style rounds, by voice or text, with a scored report.', '/interview'],
  ['Placement test', 'The timed, proctored test the placement cell schedules, with aptitude, verbal, CS and coding sections.', '/assessment'],
];

const COLOPHON = [
  ["Interface", "React, TypeScript, Tailwind"],
  ["Server", "FastAPI, PostgreSQL"],
  ["Code runs", "Judge0, in a sandbox"],
  ["Tutor and interviewer", "Gemini and OpenRouter, with Chroma for textbook retrieval"],
  ["Type", "Fraunces, Bricolage Grotesque, Figtree"],
];

const AboutPage = () => (
  <div className="min-h-screen bg-white text-ink-900">
    <Navbar />
    <main className="mx-auto max-w-[1100px] px-5 sm:px-8 pt-28 sm:pt-32 pb-24">
      <header className="border-b-2 border-blue-700 pb-6">
        <p className="font-sans text-sm font-semibold text-blue-700">About Learniverse</p>
        <h1 className="mt-2 font-display text-4xl sm:text-6xl font-semibold tracking-[-0.025em] text-ink-950 max-w-3xl">
          An academic workbench for placement season.
        </h1>
      </header>

      <div className="mt-12 grid gap-12 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6 font-sans text-lg leading-relaxed text-ink-700 max-w-2xl">
          <p>
            Learniverse is built at HITAM for HITAM students getting ready for campus placements. It puts the
            things you need in one place, in the order you will need them: learn a topic, practise it in code,
            rehearse the interview, then take the test.
          </p>
          <p>
            It is deliberately focused. There are no streak-chasing badges or leaderboards to farm, and nothing
            here claims to guarantee you a job. It tries to make the hour you spend studying a productive hour.
          </p>

          <h2 className="pt-6 font-heading text-3xl font-semibold text-ink-950">What is inside</h2>
          <dl className="divide-y divide-ink-200 border-y border-ink-200 text-base">
            {PARTS.map(([name, text, to]) => (
              <div key={name} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr]">
                <dt><Link to={to} className="ink-link font-semibold">{name}</Link></dt>
                <dd className="text-ink-600">{text}</dd>
              </div>
            ))}
          </dl>
        </div>

        <aside aria-labelledby="colophon" className="lg:pt-2 rounded-xl border border-ink-200 bg-paper-deep p-6 h-fit">
          <h2 id="colophon" className="font-heading text-base font-semibold text-ink-950">Colophon</h2>
          <dl className="mt-4 space-y-4 font-sans text-sm">
            {COLOPHON.map(([k, v]) => (
              <div key={k}>
                <dt className="text-ink-500">{k}</dt>
                <dd className="font-medium text-ink-950 mt-0.5">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 border-t border-ink-200 pt-4 font-sans text-xs text-ink-600">
            Questions or bug reports can be shared directly with the HITAM placement cell.
          </p>
        </aside>
      </div>
    </main>
    <Footer />
  </div>
);

export default AboutPage;
