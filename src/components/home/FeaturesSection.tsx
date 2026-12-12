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
  { num: 'bg-blue-50 text-blue-700 border-blue-200 group-hover:bg-blue-700 group-hover:text-white', link: 'text-blue-700' },
  { num: 'bg-tick-50 text-tick-700 border-tick-200 group-hover:bg-tick-700 group-hover:text-white', link: 'text-tick-700' },
  { num: 'bg-indigo-50 text-indigo-700 border-indigo-200 group-hover:bg-indigo-700 group-hover:text-white', link: 'text-indigo-700' },
  { num: 'bg-mark-50 text-mark-800 border-mark-200 group-hover:bg-mark-700 group-hover:text-white', link: 'text-mark-800' },
];

const FeaturesSection = () => {
  return (
    <>
      <section className="border-t border-blue-100 bg-gradient-to-b from-blue-50/75 via-blue-50/30 to-white py-20 lg:py-24" aria-labelledby="step-through">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8 grid gap-10 lg:grid-cols-12 items-start">
          <div className="lg:col-span-4">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-blue-100/80 border border-blue-200 px-3 py-0.5 text-xs font-semibold text-blue-800 mb-3">
              Interactive walkthrough
            </p>
            <h2 id="step-through" className="font-heading text-3xl sm:text-4xl font-semibold text-ink-950 leading-[1.08]">
              Watch it work, one comparison at a time.
            </h2>
            <p className="mt-5 font-sans text-base text-ink-700 leading-relaxed max-w-sm">
              Step through binary search at your own pace. The figure highlights the line of code that runs at each step.
            </p>
          </div>
          <div className="lg:col-span-8">
            <BinarySearchFigure />
          </div>
        </div>
      </section>

      <section className="border-t border-blue-100 bg-white py-20 lg:py-24" aria-labelledby="how-it-fits">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <p className="font-mono text-xs font-semibold text-blue-700 mb-2">Learning workflow</p>
          <h2 id="how-it-fits" className="font-heading text-3xl sm:text-4xl font-semibold text-ink-950 leading-[1.08] max-w-2xl">
            Four steps, in the order you will use them.
          </h2>

          <ol className="mt-10 grid gap-4">
            {STEPS.map((step, i) => {
              const accent = STEP_ACCENTS[i % STEP_ACCENTS.length];
              return (
                <li key={step.title} className="group rounded-xl border border-ink-200 bg-paper-card/40 hover:bg-white hover:border-blue-300 hover:shadow-sm p-5 sm:p-6 transition-all">
                  <div className="grid gap-4 md:grid-cols-[4.5rem_14rem_1fr_auto] md:gap-8 md:items-center">
                    <span className={`inline-flex w-14 h-14 items-center justify-center rounded-xl border font-display text-2xl font-semibold transition-colors tabular ${accent.num}`}>
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <h3 className="font-heading text-xl font-semibold text-ink-950">{step.title}</h3>
                    <p className="font-sans text-ink-600 leading-relaxed">{step.text}</p>
                    <Link to={step.to} className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap hover:underline ${accent.link}`}>
                      <span>{step.cta}</span>
                      <ArrowRight className="w-4 h-4 transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden="true" />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </section>
    </>
  );
};

export default FeaturesSection;
