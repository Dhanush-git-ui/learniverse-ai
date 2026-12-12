import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { SyllabusGraph } from "@/components/home/SyllabusGraph";

const Hero = () => {
  return (
    <section className="relative pt-24 sm:pt-28 lg:pt-32 pb-16 lg:pb-24">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-12 lg:gap-10 items-center">
          <div className="lg:col-span-5 hero-copy">
            <p className="label-mono flex items-center gap-2">
              <span className="inline-block h-px w-8 bg-ink-500" aria-hidden="true" />
              HITAM · Placement preparation
            </p>

            <h1 className="mt-6 font-display font-semibold text-ink-950 text-[44px] leading-[1.02] sm:text-6xl lg:text-[68px] tracking-[-0.025em]">
              Work through the syllabus{" "}
              <span className="highlight highlight-draw">in teaching order.</span>
            </h1>

            <p className="mt-6 max-w-[34rem] text-lg leading-relaxed text-ink-600">
              Read short explanations, step through the binary-search figure below, and ask the tutor for help.
              Then practise in the browser, rehearse an interview, and sit the placement test.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-4">
              <Link to="/topics" className="btn-primary group">
                Start learning
                <ArrowRight className="w-4 h-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
              </Link>
              <Link to="/assessment" className="btn-ghost">Take the placement test</Link>
            </div>

            <dl className="mt-10 grid grid-cols-3 max-w-md border-t border-ink-300 pt-4 text-sm">
              {[
                ["Code in", "Python, C++, Java and JavaScript"],
                ["Interviews", "Voice or text"],
                ["The test", "Timed, one try"],
              ].map(([term, value]) => (
                <div key={term} className="pr-3">
                  <dt className="label-mono text-[10px]">{term}</dt>
                  <dd className="mt-1 font-medium text-ink-900 leading-snug">{value}</dd>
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
        .hero-copy > * { opacity: 0; animation: hero-rise 600ms cubic-bezier(0.23,1,0.32,1) forwards; }
        .hero-copy > *:nth-child(2) { animation-delay: 60ms; }
        .hero-copy > *:nth-child(3) { animation-delay: 140ms; }
        .hero-copy > *:nth-child(4) { animation-delay: 200ms; }
        .hero-copy > *:nth-child(5) { animation-delay: 260ms; }
        @keyframes hero-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
      `}</style>
    </section>
  );
};

export default Hero;
