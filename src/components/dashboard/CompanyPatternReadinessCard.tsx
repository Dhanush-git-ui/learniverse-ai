import { ArrowRight, Briefcase, ClipboardCheck, MessageSquare } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  COMPANY_PATTERN_TRACKS,
  computeCompanyTrackAlignment,
} from '@/components/dashboard/dashboardHelpers';
import type { DashboardAnalytics, Placement } from '@/types/studentDashboard';
import type { PublishedAssessment } from '@/utils/scheduledAssessment';
import { trainerTestLink } from '@/utils/trainerTestLink';

interface CompanyPatternReadinessCardProps {
  placement: Placement | null | undefined;
  analyticsData: DashboardAnalytics | null;
  publishedTests: PublishedAssessment[];
}

const badgeToneClass = {
  emerald: 'border-tick-200 bg-tick-50 text-tick-800',
  blue: 'border-blue-200 bg-blue-50 text-blue-800',
  amber: 'border-mark-200 bg-mark-50 text-mark-800',
  neutral: 'border-ink-200 bg-white text-ink-700',
};

export function CompanyPatternReadinessCard({
  placement,
  analyticsData,
  publishedTests,
}: CompanyPatternReadinessCardProps) {
  const scheduledMatchCount = COMPANY_PATTERN_TRACKS.filter(track =>
    computeCompanyTrackAlignment(track, placement, analyticsData, publishedTests).matchingTest,
  ).length;

  return (
    <section
      aria-labelledby="company-pattern-readiness-heading"
      className="rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 mt-0.5">
            <Briefcase className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2
              id="company-pattern-readiness-heading"
              className="font-heading text-base font-semibold text-ink-950 leading-snug"
            >
              Company-pattern &amp; assessment readiness
            </h2>
            <p className="text-xs text-ink-600 mt-0.5">
              Alignment across 8 placement-drive blueprints
              {scheduledMatchCount > 0 ? ` · ${scheduledMatchCount} matching published drive` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/interview?type=company"
            className="btn-ghost !min-h-[36px] !px-3 !text-xs"
          >
            <MessageSquare className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
            <span>Company mock interview</span>
          </Link>
          <Link
            to="/assessment"
            className="btn-primary !min-h-[36px] !px-3 !text-xs"
          >
            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Placement diagnostic</span>
          </Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {COMPANY_PATTERN_TRACKS.map(track => {
          const alignment = computeCompanyTrackAlignment(track, placement, analyticsData, publishedTests);
          return (
            <article
              key={track.slug}
              className="flex flex-col justify-between gap-2.5 rounded-lg border border-ink-200 bg-paper-deep p-3.5"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-heading text-sm font-semibold text-ink-950 leading-tight">
                      {track.examName}
                    </h3>
                    <p className="text-[11px] font-medium text-ink-500">{track.company}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${badgeToneClass[alignment.tone]}`}
                  >
                    {alignment.status}
                  </span>
                </div>
                <p className="text-xs text-ink-600 leading-relaxed">{track.summary}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-ink-200/80">
                <div className="flex flex-wrap gap-1">
                  {track.focusAreas.map(area => (
                    <span
                      key={area}
                      className="rounded border border-ink-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-ink-700"
                    >
                      {area}
                    </span>
                  ))}
                </div>
                {alignment.matchingTest && !alignment.matchingTest.submitted && (
                  <Link
                    to={trainerTestLink(alignment.matchingTest.test_id)}
                    className="ink-link text-[11px] font-semibold inline-flex items-center gap-0.5"
                  >
                    <span>Open</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
