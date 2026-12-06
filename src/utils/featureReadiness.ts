export interface FeatureAvailabilityEntry {
  status: string;
  available: boolean;
  message: string;
}

export interface FeatureReadinessPayload {
  status: string;
  critical_ready: boolean;
  features: {
    process?: FeatureAvailabilityEntry;
    database?: FeatureAvailabilityEntry;
    assessments?: FeatureAvailabilityEntry;
    code_execution?: FeatureAvailabilityEntry;
    ai_tutor?: FeatureAvailabilityEntry;
    rag?: FeatureAvailabilityEntry;
    background_workers?: FeatureAvailabilityEntry;
  };
}

export async function fetchFeatureReadiness(timeoutMs = 2500): Promise<FeatureReadinessPayload | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/readiness/features', {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as FeatureReadinessPayload;
    return data && data.features ? data : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
