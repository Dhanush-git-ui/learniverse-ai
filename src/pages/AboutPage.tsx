import { Link } from 'react-router-dom';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';

const PARTS = [
  ['Topics', 'Ten DSA topics in teaching order, with explanations and practice questions. The home page has a step-through binary-search figure.', '/topics'],
  ['The tutor', 'Three modes: Teacher explains, Peer pushes back with edge cases, Socratic only asks questions. Answers are grounded in textbook passages.', '/topics'],
  ['Coding practice', 'Coding problems in Python, C++, Java or JavaScript, checked against the examples shown with each problem.', '/top-100-codes'],
  ['AI mock interview', 'Technical, HR, resume and company-style rounds, by voice or text, with a scored report.', '/interview'],
  ['Placement test', 'The timed, proctored test the placement cell schedules, with aptitude, verbal, CS and coding sections.', '/assessment'],
];

const COLOPHON = [
  ['Interface', 'React, TypeScript, Tailwind'],
  ['Server', 'FastAPI, PostgreSQL'],
  ['Code runs', 'Judge0, in a sandbox'],
  ['Tutor and interviewer', 'Gemini, with Chroma for textbook retrieval'],
  ['Type', 'IBM Plex Sans, Plex Mono, Caveat'],
];

const AboutPage = () => (
  <div className="min-h-screen bg-paper">
    <Navbar />
    <main className="mx-auto max-w-[1100px] px-5 sm:px-8 pt-28 sm:pt-32 pb-24">
      <header className="border-b-2 border-ink-900 pb-6">
        <p className="label-mono">About</p>
        <h1 className="mt-2 text-5xl sm:text-6xl font-semibold tracking-[-0.025em] text-ink-950 max-w-3xl">
          A study notebook for placement season.
        </h1>
      </header>

      <div className="mt-12 grid gap-12 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6 text-lg leading-relaxed text-ink-700 max-w-2xl">
          <p>
            Learniverse is built at HITAM for HITAM students getting ready for campus placements. It puts the
            things you need in one place, in the order you'll need them: learn a topic, practise it in code,
            rehearse the interview, then take the test.
          </p>
          <p>
            It is deliberately small. There are no streak-chasing badges or leaderboards to farm, and nothing
            here claims to guarantee you a job. It tries to make the hour you spend studying a good hour.
          </p>

          <h2 className="pt-6 text-3xl font-semibold text-ink-950">What's inside</h2>
          <dl className="divide-y divide-ink-300 border-y border-ink-300 text-base">
            {PARTS.map(([name, text, to]) => (
              <div key={name} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr]">
                <dt><Link to={to} className="ink-link font-semibold">{name}</Link></dt>
                <dd className="text-ink-600">{text}</dd>
              </div>
            ))}
          </dl>
        </div>

        <aside aria-labelledby="colophon" className="lg:pt-2">
          <h2 id="colophon" className="label-mono">Colophon</h2>
          <dl className="mt-4 space-y-4 text-sm">
            {COLOPHON.map(([k, v]) => (
              <div key={k}>
                <dt className="text-ink-500">{k}</dt>
                <dd className="font-medium text-ink-900">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-8 font-hand text-2xl leading-tight text-redpen-600 -rotate-1">questions or a bug? tell the placement cell.</p>
        </aside>
      </div>
    </main>
    <Footer />
  </div>
);

export default AboutPage;
