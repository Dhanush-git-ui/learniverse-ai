import { useEffect, useRef, useState } from 'react';

export interface ExamDeadlineSnapshot {
  deadline_at: string;
  server_time: string;
  sections?: { name: string; closes_in: number }[];
}

export interface SectionClockEntry { name: string; closesAt: number }

interface ExamTimerOptions {
  /** True while the timed test is on screen. */
  active: boolean;
  attemptId: string | null;
  /** Called once per attempt when the whole-test time reaches zero. */
  onExpire: () => void;
}

/**
 * The exam countdown. The deadline comes from the server as a duration
 * (deadline_at - server_time), so the browser clock offset does not matter.
 * Tests with timed sections expose the section that is open now.
 */
export function useExamTimer({ active, attemptId, onExpire }: ExamTimerOptions) {
  const [timeLeft, setTimeLeft] = useState(0);
  const [deadlineMs, setDeadlineMs] = useState<number | null>(null);
  const timeExpired = deadlineMs !== null && timeLeft === 0;
  // Tests with a timer on each section: only the section whose time is running can be opened.
  const [sectionClock, setSectionClock] = useState<SectionClockEntry[]>([]);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [sectionLeft, setSectionLeft] = useState(0);
  const openSection = sectionClock[sectionIndex]?.name;
  const beforeLastSection = sectionIndex < sectionClock.length - 1;
  const autoSubmitAttemptRef = useRef<string | null>(null);
  const onExpireRef = useRef(onExpire);

  function updateDeadline(snapshot: ExamDeadlineSnapshot) {
    const durationMs = Date.parse(snapshot.deadline_at) - Date.parse(snapshot.server_time);
    if (!Number.isFinite(durationMs)) throw new Error('The assessment returned an invalid deadline.');
    setDeadlineMs(performance.now() + durationMs);
    setTimeLeft(Math.max(0, Math.ceil(durationMs / 1000)));
    const clock = (snapshot.sections || []).map(item => ({ name: item.name, closesAt: performance.now() + item.closes_in * 1000 }));
    const open = clock.findIndex(item => item.closesAt > performance.now());
    setSectionClock(clock);
    setSectionIndex(open < 0 ? Math.max(0, clock.length - 1) : open);
    setSectionLeft(clock.length ? Math.max(0, Math.ceil((clock[open < 0 ? clock.length - 1 : open].closesAt - performance.now()) / 1000)) : 0);
  }

  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  useEffect(() => {
    if (!active || !attemptId || deadlineMs === null) return;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((deadlineMs - performance.now()) / 1000));
      setTimeLeft(remaining);
      if (sectionClock.length) {
        const found = sectionClock.findIndex(item => item.closesAt > performance.now());
        const index = found < 0 ? sectionClock.length - 1 : found;
        setSectionIndex(index);
        setSectionLeft(Math.min(remaining, Math.max(0, Math.ceil((sectionClock[index].closesAt - performance.now()) / 1000))));
      }
      if (remaining === 0 && autoSubmitAttemptRef.current !== attemptId) {
        autoSubmitAttemptRef.current = attemptId;
        onExpireRef.current();
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [active, attemptId, deadlineMs, sectionClock]);

  return {
    timeLeft, deadlineMs, timeExpired, sectionClock, sectionIndex, sectionLeft, openSection, beforeLastSection, updateDeadline,
  };
}
