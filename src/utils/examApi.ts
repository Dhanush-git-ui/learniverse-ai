/**
 * Exam requests go straight to the API server instead of through the website host.
 *
 * Autosaves and heartbeats are about 1,000 requests per student in a two-hour test, and the website
 * host counts every request it forwards. Sign-in stays on the website address because it uses cookies;
 * these routes need only the bearer token.
 */

/** Website address -> API server it may call directly. Any other address keeps using its own /api. */
const API_ORIGINS: Record<string, string> = {
  'https://learniverse-ai.vercel.app': 'https://learniverse-ai-zpph.onrender.com',
  'https://main.d273dni1jkyoop.amplifyapp.com': 'https://learniverse-ai-zpph.onrender.com',
};

const EXAM_ROUTES = new Set([
  'start', 'resume', 'heartbeat', 'autosave', 'log-violation', 'finish-section', 'run-code', 'grade-code', 'submit',
].map(route => `/api/assessment/${route}`));

/** After a failed first contact, use the website address this long before trying the API server again. */
const RETRY_DIRECT_AFTER_MS = 5 * 60_000;

let reached = false;
let blockedUntil = 0;

function directUrl(url: string): string | null {
  const configured = import.meta.env.DEV ? import.meta.env.VITE_EXAM_API_ORIGIN : undefined;
  const origin = configured || API_ORIGINS[window.location.origin];
  if (!origin || Date.now() < blockedUntil) return null;
  const { pathname, search } = new URL(url, window.location.href);
  return EXAM_ROUTES.has(pathname) ? `${origin}${pathname}${search}` : null;
}

/**
 * fetch() for a same-site API path, sent directly when it is an exam request.
 *
 * Some networks allow the website but not the API server. If the first direct request gets no answer,
 * it is sent again through the website. Once the API server has answered, failures are left to the
 * caller's own retries, so a request is never repeated here after it may have been processed.
 */
export async function fetchApi(url: string, init: RequestInit): Promise<Response> {
  const direct = directUrl(url);
  if (!direct) return fetch(url, init);
  try {
    const response = await fetch(direct, { ...init, credentials: 'omit' });
    reached = true;
    return response;
  } catch (error) {
    if (reached) throw error;
    if (init.signal?.aborted) {
      // No time left to resend this one; the caller's retry goes through the website.
      if (init.signal.reason?.name === 'TimeoutError') blockedUntil = Date.now() + RETRY_DIRECT_AFTER_MS;
      throw error;
    }
    const response = await fetch(url, init);
    blockedUntil = Date.now() + RETRY_DIRECT_AFTER_MS;
    return response;
  }
}

/** Tests only: forget whether the API server was reached. */
export function resetExamApiForTests(): void {
  reached = false;
  blockedUntil = 0;
}
