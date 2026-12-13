import { useCallback, useEffect, useState } from 'react';
import { Building2, Clock, Layers, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  assembleCompanyPattern,
  listCompanyPatterns,
  type CompanyPatternAssembly,
  type CompanyPatternSummary,
} from '@/services/adminQuestionBankService';

interface CompanyBasedSectionProps {
  onPatternAssembled: (assembly: CompanyPatternAssembly) => void;
  onBrowseQuestionBank: (filter?: { company?: string }) => void;
}

const TYPE_STYLE: Record<string, string> = {
  MCQ: 'border-blue-200 bg-blue-50 text-blue-800',
  Coding: 'border-ink-300 bg-paper-card text-ink-900',
  SQL: 'border-tick-200 bg-tick-50 text-tick-800',
  Written: 'border-mark-300 bg-mark-50 text-ink-900',
};

export function CompanyBasedSection({
  onPatternAssembled,
  onBrowseQuestionBank,
}: CompanyBasedSectionProps) {
  const [patterns, setPatterns] = useState<CompanyPatternSummary[]>([]);
  const [poolTotals, setPoolTotals] = useState<{
    total_questions: number;
    approved_questions: number;
    pending_review_questions: number;
  } | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string>('tcs');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [assembling, setAssembling] = useState(false);
  const [assembleError, setAssembleError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await listCompanyPatterns();
      setPatterns(data.patterns);
      setPoolTotals(data.combined_pool);
      setSelectedSlug(current =>
        data.patterns.some(item => item.slug === current)
          ? current
          : (data.patterns[0]?.slug ?? 'tcs'),
      );
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : 'Could not load company patterns and question pool counts.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = patterns.find(item => item.slug === selectedSlug) ?? patterns[0] ?? null;

  const handleAssemble = async () => {
    if (!selected || assembling) return;
    setAssembling(true);
    setAssembleError('');
    try {
      const assembly = await assembleCompanyPattern(selected.slug);
      onPatternAssembled(assembly);
    } catch (error) {
      setAssembleError(
        error instanceof Error
          ? error.message
          : 'Could not assemble a draft from the combined question bank.',
      );
    } finally {
      setAssembling(false);
    }
  };

  return (
    <section
      aria-labelledby="company-based-heading"
      className="mx-auto max-w-7xl space-y-6 px-5 py-7 sm:px-8"
    >
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-ink-200 pb-5">
        <div className="max-w-3xl space-y-1.5">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-blue-700">
            Company-Based Assessments
          </p>
          <h1
            id="company-based-heading"
            className="font-display text-3xl font-semibold tracking-tight text-ink-950"
          >
            Company-Based Patterns
          </h1>
          <p className="text-sm text-ink-600 leading-relaxed">
            Assemble placement tests structured to each company&apos;s section counts and timing,
            drawing from the combined Learniverse and company-paper question pool.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {poolTotals && (
            <div className="rounded-lg border border-ink-200 bg-paper-card px-3.5 py-2 text-xs text-ink-700 tabular-nums">
              Combined pool:{' '}
              <strong className="font-semibold text-ink-950">
                {poolTotals.total_questions.toLocaleString()}
              </strong>{' '}
              questions (
              <span className="font-semibold text-tick-800">
                {poolTotals.approved_questions.toLocaleString()} approved
              </span>
              , {poolTotals.pending_review_questions.toLocaleString()} pending)
            </div>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void load()}
            className="gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh pool
          </Button>
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <span>{loadError}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      {loading && patterns.length === 0 ? (
        <div role="status" className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <div
                key={index}
                className="h-16 animate-pulse rounded-lg border border-ink-200 bg-paper-card"
              />
            ))}
          </div>
          <div className="h-80 animate-pulse rounded-xl border border-ink-200 bg-paper-card lg:col-span-8" />
        </div>
      ) : patterns.length === 0 && !loadError ? (
        <div className="rounded-xl border border-dashed border-ink-300 bg-paper-card p-10 text-center text-sm text-ink-600">
          No company patterns are configured yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Rail: Company Pattern Directory */}
          <div
            role="region"
            aria-label="Company patterns list"
            className="space-y-2 lg:col-span-4"
          >
            {patterns.map(pattern => {
              const isSelected = selected?.slug === pattern.slug;
              return (
                <button
                  key={pattern.slug}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedSlug(pattern.slug);
                    setAssembleError('');
                  }}
                  className={`w-full rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    isSelected
                      ? 'border-blue-700 bg-blue-50/75 ring-1 ring-blue-700'
                      : 'border-ink-200 bg-white hover:border-blue-300 hover:bg-paper-card'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-heading text-base font-semibold text-ink-950 block">
                        {pattern.company}
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-600">
                        {pattern.duration_summary}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded border px-2 py-0.5 text-xs font-semibold tabular-nums ${
                        isSelected
                          ? 'border-blue-300 bg-white text-blue-800'
                          : 'border-ink-200 bg-paper-card text-ink-700'
                      }`}
                    >
                      {pattern.sections.length} sections
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Workspace: Selected Pattern Blueprint & Combined Pool Coverage */}
          {selected && (
            <div className="space-y-5 rounded-xl border border-ink-200 bg-white p-6 lg:col-span-8">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-200 pb-5">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Building2 className="h-4 w-4 text-blue-700" aria-hidden="true" />
                    <span className="font-mono text-xs font-semibold text-blue-700">
                      {selected.exam_name}
                    </span>
                    {selected.section_timed && (
                      <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">
                        Per-section timer enabled
                      </span>
                    )}
                  </div>
                  <h2 className="font-display text-2xl font-semibold text-ink-950">
                    {selected.title}
                  </h2>
                  <p className="text-sm text-ink-600">{selected.notes}</p>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-ink-700 tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="h-4 w-4 text-blue-700" aria-hidden="true" />
                    Target:{' '}
                    <strong className="font-semibold text-ink-950">
                      {selected.total_target_questions} Qs
                    </strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-blue-700" aria-hidden="true" />
                    Est. duration:{' '}
                    <strong className="font-semibold text-ink-950">
                      {selected.total_duration_minutes} min
                    </strong>
                  </span>
                </div>
              </div>

              {selected.advisory_stages.length > 0 && (
                <div className="rounded-lg border border-mark-300 bg-mark-50 p-4 text-xs text-ink-900 space-y-1.5">
                  <p className="font-semibold">Additional stages in the official {selected.company} drive</p>
                  {selected.advisory_stages.map(item => (
                    <p key={item.stage} className="leading-relaxed">
                      <strong className="font-semibold">{item.stage}:</strong> {item.detail}
                    </p>
                  ))}
                </div>
              )}

              {/* Section Pattern Table */}
              <div className="overflow-x-auto rounded-lg border border-ink-200">
                <table className="w-full min-w-[600px] text-left text-sm">
                  <thead className="border-b border-ink-200 bg-paper-card text-xs font-semibold text-ink-700">
                    <tr>
                      <th scope="col" className="px-4 py-3">Section</th>
                      <th scope="col" className="px-3 py-3">Type</th>
                      <th scope="col" className="px-3 py-3">Pattern Qs</th>
                      <th scope="col" className="px-3 py-3">Timing</th>
                      <th scope="col" className="px-4 py-3 text-right">Combined Pool</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-200">
                    {selected.sections.map(sec => (
                      <tr key={sec.key} className="align-top">
                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-ink-950">{sec.name}</p>
                          <p className="mt-0.5 text-xs text-ink-600 leading-relaxed">
                            {sec.rule_summary}
                          </p>
                        </td>
                        <td className="px-3 py-3.5">
                          <span
                            className={`inline-block whitespace-nowrap rounded border px-2 py-0.5 text-xs font-semibold ${
                              TYPE_STYLE[sec.type] ?? 'border-ink-200 bg-paper-card text-ink-800'
                            }`}
                          >
                            {sec.type}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 text-xs font-semibold text-ink-900 tabular-nums whitespace-nowrap">
                          {sec.count_label}
                        </td>
                        <td className="px-3 py-3.5 text-xs text-ink-700 whitespace-nowrap tabular-nums">
                          {sec.time_label}
                        </td>
                        <td className="px-4 py-3.5 text-right text-xs tabular-nums">
                          <div className="font-semibold text-ink-950">
                            <span
                              className={
                                sec.approved_available >= sec.target_count
                                  ? 'text-tick-800'
                                  : sec.approved_available > 0
                                  ? 'text-blue-800'
                                  : 'text-ink-600'
                              }
                            >
                              {sec.approved_available} approved
                            </span>
                          </div>
                          <div className="mt-0.5 text-ink-600">
                            {sec.pending_available} pending
                            {sec.company_tagged_total > 0
                              ? ` · ${sec.company_tagged_total} ${selected.company}-tagged`
                              : ''}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {selected.estimated_approved_coverage < selected.total_target_questions && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs text-ink-900 leading-relaxed">
                  Currently{' '}
                  <strong className="font-semibold">
                    {selected.estimated_approved_coverage} of {selected.total_target_questions}
                  </strong>{' '}
                  pattern slots can be filled immediately with approved questions from the combined
                  bank. You can still assemble the structured pattern draft now, then review and
                  approve additional pending questions from{' '}
                  <button
                    type="button"
                    onClick={() => onBrowseQuestionBank()}
                    className="font-semibold text-blue-800 underline underline-offset-2 hover:text-blue-900"
                  >
                    Question Bank
                  </button>{' '}
                  to top up any remaining slots.
                </div>
              )}

              {assembleError && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                >
                  {assembleError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-200 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onBrowseQuestionBank({ company: selected.slug })}
                >
                  Browse Combined Question Bank
                </Button>
                <Button
                  type="button"
                  disabled={assembling || loading}
                  onClick={() => void handleAssemble()}
                  className="bg-blue-700 hover:bg-blue-800 text-white"
                >
                  {assembling ? 'Assembling Pattern Draft…' : `Use ${selected.company} Pattern`}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
