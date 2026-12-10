import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";

// Plain steps, in the order a student actually uses the site. Keep each line
// to something the product really does; no numbers that are not measured.
const STEPS = [
  {
    title: "Learn a topic",
    text: "Read a short explanation, step through a visualiser, and ask the tutor about the part you're stuck on. The tutor can explain (Teacher), push back with edge cases (Peer), or only ask you questions (Socratic).",
  },
  {
    title: "Practise with code",
    text: "Solve problems in Python, C++ or Java in the browser. Your code runs against hidden test cases, so you see whether it actually works, not just whether it compiles.",
  },
  {
    title: "Take the placement test",
    text: "A timed test with aptitude, verbal, computer-science fundamentals and coding sections, taken the way you'll take it on the day. You get one attempt, so treat the practice like the real thing.",
  },
];

const FeaturesSection = () => {
  return (
    <section className="py-20 bg-white border-t border-slate-100">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
        <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight mb-10">
          How students use it
        </h2>

        <ol className="grid gap-10 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <div className="text-sm font-bold text-blue-700 mb-2">Step {i + 1}</div>
              <h3 className="text-lg font-bold text-slate-900 mb-2">{step.title}</h3>
              <p className="text-slate-600 leading-relaxed">{step.text}</p>
            </li>
          ))}
        </ol>

        <Link
          to="/topics"
          className="mt-10 inline-flex items-center gap-2 font-semibold text-blue-700 hover:underline"
        >
          Start with a topic
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
};

export default FeaturesSection;
