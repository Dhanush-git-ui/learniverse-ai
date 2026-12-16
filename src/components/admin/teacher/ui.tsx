/** Small building blocks shared by the teacher dashboard pages. */
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Eye, Loader2 } from 'lucide-react';
import type { RiskLevel, TopicStatus } from '@/types/teacher';

export const fmtPct = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : `${value.toFixed(digits)}%`;

export const fmtNum = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : value.toLocaleString('en-IN', { maximumFractionDigits: digits });

export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '–';
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '–';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '–'
    : date.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Colour for an accuracy or score: green when strong, amber in the middle, red when weak. */
export function scoreTone(value: number | null | undefined, good = 75, weak = 50) {
  if (value === null || value === undefined) return 'text-ink-500';
  if (value >= good) return 'text-tick-700';
  if (value < weak) return 'text-redpen-700';
  return 'text-mark-700';
}

export function Panel({ title, subtitle, action, children, className = '' }: {
  title: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-xl border border-ink-200 bg-white ${className}`} aria-label={title}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-ink-100 px-4 py-3">
        <div>
          <h2 className="font-heading text-base font-semibold tracking-[-0.01em] text-ink-950">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-ink-600">{subtitle}</p>}
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function StatTile({ label, value, detail, tone = 'text-ink-950' }: {
  label: string; value: ReactNode; detail?: ReactNode; tone?: string;
}) {
  return (
    <div className="rounded-xl border border-ink-200 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-600">{label}</p>
      <p className={`mt-1.5 font-display text-[26px] leading-none font-semibold tracking-[-0.02em] tabular ${tone}`}>{value}</p>
      {detail && <p className="mt-1.5 text-xs text-ink-600">{detail}</p>}
    </div>
  );
}

/** A horizontal meter, 0 to max. The number sits beside it in text ink, never in the bar colour. */
export function Meter({ value, max = 100, label, tone = 'bg-blue-700' }: {
  value: number | null | undefined; max?: number; label?: string; tone?: string;
}) {
  const width = value === null || value === undefined || max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="h-2 w-full rounded-full bg-ink-100" role="meter" aria-valuemin={0} aria-valuemax={max}
         aria-valuenow={value ?? 0} aria-label={label}>
      <div className={`h-2 rounded-full ${tone}`} style={{ width: `${width}%` }} />
    </div>
  );
}

const RISK = {
  high: { label: 'Needs attention', style: 'bg-redpen-50 text-redpen-800 border-redpen-200', Icon: AlertTriangle },
  watch: { label: 'Watch', style: 'bg-mark-50 text-mark-800 border-mark-200', Icon: Eye },
  ok: { label: 'On track', style: 'bg-tick-50 text-tick-800 border-tick-200', Icon: CheckCircle2 },
} as const;

export function RiskBadge({ level, reasons }: { level: RiskLevel; reasons?: string[] }) {
  const { label, style, Icon } = RISK[level];
  return (
    <span title={reasons?.join('\n') || undefined}
          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${style}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />{label}
    </span>
  );
}

const TOPIC_STATUS: Record<TopicStatus, { label: string; style: string }> = {
  strong: { label: 'Strong', style: 'bg-tick-50 text-tick-800 border-tick-200' },
  practising: { label: 'Practising', style: 'bg-blue-50 text-blue-800 border-blue-200' },
  weak: { label: 'Weak', style: 'bg-redpen-50 text-redpen-800 border-redpen-200' },
  viewed: { label: 'Read only', style: 'bg-ink-50 text-ink-700 border-ink-200' },
  not_started: { label: 'Not started', style: 'bg-white text-ink-500 border-ink-200 border-dashed' },
};

export function TopicStatusBadge({ status }: { status: TopicStatus }) {
  const { label, style } = TOPIC_STATUS[status];
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${style}`}>{label}</span>;
}

export function Loading({ label = 'Loading student data…' }: { label?: string }) {
  return (
    <p className="flex items-center gap-2 py-16 justify-center text-sm text-ink-600" role="status">
      <Loader2 className="h-4 w-4 animate-spin text-blue-700" aria-hidden="true" />{label}
    </p>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  return (
    <p role="alert" className="rounded-md border border-redpen-200 bg-redpen-50 px-4 py-2.5 text-sm text-redpen-800">
      {error instanceof Error ? error.message : 'Student analytics could not be loaded. Try again.'}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-ink-200 px-4 py-8 text-center text-sm text-ink-600">{children}</p>;
}

export const th = 'px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-[0.06em] text-ink-600';
export const td = 'px-3 py-2.5 text-sm text-ink-800';
