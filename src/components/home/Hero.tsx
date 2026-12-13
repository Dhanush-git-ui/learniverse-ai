import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { SyllabusGraph } from "@/components/home/SyllabusGraph";

const Hero = () => {
  return (
    <section className="relative bg-gradient-to-b from-blue-100/75 via-indigo-50/30 to-white pt-24 sm:pt-28 lg:pt-32 pb-16 lg:pb-24">
      <div className="mx-auto max-w-[1360px] px-5 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.42fr)] lg:gap-10 items-center">
          <div className="hero-copy">
            <p className="inline-flex items-center gap-2 rounded-full border border-blue-300 bg-blue-50 px-3.5 py-1 font-sans text-xs font-semibold text-blue-800 shadow-2xs">
              <span className="inline-block h-2 w-2 rounded-full bg-blue-600" aria-hidden="true" />
              HITAM placement preparation
            </p>

            <h1 className="mt-5 font-display font-semibold text-ink-950 text-[40px] leading-[1.04] sm:text-[52px] lg:text-[58px] tracking-[-0.025em]">
              Work through the syllabus{" "}
              <span className="highlight highlight-draw text-blue-700">in teaching order.</span>
            </h1>

            <p className="mt-6 max-w-[34rem] font-sans text-lg leading-relaxed text-ink-700">
              Read short explanations, step through the binary-search figure below, and ask the tutor for help.
              Then practise in the browser, rehearse an interview, and sit the placement test.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link to="/topics" className="btn-primary group">
                <span>Start learning</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
              <Link to="/assessment" className="btn-ghost border-blue-200 text-blue-800 hover:bg-blue-50">
                Take the placement test
              </Link>
            </div>

            <dl className="mt-10 grid grid-cols-3 gap-3 max-w-lg pt-2 text-sm">
              {[
                { term: "Code in", value: "Python, C++, Java and JavaScript", card: "bg-blue-50/80 border-blue-200 text-blue-800" },
                { term: "Interviews", value: "Voice or text", card: "bg-tick-50/80 border-tick-200 text-tick-800" },
                { term: "The test", value: "Timed, one try", card: "bg-mark-50/80 border-mark-200 text-mark-800" },
              ].map(({ term, value, card }) => (
                <div key={term} className={`rounded-lg border p-3 ${card}`}>
                  <dt className="font-sans text-xs font-semibold opacity-85">{term}</dt>
                  <dd className="mt-1 font-sans font-semibold text-ink-950 leading-snug">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div>
            <SyllabusGraph />
          </div>
        </div>
      </div>
      <style>{`
        .hero-copy > * { opacity: 0; animation: hero-rise 520ms cubic-bezier(0.23,1,0.32,1) forwards; }
        .hero-copy > *:nth-child(2) { animation-delay: 50ms; }
        .hero-copy > *:nth-child(3) { animation-delay: 110ms; }
        .hero-copy > *:nth-child(4) { animation-delay: 160ms; }
        .hero-copy > *:nth-child(5) { animation-delay: 210ms; }
        @keyframes hero-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
      `}</style>
    </section>
  );
};

export default Hero;
