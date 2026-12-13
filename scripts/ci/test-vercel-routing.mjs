import assert from 'node:assert/strict';
import test from 'node:test';
import { createVercelConfig } from '../../vercel.mjs';

const production = 'https://learniverse-ai-zpph.onrender.com';
const staging = 'https://staging-api.example.invalid';
const api = '/api/:path*';

function apiRule(env) {
  return createVercelConfig(env).rewrites.find(route => route.source === api);
}

test('production keeps its API origin even if a staging origin is set', () => {
  const rule = apiRule({ VERCEL_ENV: 'production', LEARNIVERSE_STAGING_API_URL: staging });
  assert.equal(rule.destination, production + api);
  assert.equal(rule.has, undefined);
});

test('Preview and custom staging deploy through their separate backend', () => {
  const standard = apiRule({ VERCEL_ENV: 'preview', LEARNIVERSE_STAGING_API_URL: staging + '/' });
  const custom = apiRule({ VERCEL_TARGET_ENV: 'staging', VERCEL_ENV: 'production', LEARNIVERSE_STAGING_API_URL: staging });
  assert.equal(standard.destination, staging + api);
  assert.deepEqual(custom, standard);
});

test('an unconfigured Preview has no API rewrite or API SPA fallback', () => {
  const env = { VERCEL_ENV: 'preview' };
  assert.equal(apiRule(env), undefined);
  const [fallback] = createVercelConfig(env).rewrites;
  assert.equal(fallback.destination, '/index.html');
  const pathPattern = new RegExp('^/' + fallback.source.slice('/:path('.length, -1) + '$');
  assert.equal(pathPattern.test('/api'), false);
  assert.equal(pathPattern.test('/api/auth/google-hitam-login'), false);
  assert.equal(pathPattern.test('/assessment'), true);
});

test('without Vercel system variables, only the canonical production host gets the production API', () => {
  const rule = apiRule({});
  assert.equal(rule.destination, production + api);
  assert.equal(rule.has[0].type, 'host');
  const hostPattern = new RegExp(rule.has[0].value);
  assert.equal(hostPattern.test('learniverse-ai.vercel.app'), true);
  assert.equal(hostPattern.test('learniverse-ai-git-preview.vercel.app'), false);
  assert.equal(hostPattern.test('learniverse-ai.vercel.app.example.invalid'), false);
  assert.equal(apiRule({ VERCEL_ENV: 'development' }), undefined);
});

test('Preview rejects production, frontend, and invalid staging destinations', () => {
  for (const url of [
    production,
    'https://learniverse-ai-zpph.onrender.com.:8443',
    'https://learniverse-ai.vercel.app',
    'https://web-prod.example.invalid',
    'https://web-preview.example.invalid',
    'http://staging-api.example.invalid',
    'https://user:pass@staging-api.example.invalid',
    staging + '/api',
    staging + '?debug=1',
    staging + '#fragment',
    'not-a-url',
  ]) {
    assert.throws(() => createVercelConfig({
      VERCEL_ENV: 'preview',
      VERCEL_PROJECT_PRODUCTION_URL: 'web-prod.example.invalid',
      VERCEL_URL: 'web-preview.example.invalid',
      LEARNIVERSE_STAGING_API_URL: url,
    }), /LEARNIVERSE_STAGING_API_URL/);
  }
});
