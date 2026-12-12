import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

const CONVERSATION = [
  { who: "Tutor", text: "The array is sorted. If the middle element is smaller than the target, what do you know about everything to its left?" },
  { who: "You", text: "None of it can be the target, so I can ignore that half." },
  { who: "Tutor", text: "Right. So each step halves what's left. How many steps for a million elements?" },
  { who: "You", text: "About 20, since 2²⁰ is roughly a million." },
];

const DemoSection = () => {
  return (
    <section className="border-t border-ink-200 bg-paper-deep py-20 lg:py-24" aria-labelledby="tutor">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 grid gap-12 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5">
          <h2 id="tutor" className="font-heading text-3xl sm:text-4xl font-semibold text-ink-950 leading-[1.08]">
            A tutor that asks before it tells.
          </h2>
          <p className="mt-5 font-sans text-ink-600 leading-relaxed max-w-md">
            In Socratic mode the tutor answers your question with a question, so you work the idea out yourself.
            Switch to Teacher mode when you just want the explanation, or Peer mode to have your answer challenged.
          </p>
          <Link to="/topics" className="mt-7 ink-link inline-flex items-center gap-1.5 font-semibold">
            <span>Open a topic and ask a question</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        <figure className="lg:col-span-7 relative rounded-xl border border-blue-200 bg-white overflow-hidden shadow-sm">
          <figcaption className="flex items-baseline justify-between border-b border-blue-200 bg-blue-50/80 px-5 py-3">
            <span className="inline-flex items-center gap-2 font-heading text-sm font-semibold text-blue-800">
              <span className="h-2 w-2 rounded-full bg-blue-700" aria-hidden="true" />
              Example: Socratic mode
            </span>
            <span className="font-mono text-xs font-medium text-blue-700 bg-white border border-blue-200 px-2 py-0.5 rounded">binary search</span>
          </figcaption>
          <ol className="divide-y divide-ink-200">
            {CONVERSATION.map((line, i) => (
              <li key={i} className={`grid grid-cols-[4.5rem_1fr] gap-4 px-5 py-4 ${line.who === "Tutor" ? "bg-blue-50/25" : "bg-white"}`}>
                <span className={`font-sans text-xs font-semibold pt-1 ${line.who === "Tutor" ? "text-blue-700" : "text-tick-700"}`}>
                  {line.who}
                </span>
                <p className={`font-sans leading-relaxed ${line.who === "Tutor" ? "text-ink-950" : "text-ink-800"}`}>
                  {line.text}
                </p>
              </li>
            ))}
          </ol>
        </figure>
      </div>
    </section>
  );
};

export default DemoSection;
