import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { TodayPlan } from '@/components/plan/TodayPlan';
import { COMPANY_PATTERN_TRACKS } from '@/components/dashboard/dashboardHelpers';
import { QUICK_CHECK, STUDY_AREAS, scoreQuickCheck, type StudyArea } from '@/data/quickCheck';
import { loadStudy, localDateKey, rankAreas, saveGoal, type StudyGoal } from '@/utils/studyPlan';

type Step = 'company' | 'date' | 'check' | 'done';
const STEPS: { id: Step; label: string }[] = [
  { id: 'company', label: 'Target' },
  { id: 'date', label: 'Test date' },
  { id: 'check', label: 'Quick check' },
  { id: 'done', label: 'Your plan' },
];

function StepIndicator({ step }: { step: Step }) {
  const current = STEPS.findIndex(s => s.id === step);
  return (
    <ol className="flex flex-wrap items-center gap-2 font-sans text-sm" aria-label="Setup progress">
      {STEPS.map((s, i) => (
        <li key={s.id} className="flex items-center gap-2" aria-current={i === current ? 'step' : undefined}>
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
              i < current ? 'bg-tick-600 text-white' : i === current ? 'bg-blue-700 text-white' : 'bg-ink-100 text-ink-500'
            }`}
          >
            {i < current ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
          </span>
          <span className={i === current ? 'font-semibold text-ink-950' : 'text-ink-500'}>{s.label}</span>
          {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-ink-200" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

export default function StartPage() {
  const navigate = useNavigate();
  const existing = useMemo(() => loadStudy().goal, []);
  const [step, setStep] = useState<Step>('company');
  const [company, setCompany] = useState(existing?.company ?? '');
  const [testDate, setTestDate] = useState(existing?.testDate ?? '');
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [index, setIndex] = useState(0);
  const [saved, setSaved] = useState<StudyGoal | null>(null);
  const today = localDateKey(new Date());

  const question = QUICK_CHECK[index];
  const chosen = question ? answers[question.id] : undefined;
  const answered = chosen !== undefined;

  const finish = (scores: Record<StudyArea, number> | null) => {
    setSaved(saveGoal({ company: company || 'general', testDate: testDate || null, scores }));
    setStep('done');
    window.scrollTo?.({ top: 0 });
  };

  const next = () => {
    if (index < QUICK_CHECK.length - 1) setIndex(index + 1);
    else finish(scoreQuickCheck(answers));
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50/70 via-white to-white text-ink-900">
      <Navbar />
      <main className="mx-auto w-full max-w-3xl px-5 pb-24 pt-28 sm:px-8 sm:pt-32">
        <StepIndicator step={step} />

        {step === 'company' && (
          <section className="mt-8" aria-labelledby="start-company">
            <h1 id="start-company" className="font-display text-3xl sm:text-4xl font-semibold text-ink-950">
              Which test are you preparing for?
            </h1>
            <p className="mt-2 font-sans text-ink-700">Your plan puts more weight on the sections this company tests.</p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Target company">
              {[...COMPANY_PATTERN_TRACKS, { slug: 'general', company: 'Not sure yet', examName: 'General', summary: 'A balanced plan across aptitude, CS and coding.' }].map(track => {
                const selected = company === track.slug;
                return (
                  <button
                    key={track.slug}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setCompany(track.slug)}
                    className={`rounded-lg border p-4 text-left transition-colors ${
                      selected ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600' : 'border-ink-200 bg-white hover:border-blue-300'
                    }`}
                  >
                    <span className="block font-sans font-semibold text-ink-950">{track.company}</span>
                    <span className="mt-1 block font-sans text-sm text-ink-600">{track.summary}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-8 flex justify-end">
              <button type="button" className="btn-primary" disabled={!company} onClick={() => setStep('date')}>
                Next <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </section>
        )}

        {step === 'date' && (
          <section className="mt-8" aria-labelledby="start-date">
            <h1 id="start-date" className="font-display text-3xl sm:text-4xl font-semibold text-ink-950">When is your test?</h1>
            <p className="mt-2 font-sans text-ink-700">We count down to it, and add timed mock tests in the final week.</p>
            <label className="mt-6 block max-w-xs font-sans text-sm font-semibold text-ink-800">
              Test date
              <input
                type="date"
                min={today}
                value={testDate}
                onChange={e => setTestDate(e.target.value)}
                className="mt-2 block w-full rounded-md border border-ink-300 bg-white px-3 py-2.5 font-sans text-base text-ink-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </label>
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <button type="button" className="btn-ghost" onClick={() => setStep('company')}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
              </button>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-ghost" onClick={() => { setTestDate(''); setStep('check'); }}>
                  I don&rsquo;t know yet
                </button>
                <button type="button" className="btn-primary" disabled={!testDate || testDate < today} onClick={() => setStep('check')}>
                  Next <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        )}

        {step === 'check' && question && (
          <section className="mt-8" aria-labelledby="start-check">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-mono text-xs uppercase tracking-wide text-ink-500">
                Question {index + 1} of {QUICK_CHECK.length} · {STUDY_AREAS.find(a => a.id === question.area)?.label}
              </p>
              <button type="button" className="font-sans text-sm font-semibold text-blue-700 hover:underline" onClick={() => finish(null)}>
                Skip the check
              </button>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ink-100" aria-hidden="true">
              <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${(index / QUICK_CHECK.length) * 100}%` }} />
            </div>
            <h1 id="start-check" className="mt-6 font-display text-2xl sm:text-3xl font-semibold text-ink-950">{question.prompt}</h1>
            {question.code && (
              <pre className="mt-4 overflow-x-auto rounded-lg bg-ink-950 p-4 font-mono text-sm text-ink-50">{question.code}</pre>
            )}
            <div className="mt-6 grid gap-3" role="radiogroup" aria-label="Answer options">
              {question.options.map((option, i) => {
                const isChosen = chosen === i;
                const isRight = i === question.answer;
                const tone = !answered
                  ? 'border-ink-200 bg-white hover:border-blue-400'
                  : isRight
                    ? 'border-tick-500 bg-tick-50'
                    : isChosen
                      ? 'border-redpen-400 bg-redpen-50'
                      : 'border-ink-200 bg-white opacity-60';
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={isChosen}
                    disabled={answered}
                    onClick={() => setAnswers(prev => ({ ...prev, [question.id]: i }))}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3.5 text-left font-sans text-ink-950 transition-colors ${tone}`}
                  >
                    <span>
                      <span className="mr-3 font-mono text-sm text-ink-500">{'ABCD'[i]}</span>
                      {option}
                    </span>
                    {answered && isRight && <Check className="h-5 w-5 shrink-0 text-tick-600" aria-label="Correct answer" />}
                    {answered && isChosen && !isRight && <X className="h-5 w-5 shrink-0 text-redpen-600" aria-label="Your answer" />}
                  </button>
                );
              })}
            </div>
            {answered && (
              <div className="mt-5 rounded-lg border border-ink-200 bg-paper-deep p-4" aria-live="polite">
                <p className="font-sans font-semibold text-ink-950">{chosen === question.answer ? 'Correct.' : 'Not quite.'}</p>
                <p className="mt-1 font-sans text-sm leading-relaxed text-ink-700">{question.explanation}</p>
              </div>
            )}
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => (index === 0 ? setStep('date') : setIndex(index - 1))}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
              </button>
              <button type="button" className="btn-primary" disabled={!answered} onClick={next}>
                {index < QUICK_CHECK.length - 1 ? 'Next question' : 'See my plan'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </section>
        )}

        {step === 'done' && saved && (
          <section className="mt-8 space-y-8" aria-labelledby="start-done">
            <div>
              <h1 id="start-done" className="font-display text-3xl sm:text-4xl font-semibold text-ink-950">Your plan is ready.</h1>
              <p className="mt-2 font-sans text-ink-700">
                {saved.scores
                  ? `You got ${Object.values(saved.scores).reduce((a, b) => a + b, 0)} of ${QUICK_CHECK.length}. Today starts with the area where you can gain the most.`
                  : 'You skipped the check, so the plan follows your target company. Retake it any time from Change goal.'}
              </p>
            </div>
            {saved.scores && (
              <ul className="grid gap-2 sm:grid-cols-5" aria-label="Quick check results by area">
                {rankAreas(saved).map((area, i) => {
                  const score = saved.scores![area];
                  return (
                    <li key={area} className={`rounded-lg border p-3 ${i === 0 ? 'border-mark-300 bg-mark-50' : 'border-ink-200 bg-white'}`}>
                      <span className="block font-sans text-xs text-ink-600">{STUDY_AREAS.find(a => a.id === area)?.label}</span>
                      <span className="mt-1 block font-display text-xl font-semibold text-ink-950">{score} / 2</span>
                      {i === 0 && <span className="font-sans text-xs font-semibold text-mark-800">Focus first</span>}
                    </li>
                  );
                })}
              </ul>
            )}
            <TodayPlan compact />
            <div className="flex flex-wrap gap-3">
              <button type="button" className="btn-primary" onClick={() => navigate('/dashboard')}>
                Go to my dashboard <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <Link to="/topics" className="btn-ghost">Browse all topics</Link>
            </div>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
