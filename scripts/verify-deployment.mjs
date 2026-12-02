import { createHash } from 'node:crypto';

const rawBaseUrl = process.argv[2] || process.env.DEPLOYMENT_URL;

if (!rawBaseUrl) {
  throw new Error('DEPLOYMENT_URL_REQUIRED');
}

const baseUrl = new URL(rawBaseUrl);
if (baseUrl.protocol !== 'https:') {
  throw new Error('DEPLOYMENT_URL_MUST_USE_HTTPS');
}

const attempts = 6;
const requiredHeaders = {
  'content-security-policy': /default-src 'self'/i,
  'strict-transport-security': /max-age=/i,
  'x-content-type-options': /^nosniff$/i,
  'x-frame-options': /^DENY$/i,
};

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function request(pathname) {
  const encodedPath = pathname.split('/').map(segment => encodeURIComponent(segment)).join('/');
  const url = new URL(encodedPath, baseUrl);
  url.searchParams.set('healthcheck', Date.now().toString(36));
  return fetch(url, {
    cache: 'no-store',
    redirect: 'error',
    headers: { accept: pathname.endsWith('.json') ? 'application/json' : 'text/html' },
    signal: AbortSignal.timeout(15_000),
  });
}

async function verify() {
  const healthResponse = await request('/health.json');
  if (!healthResponse.ok) throw new Error(`HEALTH_HTTP_${healthResponse.status}`);
  const health = await healthResponse.json();
  if (health.status !== 'ok' || health.service !== 'nasun-paint-management') {
    throw new Error('HEALTH_PAYLOAD_INVALID');
  }

  const appResponse = await request('/');
  if (!appResponse.ok) throw new Error(`APP_HTTP_${appResponse.status}`);
  const html = await appResponse.text();
  if (!/<div id="root"><\/div>/i.test(html)) throw new Error('APP_SHELL_INVALID');
  const shellResponse = await request('/index.html');
  if (!shellResponse.ok || !/text\/html/i.test(shellResponse.headers.get('content-type') || '')) {
    throw new Error('OFFLINE_SHELL_MUST_NOT_REDIRECT');
  }

  for (const [header, expected] of Object.entries(requiredHeaders)) {
    const actual = appResponse.headers.get(header) || '';
    if (!expected.test(actual)) throw new Error(`SECURITY_HEADER_INVALID:${header}`);
  }
  const manifestResponse = await request('/build-manifest.json');
  if (!manifestResponse.ok) throw new Error('BUILD_MANIFEST_UNAVAILABLE');
  const manifest = await manifestResponse.json();
  const expectedRevision = process.env.EXPECTED_DEPLOYMENT_REVISION || process.env.GITHUB_SHA;
  if (expectedRevision && manifest.revision !== expectedRevision) throw new Error('DEPLOYED_REVISION_MISMATCH');
  const modules = Object.keys(manifest.assets || {}).filter(path => path.endsWith('.js'));
  if (!modules.length) throw new Error('JAVASCRIPT_MANIFEST_EMPTY');
  for (const [path, expectedHash] of Object.entries(manifest.assets)) {
    const response = await request(path);
    if (!response.ok || (path.endsWith('.js') && !/(?:javascript|ecmascript)/i.test(response.headers.get('content-type') || ''))) {
      throw new Error('JAVASCRIPT_ASSET_INVALID:' + path);
    }
    const actualHash = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
    if (actualHash !== expectedHash) throw new Error('DEPLOYED_ASSET_HASH_MISMATCH:' + path);
  }
  const missing = await request('/assets/deployment-missing-probe.js');
  if (missing.status !== 404) throw new Error('MISSING_ASSET_MUST_RETURN_404');
}

let lastError;
for (let attempt = 1; attempt <= attempts; attempt += 1) {
  try {
    await verify();
    console.log(`[operations] Deployment healthy: ${baseUrl.origin}`);
    process.exit(0);
  } catch (error) {
    lastError = error;
    console.warn(`[operations] Health check ${attempt}/${attempts} failed: ${error.message}`);
    if (attempt < attempts) await delay(Math.min(2 ** attempt * 1_000, 10_000));
  }
}

throw new Error(`DEPLOYMENT_HEALTH_CHECK_FAILED: ${lastError?.message || 'UNKNOWN'}`);
