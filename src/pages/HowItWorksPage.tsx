import { useState } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import {
  BookMarked,
  ChevronRight,
  Code,
  Cpu,
  Database,
  GraduationCap,
  MessageSquare,
} from 'lucide-react';

interface ConceptDemo {
  id: string;
  name: string;
  category: 'DSA';
  teacher: string;
  peer: string;
}

const conceptsData: ConceptDemo[] = [
  {
    id: 'recursion',
    name: 'Recursion',
    category: 'DSA',
    teacher:
      'Recursion is a fundamental programming technique where a function references itself to solve subproblems. A valid recursive implementation requires a base case to terminate execution and a recurrence relation that reduces the problem size. Formally, for a function f(n), recursion decomposes n until n reaches the base case, preventing stack overflow.',
    peer:
      "Think of recursion like Russian nesting dolls (Matryoshka dolls). You open the biggest doll, only to find a slightly smaller version of the same doll inside. You keep opening them (recursive calls) until you reach the absolute smallest doll (the base case) which has a tiny prize inside. Then you close them all back up one by one.",
  },
  {
    id: 'binary_search',
    name: 'Binary Search',
    category: 'DSA',
    teacher:
      'Binary search is an optimal O(log n) search algorithm applicable to sorted contiguous structures. In each step, the algorithm compares the target value against the median element. If unequal, the half containing the target is kept while the other half is discarded. This reduces search space logarithmically: T(n) = T(n/2) + O(1).',
    peer:
      "It is like looking up a word in a real physical dictionary. You do not flip page by page from the start. You open it right in the middle. If your word starts with 'P' and you opened it at 'M', you throw away the first half of the book and repeat the middle-split on the remaining pages.",
  },
];

const PIPELINE_STEPS = [
  {
    step: '01',
    title: 'Question submitted',
    summary: 'Your prompt and current topic context are validated and sent to the tutor service.',
    detail: 'POST /api/chat',
  },
  {
    step: '02',
    title: 'Textbook retrieval',
    summary: 'Embeddings query ChromaDB to fetch matching passages from vetted DSA references.',
    detail: 'Chroma vector search',
  },
  {
    step: '03',
    title: 'Mode-aware prompting',
    summary: 'Retrieved context and session history are framed for Teacher, Peer, or Socratic rules.',
    detail: 'Grounded context window',
  },
  {
    step: '04',
    title: 'Verified response',
    summary: 'The tutor answers with explanations or guiding questions tied back to cited sections.',
    detail: 'Sources & citations',
  },
];

const ARCHITECTURE = [
  {
    icon: Cpu,
    title: 'OpenRouter & Gemini models',
    text: 'Retrieves indexed textbook passages and generates structured tutor guidance and interview feedback.',
  },
  {
    icon: Database,
    title: 'Chroma Vector Index',
    text: 'Maintains persistent embeddings of curated DSA and computer science textbook material.',
  },
  {
    icon: Code,
    title: 'FastAPI & Python',
    text: 'Coordinates retrieval, session history, code sandbox execution receipts, and server-side grading.',
  },
];

const HowItWorksPage = () => {
  const [selectedConcept, setSelectedConcept] = useState<string>('recursion');
  const [activeTab, setActiveTab] = useState<'teacher' | 'peer'>('teacher');

  const currentConcept = conceptsData.find(c => c.id === selectedConcept) || conceptsData[0];

  return (
    <div className="min-h-screen bg-white text-ink-900">
      <Navbar />

      <main className="mx-auto max-w-[1140px] px-5 sm:px-8 pt-28 sm:pt-32 pb-24 space-y-20">
        <header className="border-b-2 border-blue-700 pb-6">
          <p className="font-sans text-sm font-semibold text-blue-700">How Learniverse works</p>
          <h1 className="mt-2 font-display text-4xl sm:text-6xl font-semibold tracking-[-0.025em] text-ink-950 max-w-3xl">
            The tutor reads the textbook before it answers.
          </h1>
          <p className="mt-5 max-w-2xl font-sans text-lg leading-relaxed text-ink-600">
            When you ask a question, Learniverse first finds the relevant passages in standard DSA textbooks,
            then answers from them. Compare how the two tutor voices explain the same concept below.
          </p>
          <div className="mt-8 flex flex-wrap gap-3.5">
            <Link to="/topics" className="btn-primary">Start learning</Link>
            <Link to="/" className="btn-ghost">Back to home</Link>
          </div>
        </header>

        <section aria-labelledby="dual-persona-heading" className="space-y-6">
          <div>
            <h2 id="dual-persona-heading" className="font-heading text-3xl font-semibold text-ink-950">
              Dual-persona simulator
            </h2>
            <p className="mt-2 font-sans text-ink-600 max-w-2xl">
              Choose a topic and switch between formal academic framing and intuitive analogy.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-2.5">
              <p className="font-sans text-xs font-semibold text-ink-600 px-1">Select a concept</p>
              {conceptsData.map(concept => {
                const selected = selectedConcept === concept.id;
                return (
                  <button
                    key={concept.id}
                    type="button"
                    onClick={() => setSelectedConcept(concept.id)}
                    aria-pressed={selected}
                    className={`w-full text-left p-4 rounded-xl border transition-[border-color,background-color,color] duration-150 ease-out flex items-center justify-between ${
                      selected
                        ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                        : 'border-ink-200 bg-white hover:border-blue-300 hover:bg-blue-50/40 text-ink-800'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <span className={`font-mono text-xs px-2 py-0.5 rounded font-semibold ${
                        selected ? 'bg-blue-700 text-white' : 'bg-paper-deep text-ink-600'
                      }`}>
                        {concept.category}
                      </span>
                      <span>{concept.name}</span>
                    </span>
                    <ChevronRight className={`w-4 h-4 ${selected ? 'text-blue-700' : 'text-ink-400'}`} aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-8 rounded-xl border border-ink-200 bg-white p-6 sm:p-8 space-y-6 shadow-xs">
              <div role="tablist" aria-label="Tutor persona" className="flex border-b border-ink-200 gap-2">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'teacher'}
                  onClick={() => setActiveTab('teacher')}
                  className={`flex-1 pb-3 pt-1 px-3 font-sans text-sm font-semibold border-b-2 transition-colors flex items-center justify-center gap-2 ${
                    activeTab === 'teacher'
                      ? 'border-blue-700 text-blue-800'
                      : 'border-transparent text-ink-500 hover:text-ink-900'
                  }`}
                >
                  <GraduationCap className="w-4 h-4" aria-hidden="true" />
                  <span>Teacher AI</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'peer'}
                  onClick={() => setActiveTab('peer')}
                  className={`flex-1 pb-3 pt-1 px-3 font-sans text-sm font-semibold border-b-2 transition-colors flex items-center justify-center gap-2 ${
                    activeTab === 'peer'
                      ? 'border-blue-700 text-blue-800'
                      : 'border-transparent text-ink-500 hover:text-ink-900'
                  }`}
                >
                  <MessageSquare className="w-4 h-4" aria-hidden="true" />
                  <span>Peer AI</span>
                </button>
              </div>

              <div role="tabpanel" className="min-h-[160px] flex flex-col justify-between gap-6">
                <div>
                  <h3 className="font-heading text-sm font-semibold text-blue-700 mb-2">
                    {activeTab === 'teacher' ? 'Structured academic explanation' : 'Intuitive analogy explanation'}
                  </h3>
                  <p className="font-sans text-lg text-ink-900 leading-relaxed">
                    {activeTab === 'teacher' ? currentConcept.teacher : currentConcept.peer}
                  </p>
                </div>

                <div className="p-4 rounded-lg bg-paper-deep border border-ink-200 flex items-center gap-3 text-sm text-ink-600">
                  <BookMarked className="w-5 h-5 text-blue-700 flex-shrink-0" aria-hidden="true" />
                  <span>
                    {activeTab === 'teacher'
                      ? 'Grounded response with precise definitions, formulas, and asymptotic bounds.'
                      : 'Conceptual comparison designed to build intuition before writing code or proofs.'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="pipeline-heading" className="border-t border-ink-200 pt-14 space-y-6">
          <div>
            <h2 id="pipeline-heading" className="font-heading text-3xl font-semibold text-ink-950">
              Retrieval-grounded pipeline
            </h2>
            <p className="mt-2 font-sans text-ink-600 max-w-2xl">
              How every question travels from your browser through textbook retrieval before generating an answer.
            </p>
          </div>

          <ol className="divide-y divide-ink-200 border-y border-ink-200">
            {PIPELINE_STEPS.map(item => (
              <li key={item.step} className="grid gap-3 py-5 sm:grid-cols-[4rem_14rem_1fr_auto] sm:items-baseline">
                <span className="font-display text-2xl font-semibold text-blue-700 tabular">{item.step}</span>
                <h3 className="font-heading text-lg font-semibold text-ink-950">{item.title}</h3>
                <p className="font-sans text-sm text-ink-600 leading-relaxed">{item.summary}</p>
                <span className="font-mono text-xs text-ink-600 bg-paper-deep border border-ink-200 px-2.5 py-1 rounded">
                  {item.detail}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="stack-heading" className="rounded-xl border border-ink-200 bg-paper-deep p-6 sm:p-10 space-y-8">
          <div>
            <h2 id="stack-heading" className="font-heading text-2xl sm:text-3xl font-semibold text-ink-950">
              Under the hood
            </h2>
            <p className="mt-2 font-sans text-ink-600 max-w-xl">
              Built for grounded academic responses, verifiable code grading, and low-latency delivery.
            </p>
          </div>

          <dl className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {ARCHITECTURE.map(item => (
              <div key={item.title} className="bg-white rounded-xl border border-ink-200 p-6 space-y-3">
                <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center">
                  <item.icon className="w-5 h-5 text-blue-700" aria-hidden="true" />
                </div>
                <dt className="font-heading text-lg font-semibold text-ink-950">{item.title}</dt>
                <dd className="font-sans text-sm text-ink-600 leading-relaxed">{item.text}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default HowItWorksPage;
