import { useCallback, useEffect, useState } from 'react';
import type { ReadinessIndex } from '@/types/studentDashboard';
import { authorizedFetch } from '@/utils/apiAuth';

/** The signed-in student's placement readiness index. */
export function useReadinessIndex(rollNumber: string) {
  const [data, setData] = useState<ReadinessIndex | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    void (async () => {
      try {
        const response = await authorizedFetch('/api/analytics/readiness', { signal: controller.signal });
        const body = response.ok ? await response.json() : null;
        if (controller.signal.aborted) return;
        if (!Array.isArray(body?.data?.components)) throw new Error('Could not load the readiness index.');
        setData(body.data);
        setState('ready');
      } catch {
        if (controller.signal.aborted) return;
        setData(null);
        setState('error');
      }
    })();
    return () => controller.abort();
  }, [rollNumber, attempt]);

  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return { data, state, retry };
}
