import { useState } from 'react';
import { Award, Check, Copy, Download, ExternalLink, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { TOTAL_DSA_TOPICS, formatTopicTitle, safeNumber } from '@/components/dashboard/dashboardHelpers';
import type { DashboardAnalytics, Placement, PortfolioSummary, Score } from '@/types/studentDashboard';
import { authorizedFetch } from '@/utils/apiAuth';

interface PortfolioBadgeDialogProps {
  profileName: string;
  studentId: string | null;
  recordKey: string;
  branch?: string;
  placement: Placement | null | undefined;
  diagnostic: Score | null | undefined;
  analyticsData: DashboardAnalytics | null;
  portfolio: PortfolioSummary | null;
}

export function PortfolioBadgeDialog({
  profileName,
  studentId,
  recordKey,
  branch,
  placement,
  diagnostic,
  analyticsData,
  portfolio,
}: PortfolioBadgeDialogProps) {
  const [copied, setCopied] = useState(false);
  const [downloadingSvg, setDownloadingSvg] = useState(false);
  const [svgNote, setSvgNote] = useState('');

  const solvedCount = safeNumber(
    portfolio?.problems_solved ?? analyticsData?.top100_summary?.solved_total ?? analyticsData?.top100_solved,
    0,
  );
  const topicsCount = safeNumber(portfolio?.topics_attempted ?? analyticsData?.topics_viewed, 0);
  const scoreText = placement
    ? `${placement.total_marks} / ${placement.max_marks} (${placement.percentage}%)`
    : diagnostic
      ? `${diagnostic.total_marks} / ${diagnostic.max_marks} (${diagnostic.percentage}%)`
      : portfolio?.percentage != null
        ? `${portfolio.assessment_score ?? 0} / ${portfolio.max_marks ?? 20} (${portfolio.percentage}%)`
        : 'Not attempted';
  const tierText = placement?.placement_tier || portfolio?.placement_tier || 'Practice Track';
  const strongest = portfolio?.strongest_topic
    ? formatTopicTitle(portfolio.strongest_topic)
    : analyticsData?.mcq_by_topic?.find(t => safeNumber(t.accuracy_pct) >= 80 && safeNumber(t.questions_attempted) >= 3)
      ? formatTopicTitle(
          analyticsData.mcq_by_topic.find(t => safeNumber(t.accuracy_pct) >= 80 && safeNumber(t.questions_attempted) >= 3)!
            .topic_slug,
        )
      : '—';

  const summaryText = [
    `${profileName}${studentId ? ` (${studentId})` : ''}`,
    branch ? `Branch: ${branch}` : null,
    `Placement Diagnostic: ${scoreText}`,
    `Readiness Tier: ${tierText}`,
    `DSA Topics Explored: ${topicsCount} / ${TOTAL_DSA_TOPICS}`,
    `Coding Practice Solved: ${solvedCount} / 175`,
  ]
    .filter(Boolean)
    .join(' | ');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadSvgBadge = async () => {
    const targetRoll = (portfolio?.roll_number || studentId || recordKey || '').trim();
    if (!targetRoll) return;
    setDownloadingSvg(true);
    setSvgNote('');
    try {
      const res = await authorizedFetch(`/badge/${encodeURIComponent(targetRoll)}.svg`);
      if (!res.ok) throw new Error('Badge unavailable');
      const svgText = await res.text();
      const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
      const link = Object.assign(document.createElement('a'), {
        href: url,
        download: `learniverse_${targetRoll}_badge.svg`,
      });
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setSvgNote('SVG badge endpoint is currently offline.');
    } finally {
      setDownloadingSvg(false);
    }
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-white px-2.5 py-1 font-semibold text-blue-800 hover:bg-blue-50 transition-colors"
        >
          <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Readiness badge</span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl text-ink-950">
            Student Readiness Badge &amp; Portfolio
          </DialogTitle>
          <DialogDescription className="text-xs text-ink-600">
            Verified Learniverse AI learning, coding, and CDC placement readiness snapshot.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-xl border border-blue-900 bg-blue-950 p-5 text-white space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-blue-200">
                Learniverse Verified Profile
              </p>
              <h3 className="font-heading text-xl font-semibold text-white mt-0.5">{profileName}</h3>
              <p className="text-xs text-blue-200 mt-0.5">
                {[studentId, branch].filter(Boolean).join(' · ') || 'HITAM Student'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-md border border-blue-700 bg-blue-900 px-2.5 py-1 text-xs font-semibold text-blue-100 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-tick-400" aria-hidden="true" />
              <span>{placement?.proctoring_clearance || 'Active'}</span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-blue-800 text-xs tabular">
            <div className="rounded-lg bg-blue-900/60 border border-blue-800 p-3">
              <div className="text-blue-200">Diagnostic score</div>
              <div className="font-heading text-base font-semibold text-white mt-0.5">{scoreText}</div>
            </div>
            <div className="rounded-lg bg-blue-900/60 border border-blue-800 p-3">
              <div className="text-blue-200">Readiness tier</div>
              <div className="font-heading text-sm font-semibold text-white mt-0.5">{tierText}</div>
            </div>
            <div className="rounded-lg bg-blue-900/60 border border-blue-800 p-3">
              <div className="text-blue-200">Coding solved</div>
              <div className="font-heading text-base font-semibold text-white mt-0.5">{solvedCount} / 175</div>
            </div>
            <div className="rounded-lg bg-blue-900/60 border border-blue-800 p-3">
              <div className="text-blue-200">Topics · Strongest</div>
              <div className="font-heading text-sm font-semibold text-white mt-0.5 truncate">
                {topicsCount} / {TOTAL_DSA_TOPICS} · {strongest}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
              {copied ? <Check className="w-3.5 h-3.5 text-tick-700" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{copied ? 'Copied summary' : 'Copy summary'}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDownloadSvgBadge}
              disabled={downloadingSvg}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{downloadingSvg ? 'Preparing SVG…' : 'Download SVG badge'}</span>
            </Button>
          </div>
          <a
            href={portfolio?.external_link || 'https://cdc-hitam.onrender.com/'}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary !min-h-[36px] !px-3 !text-xs"
          >
            <span>Open CDC Portal</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
        {svgNote && <p className="text-xs text-ink-600">{svgNote}</p>}
      </DialogContent>
    </Dialog>
  );
}
