import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { BinarySearchFigure } from "@/components/home/BinarySearchFigure";

const STEPS = [
  {
    title: "Learn a topic",
    text: "A short explanation, a visualiser you step through yourself, and a tutor for the part you're stuck on. It can explain (Teacher), push back with edge cases (Peer), or only ask questions (Socratic).",
    to: "/topics",
    cta: "Browse topics",
  },
  {
    title: "Practise with code",
    text: "Solve problems in Python, C++ or Java in the browser. Your code runs against hidden test cases, so you find out whether it works, not just whether it compiles.",
    to: "/top-100-codes",
    cta: "Open the Top 100",
  },
  {
    title: "Rehearse the interview",
    text: "An AI interviewer asks technical, HR, resume or company-style questions, follows up on what you actually said, and gives you a scored report with model answers.",
    to: "/interview",
    cta: "Start a mock interview",
  },
  {
    title: "Take the placement test",
    text: "Aptitude, verbal, CS fundamentals and coding, timed, taken the way you'll take it on the day. You get one attempt, so treat the practice like the real thing.",
    to: "/assessment",
    cta: "Go to the test",
  },
];

const FeaturesSection = () => {
  return (
    <>
      <section className="border-t border-ink-200 bg-paper-deep py-20 lg:py-24" aria-labelledby="step-through">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8 grid gap-10 lg:grid-cols-12 items-start">
          <div className="lg:col-span-4">
            <h2 id="step-through" className="font-heading text-3xl sm:text-4xl font-semibold text-ink-950 leading-[1.08]">
              Watch it work, one comparison at a time.
            </h2>
            <p className="mt-5 font-sans text-base text-ink-600 leading-relaxed max-w-sm">
              Every topic has a visualiser like this one. You control the pace, and the line of code that is
              running is highlighted, so the idea and the implementation stay linked.
            </p>
          </div>
          <div className="lg:col-span-8">
            <BinarySearchFigure />
          </div>
        </div>
      </section>

      <section className="border-t border-ink-200 bg-white py-20 lg:py-24" aria-labelledby="how-it-fits">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <h2 id="how-it-fits" className="font-heading text-3xl sm:text-4xl font-semibold text-ink-950 leading-[1.08] max-w-2xl">
            Four steps, in the order you will use them.
          </h2>

          <ol className="mt-12 relative">
            <span aria-hidden="true" className="absolute top-0 bottom-0 left-[3.25rem] sm:left-[5.5rem] w-px bg-blue-200" />
            {STEPS.map((step, i) => (
              <li key={step.title} className="group relative grid grid-cols-[3.25rem_1fr] sm:grid-cols-[5.5rem_1fr] border-b border-ink-200 last:border-b-0">
                <span className="pt-7 pr-3 sm:pr-5 text-right font-display text-3xl sm:text-5xl font-semibold text-blue-200 transition-colors duration-150 group-hover:text-blue-700 tabular">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="py-7 pl-5 sm:pl-8 grid gap-3 md:grid-cols-[minmax(0,15rem)_1fr_auto] md:gap-10 md:items-baseline">
                  <h3 className="font-heading text-2xl font-semibold text-ink-950">{step.title}</h3>
                  <p className="font-sans text-ink-600 leading-relaxed max-w-xl">{step.text}</p>
                  <Link to={step.to} className="ink-link inline-flex items-center gap-1.5 font-semibold whitespace-nowrap">
                    <span>{step.cta}</span>
                    <ArrowRight className="w-4 h-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden="true" />
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
};

export default FeaturesSection;
