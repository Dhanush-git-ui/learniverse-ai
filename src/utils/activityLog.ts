/**
 * Sends activities that only the browser sees (page views, study goals) to the
 * server's activity log, so every student action is kept in the database.
 * Fire-and-forget: a failed save never interrupts the student.
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { authorizedFetch, hasAuthSession } from '@/utils/apiAuth';

export type ActivityType =
  | 'page_view'
  | 'study_goal_set'
  | 'study_goal_cleared'
  | 'study_plan_saved'
  | 'problem_opened'
  | 'mock_started';

export function logActivity(eventType: ActivityType, details: Record<string, unknown> = {}, topicSlug = ''): void {
  if (!hasAuthSession()) return;
  void authorizedFetch('/api/analytics/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_type: eventType, topic_slug: topicSlug, details }),
    keepalive: true,
  }).catch(() => undefined);
}

/** Logs a page_view each time the route changes. Render once inside the router. */
export function PageViewLogger(): null {
  const { pathname, search } = useLocation();
  useEffect(() => {
    logActivity('page_view', { path: pathname, query: search });
  }, [pathname, search]);
  return null;
}
