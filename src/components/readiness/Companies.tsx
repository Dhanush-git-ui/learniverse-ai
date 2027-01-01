/** The list of companies with the student's readiness for each, and one company in detail. */
import { ArrowLeft, ArrowRight, ExternalLink, Search, Target } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CompanyReadiness, ReadinessView } from '@/types/readiness';
import { SkillRadar } from './charts';
import { BenchmarkNote, GapList, ScoreBar, ScoreRing, StatusBadge, StepList, card, field, points } from './parts';

interface Props { view: ReadinessView; onTarget: (slug: string | null) => void; saving: boolean }

const TYPES = { service: 'Service-based', product: 'Product-based' } as const;
const metCount = (c: CompanyReadiness) => c.criteria.filter(x => x.level === 'above').length;

function TargetButton({ company, target, onTarget, saving }: Omit<Props, 'view'> & { company: CompanyReadiness; target: string | null }) {
  const chosen = target === company.slug;
  return (
    <button type="button" aria-pressed={chosen} disabled={saving} onClick={() => onTarget(chosen ? null : company.slug)}
            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-semibold transition-colors disabled:opacity-60 ${
              chosen ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800' : 'border-ink-300 bg-white text-ink-800 hover:border-blue-600 hover:text-blue-800'}`}>
      <Target className="h-4 w-4" aria-hidden="true" />{chosen ? 'Your target' : 'Set as target'}<span className="sr-only">: {company.name}</span>
    </button>
  );
}

function CompanyCard({ company, ...rest }: Omit<Props, 'view'> & { company: CompanyReadiness; target: string | null }) {
  const worst = company.criteria.filter(c => c.gap !== null && c.gap < 0).sort((a, b) => a.gap! - b.gap!)[0];
  return (
    <li className={`flex flex-col ${card}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-lg font-semibold text-ink-950">{company.name}</h3>
          <p className="text-xs text-ink-600">{TYPES[company.type]}</p>
        </div>
        <StatusBadge status={company.status} />
      </div>
      <div className="mt-4 flex items-baseline gap-2">
        <span className="font-display text-3xl font-semibold leading-none text-ink-950 tabular">{company.score ?? '–'}</span>
        <span className="text-sm text-ink-600">{company.score === null ? 'no score yet' : company.complete ? '/ 100' : '/ 100 on the skills evaluated so far'}</span>
      </div>
      <div className="mt-3"><ScoreBar score={company.score} label={`${company.name} readiness`} /></div>
      <ul className="mt-3 flex-1 space-y-1 text-sm text-ink-700">
        <li>{metCount(company)} of {company.criteria.length} benchmarks met</li>
        {worst && <li>Biggest gap: {worst.label}, {points(-worst.gap!)} below</li>}
        {company.missing.length > 0 && <li>{company.missing.length} {company.missing.length === 1 ? 'skill' : 'skills'} not evaluated</li>}
        {company.change !== null && company.change !== 0 && <li>{company.change > 0 ? 'Up' : 'Down'} {points(Math.abs(company.change))} since the last comparison</li>}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <TargetButton company={company} {...rest} />
        <Link to={`/readiness/companies/${company.slug}`} className="inline-flex min-h-[44px] items-center gap-1 px-1 text-sm font-semibold text-blue-700 hover:text-blue-800 hover:underline">
          See gaps <span className="sr-only">for {company.name}</span><ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
}

export function CompanyList({ view, onTarget, saving }: Props) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'' | 'service' | 'product'>('');
  const shown = view.companies
    .filter(c => (!type || c.type === type) && c.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(b.slug === view.target) - Number(a.slug === view.target) || (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name));
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative block sm:w-72">
          <span className="sr-only">Search companies</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search companies" className={`${field} pl-9`} />
        </label>
        <div role="group" aria-label="Company type" className="flex gap-1 rounded-md border border-ink-200 bg-paper-deep p-1">
          {([['', 'All'], ['service', 'Service'], ['product', 'Product']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={type === value} onClick={() => setType(value)}
                    className={`min-h-[36px] flex-1 rounded px-4 text-sm font-medium transition-colors ${type === value ? 'bg-white text-blue-800 shadow-2xs' : 'text-ink-700 hover:text-blue-800'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="max-w-3xl text-sm text-ink-600">
        100 means every benchmark is met. A skill earns less the further it is below its benchmark, and nothing at half of it. Good and Strong need every skill to be met or within 10 points. Unless a company is marked as checked by staff, its benchmarks are estimates and not official cutoffs.
      </p>
      {shown.length
        ? <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{shown.map(c => <CompanyCard key={c.slug} company={c} target={view.target} onTarget={onTarget} saving={saving} />)}</ul>
        : <p className="rounded-lg border border-dashed border-ink-200 px-4 py-10 text-center text-sm text-ink-600">No company matches. Clear the search or pick All.</p>}
    </div>
  );
}

const host = (link: string) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return link; } };

export function CompanyFacts({ company }: { company: CompanyReadiness }) {
  const { min_cgpa, max_backlogs, branches, notes } = company.eligibility;
  const rows = [
    ['Minimum CGPA', min_cgpa === null ? 'Not stated' : String(min_cgpa)],
    ['Active backlogs', max_backlogs === null ? 'Not stated' : max_backlogs === 0 ? 'None allowed' : `Up to ${max_backlogs}`],
    ...(branches.length ? [['Branches', branches.join(', ')]] : []),
  ];
  return (
    <>
      {company.process && <p className="mt-2 text-sm leading-relaxed text-ink-700">{company.process}</p>}
      <h3 className="mt-5 text-sm font-semibold text-ink-950">Who can apply</h3>
      <dl className="mt-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 border-b border-ink-100 py-2"><dt className="text-ink-600">{label}</dt><dd className="text-right font-medium text-ink-950">{value}</dd></div>
        ))}
      </dl>
      {notes && <p className="mt-2 text-sm text-ink-700">{notes}</p>}
      {company.links.length > 0 && (
        <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-600">
          Read from:
          {company.links.map(link => (
            <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[28px] items-center gap-1 font-medium text-blue-700 hover:underline">
              {host(link)}<ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ))}
        </p>
      )}
      <p className="mt-2 text-xs text-ink-600">Rules change with every drive. Check the notice for yours.</p>
    </>
  );
}

export function CompanyDetail({ view, onTarget, saving }: Props) {
  const { slug } = useParams();
  const company = view.companies.find(c => c.slug === slug);
  const back = (
    <Link to="/readiness/companies" className="inline-flex min-h-[36px] items-center gap-1 text-sm font-semibold text-blue-700 hover:text-blue-800">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />All companies
    </Link>
  );
  if (!company) return <div className="space-y-3">{back}<p className="text-sm text-ink-700">This company is not on the list any more.</p></div>;
  return (
    <div className="space-y-5">
      {back}
      <section aria-labelledby="company-name" className={`${card} flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-7`}>
        <ScoreRing score={company.score} size={112} label={`${company.name} readiness`} />
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="company-name" className="font-display text-3xl font-semibold tracking-[-0.02em] text-ink-950">{company.name}</h2>
            <StatusBadge status={company.status} />
          </div>
          <p className="mt-1.5 text-sm text-ink-700">
            {TYPES[company.type]}. {company.meets_all ? 'You meet every benchmark.' : `${metCount(company)} of ${company.criteria.length} benchmarks met.`}
            {company.missing.length > 0 && ` Not evaluated yet: ${company.missing.join(', ')}.`}
          </p>
          <div className="mt-2"><BenchmarkNote company={company} /></div>
        </div>
        <TargetButton company={company} target={view.target} onTarget={onTarget} saving={saving} />
      </section>
      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <section aria-labelledby="company-gaps" className={card}>
          <h2 id="company-gaps" className="font-heading text-lg font-semibold text-ink-950">Your scores and the benchmarks</h2>
          <p className="mt-1 text-sm text-ink-600">The dark line on each bar is the benchmark.</p>
          <div className="mt-2"><GapList criteria={company.criteria} /></div>
        </section>
        <div className="space-y-5">
          <section aria-labelledby="company-radar" className={card}>
            <h2 id="company-radar" className="mb-2 font-heading text-lg font-semibold text-ink-950">Skill shape</h2>
            <SkillRadar items={company.criteria} company={company.name} />
          </section>
          <section aria-labelledby="company-process" className={card}>
            <h2 id="company-process" className="font-heading text-lg font-semibold text-ink-950">How {company.name} hires</h2>
            <CompanyFacts company={company} />
          </section>
        </div>
      </div>
      {company.steps.length > 0 && (
        <section aria-labelledby="company-steps" className={card}>
          <h2 id="company-steps" className="font-heading text-lg font-semibold text-ink-950">What to improve for {company.name}</h2>
          <p className="mt-1 text-sm text-ink-600">In order of what it costs you most.</p>
          <StepList steps={company.steps} />
        </section>
      )}
    </div>
  );
}
