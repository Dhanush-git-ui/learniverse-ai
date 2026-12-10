import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

// An example exchange, labelled as an example. Replace it with a real,
// lightly edited transcript from the tutor when you have one you like.
const CONVERSATION = [
  {
    who: "Tutor",
    text: "The array is sorted. If you look at the middle element and it's smaller than the target, what do you know about everything to its left?",
  },
  {
    who: "Student",
    text: "None of it can be the target, so I can ignore that half.",
  },
  {
    who: "Tutor",
    text: "Right. So each step halves what's left. How many steps for a million elements?",
  },
  {
    who: "Student",
    text: "About 20, since 2²⁰ is roughly a million.",
  },
];

const DemoSection = () => {
  return (
    <section className="py-20 bg-slate-50 border-t border-slate-100">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
        <div className="grid gap-12 lg:grid-cols-2 items-start">
          <div className="space-y-5">
            <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">
              A tutor that asks before it tells
            </h2>
            <p className="text-slate-600 leading-relaxed">
              In Socratic mode the tutor answers your question with a question, so you work the idea
              out yourself. Switch to Teacher mode when you just want the explanation, or Peer mode to
              have your answer challenged.
            </p>
            <Link
              to="/topics"
              className="inline-flex items-center gap-2 font-semibold text-blue-700 hover:underline"
            >
              Open a topic and ask a question
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <figure className="rounded-xl border border-slate-200 bg-white p-5">
            <figcaption className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-4">
              Example: Socratic mode on binary search
            </figcaption>
            <dl className="space-y-4">
              {CONVERSATION.map((line, i) => (
                <div key={i}>
                  <dt className={`text-xs font-bold mb-1 ${line.who === "Tutor" ? "text-blue-700" : "text-slate-700"}`}>
                    {line.who}
                  </dt>
                  <dd className="text-sm leading-relaxed text-slate-700">{line.text}</dd>
                </div>
              ))}
            </dl>
          </figure>
        </div>
      </div>
    </section>
  );
};

export default DemoSection;
