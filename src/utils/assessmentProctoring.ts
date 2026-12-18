export interface ProctorEvent {
  event_id: string;
  violation_type: string;
  /** Pastes only: nothing was typed since the student last left the test. */
  nothing_typed_since_leaving?: boolean;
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

/** The page viewport in device pixels, which browser zoom does not change. */
export function viewportDevicePixels(): { width: number; height: number } {
  const ratio = window.devicePixelRatio || 1;
  return { width: window.innerWidth * ratio, height: window.innerHeight * ratio };
}

// A docked side panel (Gemini in Chrome, Copilot in Edge, extensions) takes at least
// roughly 300 CSS px of width. 12% stays clear of scrollbar and rounding noise, and the
// absolute cap keeps a panel visible on ultrawide and 4K screens where it is under 12%.
export const VIEWPORT_SHRINK_RATIO = 0.88;
export const VIEWPORT_SHRINK_CSS_PX = 280;

/**
 * True when the fullscreen viewport is clearly smaller than the largest one seen during this
 * attempt. Browsers do not expose their side panels to the page; this resize is the visible trace.
 */
export function isViewportShrunk(
  baseline: { width: number; height: number } | null,
  current = viewportDevicePixels(),
): boolean {
  if (!baseline || !baseline.width || !baseline.height) return false;
  const panel = VIEWPORT_SHRINK_CSS_PX * (window.devicePixelRatio || 1);
  const shrunk = (base: number, now: number) => now < Math.max(base * VIEWPORT_SHRINK_RATIO, base - panel);
  return shrunk(baseline.width, current.width) || shrunk(baseline.height, current.height);
}
