import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { BinarySearchFigure } from "@/components/home/BinarySearchFigure";

// The order a student actually uses the site. Keep each line to something the
// product really does; no numbers that are not measured.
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
      <section className="border-t border-ink-300 py-20 lg:py-28" aria-labelledby="step-through">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8 grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="label-mono">§ 02</p>
            <h2 id="step-through" className="mt-3 text-4xl sm:text-5xl font-semibold text-ink-950 leading-[1.05]">
              Watch it work, one comparison at a time.
            </h2>
            <p className="mt-5 text-ink-600 leading-relaxed max-w-sm">
              Every topic has a visualiser like this one. You control the pace, and the line of code that is
              running is marked, so the idea and the code stay together.
            </p>
          </div>
          <div className="lg:col-span-8">
            <BinarySearchFigure />
          </div>
        </div>
      </section>

      <section className="border-t border-ink-300 bg-paper-card py-20 lg:py-28" aria-labelledby="how-it-fits">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <p className="label-mono">§ 03</p>
          <h2 id="how-it-fits" className="mt-3 text-4xl sm:text-5xl font-semibold text-ink-950 leading-[1.05] max-w-2xl">
            Four steps, in the order you'll use them.
          </h2>

          {/* A notebook page: numbers sit in the margin, left of the red rule. */}
          <ol className="mt-14 relative">
            <span aria-hidden="true" className="absolute top-0 bottom-0 left-[3.25rem] sm:left-[5.5rem] w-px bg-redpen-300" />
            {STEPS.map((step, i) => (
              <li key={step.title} className="group relative grid grid-cols-[3.25rem_1fr] sm:grid-cols-[5.5rem_1fr] border-b border-pen-100 last:border-b-0">
                <span className="pt-7 pr-3 sm:pr-5 text-right font-display text-3xl sm:text-5xl font-semibold text-ink-300 transition-colors duration-200 group-hover:text-ink-900 tabular">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="py-7 pl-5 sm:pl-8 grid gap-3 md:grid-cols-[minmax(0,15rem)_1fr_auto] md:gap-10 md:items-baseline">
                  <h3 className="text-2xl font-semibold text-ink-950">{step.title}</h3>
                  <p className="text-ink-600 leading-relaxed max-w-xl">{step.text}</p>
                  <Link to={step.to} className="ink-link inline-flex items-center gap-1.5 font-semibold whitespace-nowrap">
                    {step.cta}
                    <ArrowRight className="w-4 h-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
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
