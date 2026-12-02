const productionApi = 'https://learniverse-ai-zpph.onrender.com';
const productionFrontend = 'learniverse-ai.vercel.app';
const apiPath = '/api/:path*';
const frontendRewrite = {
  source: '/:path((?!api(?:/|$)).*)',
  destination: '/index.html',
};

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

  return { rewrites: [...rewrites, frontendRewrite] };
}

export const config = createVercelConfig(process.env);
