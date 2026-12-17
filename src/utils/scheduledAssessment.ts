import { useEffect, useState } from 'react';

import type { ExamRules } from './examRules';
import type { WeeklyInfo } from './weeklyTests';

export type PublishedAssessment = ExamRules & {
  test_id: string;
  title: string;
  role_name: string;
  total_time: number;
  question_count: number;
  total_score: number;
  starts_at?: string | null;
  ends_at?: string | null;
  description?: string | null;
  submitted?: boolean;
  /** Set on weekly cumulative tests: the weeks and topics covered. */
  weekly?: WeeklyInfo;
  /** The student's marks, once the placement team publishes the results. */
  result?: { total: number | null; max_marks: number | null; percentage: number | null; weak_topics: string[] } | null;
};

export function useAssessmentClock(enabled: boolean, offset: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled, offset]);
  return now + offset;
}

export function assessmentClockOffset(serverTime?: string) {
  const parsed = Date.parse(serverTime ?? '');
  return Number.isFinite(parsed) ? parsed - Date.now() : 0;
}

export function publishedStatus(test: PublishedAssessment, now: number): 'Ready' | 'Upcoming' | 'Live' | 'Completed' {
  if (!test.starts_at || !test.ends_at) return 'Ready';
  if (test.submitted || now >= Date.parse(test.ends_at)) return 'Completed';
  return now < Date.parse(test.starts_at) ? 'Upcoming' : 'Live';
}

export function assessmentCountdown(date: string, now: number) {
  const seconds = Math.max(0, Math.ceil((Date.parse(date) - now) / 1000));
  const values = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return values.map(value => String(value).padStart(2, '0')).join(':');
}

const IST = 'Asia/Kolkata';
const formatters = new Map<string, { dateTime: Intl.DateTimeFormat; time: Intl.DateTimeFormat; label: string }>();

function formattersFor(timeZone: string) {
  let found = formatters.get(timeZone);
  if (!found) {
    const zone = (() => {
      try {
        new Intl.DateTimeFormat('en-IN', { timeZone });
        return timeZone;
      } catch {
        return IST;
      }
    })();
    const label = zone === IST
      ? 'IST'
      : new Intl.DateTimeFormat('en-IN', { timeZone: zone, timeZoneName: 'short' })
          .formatToParts(new Date())
          .find(part => part.type === 'timeZoneName')?.value ?? zone;
    found = {
      dateTime: new Intl.DateTimeFormat('en-IN', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }),
      time: new Intl.DateTimeFormat('en-IN', { timeZone: zone, timeStyle: 'short' }),
      label,
    };
    formatters.set(timeZone, found);
  }
  return found;
}

/** The window in the institution's timezone (IST unless the test says otherwise). */
export function formatAssessmentSchedule(start: string, end: string, timeZone: string = IST) {
  const { dateTime, time, label } = formattersFor(timeZone);
  const startDate = Date.parse(start);
  const endDate = Date.parse(end);
  const sameDay = dateTime.format(startDate).split(',')[0] === dateTime.format(endDate).split(',')[0];
  return `${dateTime.format(startDate)} – ${sameDay ? time.format(endDate) : dateTime.format(endDate)} ${label}`;
}
