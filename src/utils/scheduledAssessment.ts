import { useEffect, useState } from 'react';

import type { ExamRules } from './examRules';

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

const istDateTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
});
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', timeStyle: 'short' });

export function formatAssessmentSchedule(start: string, end: string) {
  return `${istDateTime.format(Date.parse(start))} – ${istTime.format(Date.parse(end))} IST`;
}
