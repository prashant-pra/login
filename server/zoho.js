import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { fail, tokenHash } from './workspaces.js';

export const booksScopes = [
  'ZohoBooks.settings.READ', 'ZohoBooks.banking.READ',
  'ZohoBooks.bills.READ', 'ZohoBooks.vendorpayments.READ',
];

const regions = { in: 'in', us: 'com', eu: 'eu', au: 'com.au', jp: 'jp', ca: 'zohocloud.ca' };
const randomToken = () => randomBytes(32).toString('base64url');

export function liveConfig(env) {
  const required = [
    'DATABASE_URL', 'PUBLIC_URL', 'ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'CHEQUE_ENCRYPTION_KEY',
  ];
  for (const name of required) if (!env[name]) throw new Error(`Set ${name} to run the live app.`);
  const origin = new URL(env.PUBLIC_URL);
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username) {
    throw new Error('PUBLIC_URL must be the HTTPS origin of Cheque Desk.');
  }
  const region = env.ZOHO_REGION || 'in';
  const suffix = regions[region];
  if (!suffix) throw new Error('ZOHO_REGION must be in, us, eu, au, jp, or ca.');
  const key = Buffer.from(env.CHEQUE_ENCRYPTION_KEY, 'base64');
  if (key.length !== 32) throw new Error('CHEQUE_ENCRYPTION_KEY must encode 32 bytes in base64.');
  return {
    origin: origin.origin, region, key, databaseUrl: env.DATABASE_URL,
    clientId: env.ZOHO_CLIENT_ID, clientSecret: env.ZOHO_CLIENT_SECRET,
    accounts: region === 'ca' ? 'https://accounts.zohocloud.ca' : `https://accounts.zoho.${suffix}`,
    api: region === 'ca' ? 'https://www.zohoapis.ca' : `https://www.zohoapis.${suffix}`,
  };
}

export function oauthChallenge(mode, workspaceId) {
  return { mode, workspaceId, state: randomToken(), verifier: randomToken(), nonce: randomToken() };
}

function encrypt(key, workspaceId, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(workspaceId));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString('base64url')).join('.');
}

function decrypt(key, workspaceId, value) {
  const [iv, tag, encrypted] = value.split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(workspaceId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

async function zohoRequest(url, options, tokenRequest = false) {
  let response;
  let body;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(8000), redirect: 'error' });
    body = await response.json();
  } catch {
    fail(503, 'Zoho could not be reached. Try again.');
  }
  if (response.status === 429) fail(429, 'Zoho Books is rate-limiting requests. Try again shortly.');
  if (tokenRequest && (body.error === 'invalid_code' || body.error === 'invalid_grant' || body.error === 'invalid_token')) {
    fail(401, 'Zoho authorisation expired or was revoked. Reconnect to continue.');
  }
  if (response.status === 401) fail(401, 'Zoho Books needs to be reauthorised.');
  if (response.status === 403) fail(403, 'The connected Zoho user does not have permission for this request.');
  if (response.status === 404) fail(404, 'This record is no longer available in Zoho Books.');
  if (!response.ok || body.error || (body.code !== undefined && body.code !== 0)) {
    fail(502, 'Zoho Books could not complete the request.');
  }
  return body;
}

export function createZoho(config) {
  const cache = new Map();
  const issuer = new URL(config.accounts);
  const jwks = createRemoteJWKSet(new URL('/oauth/v2/keys', issuer), { timeoutDuration: 8000 });
  const callback = mode => `${config.origin}/api/${mode === 'books' ? 'books/connect' : 'auth'}/callback`;
  async function token(params) {
    return zohoRequest(new URL('/oauth/v2/token', config.accounts), {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...params }),
    }, true);
  }

  async function books(accessToken, resource, query = {}) {
    const url = new URL(`/books/v3/${resource}`, config.api);
    url.search = new URLSearchParams(query);
    return zohoRequest(url, { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` } });
  }

  function cacheToken(workspace, response) {
    const key = workspace.credentials;
    const now = Date.now();
    for (const [id, saved] of cache) if (saved.expires <= now && !saved.pending) cache.delete(id);
    cache.set(key, { access: response.access_token, expires: now + (Number(response.expires_in) || 3600) * 1000 - 60000 });
  }

  async function access(workspace) {
    if (!workspace.credentials) fail(409, 'Connect to Zoho Books in Settings first.');
    const key = workspace.credentials;
    const saved = cache.get(key);
    if (saved?.expires > Date.now()) return saved.access;
    if (saved?.pending) return saved.pending;
    const pending = token({
      grant_type: 'refresh_token', refresh_token: decrypt(config.key, workspace.id, key),
    }).then(response => {
      if (!response.access_token) fail(502, 'Zoho did not return an access token.');
      cacheToken(workspace, response);
      return response.access_token;
    }).catch(error => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, { pending, expires: 0 });
    return pending;
  }

  return {
    region: config.region,
    authorise(attempt) {
      const url = new URL('/oauth/v2/auth', config.accounts);
      const isBooks = attempt.mode === 'books';
      url.search = new URLSearchParams({
        scope: isBooks ? booksScopes.join(',') : 'openid,email,profile',
        client_id: config.clientId,
        redirect_uri: callback(attempt.mode), response_type: 'code', state: attempt.state,
        code_challenge: Buffer.from(tokenHash(attempt.verifier), 'hex').toString('base64url'),
        code_challenge_method: 'S256',
        ...(isBooks ? { access_type: 'offline', prompt: 'consent' } : { nonce: attempt.nonce }),
      });
      return url.href;
    },
    async exchange(attempt, code, region) {
      if (region && region !== config.region) fail(400, 'This deployment uses a different Zoho data centre.');
      const response = await token({
        grant_type: 'authorization_code', code, redirect_uri: callback(attempt.mode), code_verifier: attempt.verifier,
      });
      if (attempt.mode === 'books') {
        if (!response.refresh_token || !response.access_token) fail(502, 'Zoho did not grant offline access. Try connecting again.');
        const { organizations } = await books(response.access_token, 'organizations');
        if (!Array.isArray(organizations)) fail(502, 'Zoho Books did not return an organisation list.');
        return {
          credentials: encrypt(config.key, attempt.workspaceId, response.refresh_token),
          organisations: organizations.filter(org => org.organization_id && org.name && org.is_active !== false)
            .map(org => ({ id: String(org.organization_id), name: org.name })),
        };
      }
      if (!response.id_token) fail(401, 'Zoho did not return a sign-in identity.');
      const { payload, protectedHeader } = await jwtVerify(response.id_token, jwks, {
        issuer: [issuer.origin, issuer.hostname], audience: config.clientId, algorithms: ['RS256', 'RS384'],
        requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp'],
      }).catch(() => fail(401, 'Zoho could not verify your sign-in.'));
      const tokenDigest = typeof response.access_token === 'string'
        ? createHash(protectedHeader.alg === 'RS384' ? 'sha384' : 'sha256').update(response.access_token).digest()
        : null;
      const accessHash = tokenDigest?.subarray(0, tokenDigest.length / 2).toString('base64url');
      if ((payload.nonce !== undefined && payload.nonce !== attempt.nonce) ||
          (payload.at_hash !== undefined && payload.at_hash !== accessHash) || payload.email_verified !== true ||
          typeof payload.email !== 'string' || (payload.azp && payload.azp !== config.clientId)) {
        fail(401, 'Sign in with a verified Zoho email address.');
      }
      return { issuer: issuer.origin, subject: payload.sub, email: payload.email, name: payload.name || payload.email };
    },
    async get(workspace, resource, query = {}) {
      const params = { ...query, organization_id: workspace.booksOrgId };
      const accessToken = await access(workspace);
      try { return await books(accessToken, resource, params); }
      catch (error) {
        if (error.status !== 401) throw error;
        if (cache.get(workspace.credentials)?.access === accessToken) cache.delete(workspace.credentials);
        return books(await access(workspace), resource, params);
      }
    },
  };
}
