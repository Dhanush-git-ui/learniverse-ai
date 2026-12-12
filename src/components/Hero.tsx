import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { SyllabusGraph } from "@/components/home/SyllabusGraph";

const Hero = () => {
  return (
    <section className="relative bg-white pt-24 sm:pt-28 lg:pt-32 pb-16 lg:pb-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-12 lg:gap-10 items-center">
          <div className="lg:col-span-5 hero-copy">
            <p className="inline-flex items-center gap-2 font-sans text-sm font-semibold text-blue-700">
              <span className="inline-block h-0.5 w-6 rounded-full bg-blue-700" aria-hidden="true" />
              HITAM placement preparation
            </p>

            <h1 className="mt-5 font-display font-semibold text-ink-950 text-[42px] leading-[1.04] sm:text-[54px] lg:text-[62px] tracking-[-0.025em]">
              Work through the syllabus{" "}
              <span className="highlight highlight-draw text-blue-800">in teaching order.</span>
            </h1>

            <p className="mt-6 max-w-[34rem] font-sans text-lg leading-relaxed text-ink-600">
              Read short explanations, step through the binary-search figure below, and ask the tutor for help.
              Then practise in the browser, rehearse an interview, and sit the placement test.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-3.5">
              <Link to="/topics" className="btn-primary group">
                <span>Start learning</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
              <Link to="/assessment" className="btn-ghost">
                Take the placement test
              </Link>
            </div>

            <dl className="mt-10 grid grid-cols-3 max-w-md border-t border-ink-200 pt-5 text-sm">
              {[
                ["Code in", "Python, C++, Java and JavaScript"],
                ["Interviews", "Voice or text"],
                ["The test", "Timed, one try"],
              ].map(([term, value]) => (
                <div key={term} className="pr-3">
                  <dt className="font-sans text-xs font-medium text-ink-500">{term}</dt>
                  <dd className="mt-1 font-sans font-semibold text-ink-950 leading-snug">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="lg:col-span-7">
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
