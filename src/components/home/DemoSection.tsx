import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

// An example exchange, labelled as an example. Replace it with a real,
// lightly edited transcript from the tutor when you have one you like.
const CONVERSATION = [
  { who: "Tutor", text: "The array is sorted. If the middle element is smaller than the target, what do you know about everything to its left?" },
  { who: "You", text: "None of it can be the target, so I can ignore that half." },
  { who: "Tutor", text: "Right. So each step halves what's left. How many steps for a million elements?" },
  { who: "You", text: "About 20, since 2²⁰ is roughly a million." },
];

const DemoSection = () => {
  return (
    <section className="border-t border-ink-300 py-20 lg:py-28" aria-labelledby="tutor">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8 grid gap-12 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5">
          <p className="label-mono">§ 04</p>
          <h2 id="tutor" className="mt-3 text-4xl sm:text-5xl font-semibold text-ink-950 leading-[1.05]">
            A tutor that asks before it tells.
          </h2>
          <p className="mt-5 text-ink-600 leading-relaxed max-w-md">
            In Socratic mode the tutor answers your question with a question, so you work the idea out yourself.
            Switch to Teacher mode when you just want the explanation, or Peer mode to have your answer challenged.
          </p>
          <Link to="/topics" className="mt-7 ink-link inline-flex items-center gap-1.5 font-semibold">
            Open a topic and ask a question <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        <figure className="lg:col-span-7 relative rounded-xl border border-ink-300 bg-paper-card">
          <figcaption className="flex items-baseline justify-between border-b border-ink-200 px-5 py-3">
            <span className="label-mono">Example · Socratic mode</span>
            <span className="label-mono text-ink-500">binary search</span>
          </figcaption>
          <ol className="divide-y divide-pen-100">
            {CONVERSATION.map((line, i) => (
              <li key={i} className="grid grid-cols-[4.5rem_1fr] gap-4 px-5 py-4">
                <span className={`label-mono pt-1 ${line.who === "Tutor" ? "text-pen-700" : "text-ink-900"}`}>{line.who}</span>
                <p className={`leading-relaxed ${line.who === "Tutor" ? "text-ink-900" : "text-ink-600"}`}>{line.text}</p>
              </li>
            ))}
          </ol>
          <p aria-hidden="true" className="hidden sm:block absolute -right-3 top-[38%] rotate-[4deg] font-hand text-2xl text-redpen-600 bg-paper px-2 leading-none">
            it asks first
          </p>
        </figure>
      </div>
    </section>
  );
};

export default DemoSection;
