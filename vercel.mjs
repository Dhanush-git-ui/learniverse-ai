const productionApi = 'https://learniverse-ai-zpph.onrender.com';
const productionFrontend = 'learniverse-ai.vercel.app';
const apiPath = '/api/:path*';
const frontendRewrite = {
  source: '/:path((?!api(?:/|$)).*)',
  destination: '/index.html',
};

// LV2-040. The policy is report-only until each page (exam camera models, Monaco
// editor, Google sign-in) has been checked in a browser with it enforced.
export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https:",
  'frame-src https://accounts.google.com',
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const securityHeaders = [
  {
    source: '/(.*)',
    headers: [
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy-Report-Only', value: contentSecurityPolicy },
    ],
  },
];

function stagingOrigin(env) {
  const value = env.LEARNIVERSE_STAGING_API_URL?.trim();
  if (!value) return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('LEARNIVERSE_STAGING_API_URL must be a valid HTTPS origin.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('LEARNIVERSE_STAGING_API_URL must be an HTTPS origin with no credentials, path, query, or fragment.');
  }

  const hostname = url.hostname.replace(/\.$/, '');
  const reservedHosts = [
    new URL(productionApi).hostname,
    productionFrontend,
    env.VERCEL_PROJECT_PRODUCTION_URL,
    env.VERCEL_URL,
  ];
  if (reservedHosts.some(host => host?.toLowerCase().replace(/\.$/, '') === hostname)) {
    throw new Error('LEARNIVERSE_STAGING_API_URL must point to a separate staging backend.');
  }
  return url.origin;
}

export function createVercelConfig(env) {
  const environment = env.VERCEL_TARGET_ENV || env.VERCEL_ENV;
  const rewrites = [];

  if (environment === 'production') {
    rewrites.push({ source: apiPath, destination: `${productionApi}${apiPath}` });
  } else if (!environment) {
    // With system variables disabled, keep API access only on the canonical production host.
    rewrites.push({
      source: apiPath,
      destination: `${productionApi}${apiPath}`,
      has: [{ type: 'host', value: '^learniverse-ai\\.vercel\\.app$' }],
    });
  } else if (environment !== 'development') {
    const backend = stagingOrigin(env);
    if (backend) rewrites.push({ source: apiPath, destination: `${backend}${apiPath}` });
  }

  return { rewrites: [...rewrites, frontendRewrite], headers: securityHeaders };
}

export const config = createVercelConfig(process.env);
