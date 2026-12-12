import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { BinarySearchFigure } from "@/components/home/BinarySearchFigure";

const STEPS = [
  {
    title: "Learn a topic",
    text: "A short explanation, practice questions, and a tutor for the part you're stuck on. It can explain (Teacher), push back with edge cases (Peer), or only ask questions (Socratic).",
    to: "/topics",
    cta: "Browse topics",
  },
  {
    title: "Practise with code",
    text: "Solve problems in Python, C++, Java or JavaScript in the browser. The editor checks your code against the examples shown with each problem.",
    to: "/top-100-codes",
    cta: "Open Coding practice",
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

const STEP_ACCENTS = [
  'text-blue-700 group-hover:text-blue-800',
  'text-tick-700 group-hover:text-tick-800',
  'text-indigo-700 group-hover:text-indigo-800',
  'text-mark-700 group-hover:text-mark-800',
];

const FeaturesSection = () => {
  return (
    <>
      <section className="border-t border-blue-100 bg-gradient-to-b from-blue-50/50 to-paper-deep py-20 lg:py-24" aria-labelledby="step-through">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8 grid gap-10 lg:grid-cols-12 items-start">
          <div className="lg:col-span-4">
            <h2 id="step-through" className="font-heading text-3xl sm:text-4xl font-semibold text-ink-950 leading-[1.08]">
              Watch it work, one comparison at a time.
            </h2>
            <p className="mt-5 font-sans text-base text-ink-600 leading-relaxed max-w-sm">
              Step through binary search at your own pace. The figure highlights the line of code that runs at each step.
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
              <li key={step.title} className="group relative grid grid-cols-[3.25rem_1fr] sm:grid-cols-[5.5rem_1fr] border-b border-ink-200 last:border-b-0 hover:bg-blue-50/25 transition-colors">
                <span className={`pt-7 pr-3 sm:pr-5 text-right font-display text-3xl sm:text-5xl font-semibold transition-colors duration-150 tabular ${STEP_ACCENTS[i % STEP_ACCENTS.length]}`}>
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
