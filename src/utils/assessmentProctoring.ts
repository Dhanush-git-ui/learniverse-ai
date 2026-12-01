export interface ProctorEvent {
  event_id: string;
  violation_type: string;
  details: string;
}

export function getProctorToken(key: string): string {
  const storageKey = `assessment_proctor_${key}`;
  try {
    const token = sessionStorage.getItem(storageKey) || crypto.randomUUID();
    sessionStorage.setItem(storageKey, token);
    return token;
  } catch {
    throw new Error('Allow browser session storage to start this assessment.');
  }
}

export function lockAssessmentTab(key: string): Promise<() => void> {
  if (!navigator.locks) {
    return Promise.reject(new Error('Open the assessment in a browser that supports exclusive tab locking.'));
  }
  return new Promise((resolve, reject) => {
    void navigator.locks.request(`assessment:${key}`, { ifAvailable: true }, lock => {
      if (!lock) {
        reject(new Error('This assessment is already open in another tab. Return to that tab.'));
        return;
      }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

export function hasExtendedDisplay(): boolean {
  return 'isExtended' in window.screen && window.screen.isExtended === true;
}

export function readProctorEvents(id: string): ProctorEvent[] {
  try {
    const events = JSON.parse(sessionStorage.getItem(`assessment_events_${id}`) || '[]');
    return Array.isArray(events) ? events : [];
  } catch {
    return [];
  }
}

export function storeProctorEvents(id: string, events: ProctorEvent[]) {
  try {
    if (events.length) sessionStorage.setItem(`assessment_events_${id}`, JSON.stringify(events));
    else sessionStorage.removeItem(`assessment_events_${id}`);
  } catch {
    // Keep retrying from memory if storage becomes unavailable during the exam.
  }
}
