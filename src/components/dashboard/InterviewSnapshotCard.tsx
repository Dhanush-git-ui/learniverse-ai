import { ArrowRight, CheckCircle2, Clock, MessageSquare, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { formatIstDateTime, safeNumber } from '@/components/dashboard/dashboardHelpers';
import { INTERVIEW_TYPES, TYPE_LABEL, type SessionSummary } from '@/types/interview';

interface InterviewSnapshotCardProps {
  sessions: SessionSummary[];
  dailyLimit: number;
  loading?: boolean;
}

const MODE_SHORT_LABEL: Record<string, string> = {
  technical: 'Technical',
  hr: 'HR / STAR',
  resume: 'Resume',
  company: 'Company',
};

export function InterviewSnapshotCard({ sessions, dailyLimit, loading = false }: InterviewSnapshotCardProps) {
  const safeSessions = Array.isArray(sessions) ? sessions : [];
  const reported = safeSessions.filter(s => s.status === 'reported');
  const latest = safeSessions[0] ?? null;

  const latestWithScore = reported.find(s => typeof s.overall_score === 'number') ?? null;
  const avgScore = reported.length > 0
    ? Math.round(
        reported.reduce((sum, s) => sum + safeNumber(s.overall_score, 0), 0)
          / Math.max(1, reported.filter(s => typeof s.overall_score === 'number').length),
      )
    : null;

  const todayCutoff = Date.now() - 24 * 3600 * 1000;
  const usedToday = safeSessions.filter(s => {
    if (s.round_title) return false;
    const ts = Date.parse(s.started_at);
    return Number.isFinite(ts) && ts > todayCutoff;
  }).length;

  const modeCounts = safeSessions.reduce<Record<string, number>>((acc, s) => {
    acc[s.type] = (acc[s.type] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <section
      aria-labelledby="mock-interviews-heading"
      className="flex flex-col justify-between rounded-xl border border-ink-200 bg-white p-5 sm:p-6 shadow-2xs"
    >
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="mock-interviews-heading" className="font-heading text-base font-semibold text-ink-950 leading-snug">
                AI Mock Interviews
              </h2>
              <p className="text-xs text-ink-600 mt-0.5 tabular">
                {loading
                  ? 'Loading interview history…'
                  : `${safeSessions.length} total ${safeSessions.length === 1 ? 'session' : 'sessions'} · ${reported.length} evaluated`}
              </p>
            </div>
          </div>

          <Button asChild size="sm" className="shrink-0">
            <Link to="/interview">
              <span>Start mock interview</span>
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {INTERVIEW_TYPES.map(mode => {
            const count = modeCounts[mode.id] ?? 0;
            return (
              <Link
                key={mode.id}
                to={`/interview?type=${mode.id}`}
                className="group rounded-lg border border-ink-200 bg-paper-deep px-3 py-2.5 hover:border-blue-400 hover:bg-blue-50/60 transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-ink-900 group-hover:text-blue-800">
                    {MODE_SHORT_LABEL[mode.id] ?? mode.title}
                  </span>
                  <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular ${
                    count > 0
                      ? 'bg-tick-50 text-tick-800 border border-tick-200'
                      : 'bg-white text-ink-500 border border-ink-200'
                  }`}>
                    {count > 0 ? `${count}x` : 'Ready'}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>

        {latest ? (
          <div className="mt-4 rounded-lg border border-ink-200 bg-paper-deep p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-semibold text-blue-800">
                  {TYPE_LABEL[latest.type] ?? latest.type}
                </span>
                <span className="font-semibold text-ink-950">
                  {latest.round_title || latest.role || 'Mock interview'}
                  {latest.company ? ` · ${latest.company}` : ''}
                </span>
              </div>
              {typeof latest.overall_score === 'number' ? (
                <span className="inline-flex items-center gap-1 rounded border border-tick-200 bg-tick-50 px-2 py-0.5 text-xs font-semibold text-tick-800 tabular">
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  <span>{latest.overall_score}/100</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded border border-ink-200 bg-white px-2 py-0.5 text-xs font-medium text-ink-700 capitalize">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>{latest.status === 'active' ? 'In progress' : latest.status}</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-600 tabular">
              <span>
                {formatIstDateTime(latest.started_at) || 'Recent session'}
                {avgScore !== null && latestWithScore ? ` · Avg score ${avgScore}/100` : ''}
              </span>
              <Link
                to={`/interview?session=${encodeURIComponent(latest.session_id)}`}
                className="ink-link font-semibold inline-flex items-center gap-1"
              >
                <span>{latest.status === 'reported' ? 'View report' : 'Resume session'}</span>
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-4 rounded-lg border border-dashed border-ink-300 bg-paper-deep px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" aria-hidden="true" />
              <p className="text-xs text-ink-700 leading-relaxed">
                Practice voice/text interviews across DSA, HR STAR, your resume, or company rounds with AI scoring.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-ink-100 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-600 tabular">
        <span>Daily practice quota: <strong className="text-ink-900">{usedToday} / {dailyLimit}</strong> used today</span>
        {safeSessions.length > 0 && (
          <Link to="/interview#past" className="ink-link font-semibold">
            All reports ({safeSessions.length})
          </Link>
        )}
      </div>
    </section>
  );
}
