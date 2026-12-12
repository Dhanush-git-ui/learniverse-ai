import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Search, X } from 'lucide-react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { getDSATopics } from '@/services/TopicService';
import { BUILDS_ON, SYLLABUS_ORDER } from '@/data/syllabus';
import type { Topic } from '@/models/Topic';

const rank = (slug: string) => {
  const i = SYLLABUS_ORDER.indexOf(slug);
  return i === -1 ? SYLLABUS_ORDER.length : i;
};

function Difficulty({ topic }: { topic: Topic }) {
  const count = (level: string) => topic.questions.filter(q => q.difficulty === level).length;
  const levels = [
    { label: 'easy', n: count('easy'), className: 'bg-tick-600' },
    { label: 'medium', n: count('medium'), className: 'bg-blue-600' },
    { label: 'hard', n: count('hard'), className: 'bg-redpen-600' },
  ].filter(l => l.n > 0);
  return (
    <span className="inline-flex items-center gap-1" aria-label={levels.map(l => `${l.n} ${l.label}`).join(', ')}>
      {levels.flatMap(l => Array.from({ length: l.n }, (_, i) => (
        <span key={`${l.label}-${i}`} className={`h-2.5 w-1.5 rounded-[1px] ${l.className}`} title={l.label} />
      )))}
    </span>
  );
}

const TopicsPage = () => {
  const [query, setQuery] = useState('');
  const topics = useMemo(() => [...getDSATopics()].sort((a, b) => rank(a.slug) - rank(b.slug)), []);
  const titleOf = useMemo(() => Object.fromEntries(topics.map(t => [t.slug, t.title])), [topics]);

  const q = query.trim().toLowerCase();
  const shown = q ? topics.filter(t => `${t.title} ${t.description}`.toLowerCase().includes(q)) : topics;

  return (
    <div className="min-h-screen bg-white text-ink-950">
      <Navbar />
      <main className="mx-auto max-w-[1100px] px-5 sm:px-8 pt-28 sm:pt-32 pb-24">
        <header className="grid gap-8 md:grid-cols-[1fr_auto] md:items-end border-b-2 border-blue-700 pb-6">
          <div>
            <p className="font-mono text-xs font-medium text-blue-700">Curriculum sequence</p>
            <h1 className="mt-2 font-display text-5xl sm:text-6xl font-semibold text-ink-950 tracking-[-0.025em]">Topics</h1>
            <p className="mt-4 max-w-xl text-ink-600 leading-relaxed">
              Read them in this order if you're starting out. Each one has an explanation, a visualiser and a
              tutor, and lists the topics it builds on.
            </p>
          </div>
          <label className="relative block w-full md:w-80">
            <span className="sr-only">Search topics</span>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search topics"
              className="w-full min-h-[44px] rounded-md border border-ink-300 bg-white pl-10 pr-10 py-2.5 text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20 transition-colors [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="press absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-500 hover:bg-paper-tint hover:text-ink-950"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </label>
        </header>

        {shown.length === 0 ? (
          <div className="my-12 rounded-md border border-ink-200 bg-paper-card px-6 py-16 text-center">
            <p className="font-heading text-2xl font-semibold text-ink-900">Nothing matches "{query}"</p>
            <p className="mt-2 text-sm text-ink-600">Try a broader keyword or reset to see the full curriculum sequence.</p>
            <button type="button" onClick={() => setQuery('')} className="btn-primary mt-6">Show all topics</button>
          </div>
        ) : (
          <ol className="divide-y divide-ink-200">
            {shown.map(topic => {
              const builds = (BUILDS_ON[topic.slug] || []).map(s => titleOf[s]).filter(Boolean);
              return (
                <li key={topic.slug}>
                  <Link
                    to={`/topics/${topic.slug}`}
                    className="group relative grid grid-cols-[2.75rem_1fr] sm:grid-cols-[4.5rem_1fr_auto] gap-x-4 gap-y-2 py-7 sm:py-8 pr-2 transition-colors duration-200 hover:bg-paper-card focus-visible:outline-none focus-visible:bg-paper-card"
                  >
                    <span aria-hidden="true" className="absolute left-0 top-0 bottom-0 w-1 bg-blue-700 origin-top scale-y-0 transition-transform duration-300 ease-out group-hover:scale-y-100 group-focus-visible:scale-y-100" />
                    <span className="pl-3 sm:pl-5 font-mono text-sm text-ink-500 pt-2 tabular">{String(rank(topic.slug) + 1).padStart(2, '0')}</span>
                    <div className="min-w-0">
                      <h2 className="font-heading text-2xl sm:text-3xl font-semibold text-ink-950 leading-tight group-hover:text-blue-700 transition-colors">{topic.title}</h2>
                      <p className="mt-2 max-w-2xl text-ink-600 leading-relaxed">{topic.description}</p>
                      <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink-600">
                        <span className="inline-flex items-center gap-2">
                          <Difficulty topic={topic} />
                          {topic.questions.length} questions
                        </span>
                        <span>{builds.length ? <>Builds on <span className="font-medium text-ink-900">{builds.join(', ')}</span></> : <span className="text-tick-700 font-medium">Start here</span>}</span>
                      </p>
                    </div>
                    <span className="col-start-2 sm:col-start-auto self-center inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 sm:pr-4">
                      Open
                      <ArrowRight className="w-4 h-4 transition-transform duration-200 ease-out group-hover:translate-x-1" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default TopicsPage;
