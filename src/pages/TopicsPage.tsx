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

function chapterAccent(index: number) {
  if (index < 3) {
    return {
      bar: 'border-t-tick-600',
      badge: 'bg-tick-50 text-tick-800 border-tick-200',
      hoverBorder: 'hover:border-tick-500',
    };
  }
  if (index < 6) {
    return {
      bar: 'border-t-blue-600',
      badge: 'bg-blue-50 text-blue-800 border-blue-200',
      hoverBorder: 'hover:border-blue-500',
    };
  }
  if (index < 8) {
    return {
      bar: 'border-t-indigo-600',
      badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
      hoverBorder: 'hover:border-indigo-500',
    };
  }
  return {
    bar: 'border-t-mark-600',
    badge: 'bg-mark-50 text-mark-800 border-mark-200',
    hoverBorder: 'hover:border-mark-500',
  };
}

const TopicsPage = () => {
  const [query, setQuery] = useState('');
  const topics = useMemo(() => [...getDSATopics()].sort((a, b) => rank(a.slug) - rank(b.slug)), []);
  const titleOf = useMemo(() => Object.fromEntries(topics.map(t => [t.slug, t.title])), [topics]);

  const q = query.trim().toLowerCase();
  const shown = q ? topics.filter(t => `${t.title} ${t.description}`.toLowerCase().includes(q)) : topics;

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50/45 via-white to-white text-ink-950">
      <Navbar />
      <main className="mx-auto max-w-[1340px] px-5 sm:px-8 pt-28 sm:pt-32 pb-24">
        <header className="grid gap-8 md:grid-cols-[1fr_auto] md:items-end border-b-2 border-blue-700 pb-6">
          <div>
            <p className="font-mono text-xs font-semibold text-blue-700">Curriculum sequence · {topics.length} chapters</p>
            <h1 className="mt-2 font-display text-5xl sm:text-6xl font-semibold text-ink-950 tracking-[-0.025em]">Topics</h1>
            <p className="mt-4 max-w-2xl text-ink-600 leading-relaxed">
              Read them in this order if you're starting out. Each chapter includes an explanation, practice questions, and an AI tutor, and lists the chapters it builds on.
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
          <div className="my-12 rounded-xl border border-ink-200 bg-paper-card px-6 py-16 text-center">
            <p className="font-heading text-2xl font-semibold text-ink-900">Nothing matches "{query}"</p>
            <p className="mt-2 text-sm text-ink-600">Try a broader keyword or reset to see the full curriculum sequence.</p>
            <button type="button" onClick={() => setQuery('')} className="btn-primary mt-6">Show all topics</button>
          </div>
        ) : (
          <ol className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {shown.map(topic => {
              const idx = rank(topic.slug);
              const accent = chapterAccent(idx);
              const builds = (BUILDS_ON[topic.slug] || []).map(s => titleOf[s]).filter(Boolean);
              return (
                <li key={topic.slug} className="h-full">
                  <Link
                    to={`/topics/${topic.slug}`}
                    className={`group flex flex-col justify-between h-full rounded-xl border border-ink-200 border-t-4 ${accent.bar} ${accent.hoverBorder} bg-white p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md border font-mono text-xs font-semibold tabular ${accent.badge}`}>
                          Chapter {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-600 tabular">
                          <Difficulty topic={topic} />
                          <span>{topic.questions.length} Qs</span>
                        </span>
                      </div>

                      <h2 className="font-heading text-xl font-semibold text-ink-950 leading-snug group-hover:text-blue-700 transition-colors">
                        {topic.title}
                      </h2>
                      <p className="mt-2.5 text-sm text-ink-600 leading-relaxed line-clamp-3">
                        {topic.description}
                      </p>
                    </div>

                    <div className="mt-5 pt-3.5 border-t border-ink-100 flex items-end justify-between gap-2">
                      <span className="text-xs text-ink-600 leading-snug">
                        {builds.length ? (
                          <>
                            <span className="block text-[11px] font-medium text-ink-500">Builds on</span>
                            <span className="font-medium text-ink-900">{builds.join(', ')}</span>
                          </>
                        ) : (
                          <span className="inline-flex items-center rounded bg-tick-50 border border-tick-200 px-2 py-0.5 text-tick-800 font-semibold">
                            Start here
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 shrink-0">
                        Open
                        <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
                      </span>
                    </div>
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
