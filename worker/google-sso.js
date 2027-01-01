const googleSessionCookie = '__Host-karstation-sso';
const localWebsiteSessionCookie = 'karstation-local-sso';
const googleAuthorize = 'https://accounts.google.com/o/oauth2/v2/auth';
const googleTokenEndpoint = 'https://oauth2.googleapis.com/token';
const googleCertificates = 'https://www.googleapis.com/oauth2/v3/certs';
const googleSessionSeconds = 60 * 60;
const googleStateSeconds = 10 * 60;

function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function devIdentityStub(env) {
  if (String(env.IDENTITY_DEV_STUB || '').toLowerCase() === 'true') return true;
  return String(env.KAR_LOOKUP_API_KEY || '') === 'local-dev-public-identity-key';
}

function localWebsiteRequest(request) {
  try {
    const origin = publicSiteOrigin(request);
    return /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/i.test(origin);
  } catch {
    return false;
  }
}

function shouldBypassIdentityForLocalWebsite(env) {
  return devIdentityStub(env);
}

async function completeDevGoogleSignIn(env, identity, pending, now, request) {
  const auth = unpackAuthState(pending.destination);
  let sessionCookie = '';
  try { sessionCookie = await rememberSignedIn(env, identity.email, identity.name, now); } catch { sessionCookie = ''; }
  if (auth.intent === 'signup' && !devIdentityStub(env)) {
    try {
      const lookup = await lookupIdentityUser(env, identity.email);
      if (lookup.configured && lookup.available) {
        if (lookup.exists) {
          let session;
          try { session = await identitySession(env, identity.email); } catch { return error(request, 502, 'Account sign-in is unavailable.\n'); }
          const subscribed = await resolveAccountSubscribed(env, identity.email, { lookup, session });
          if (subscribed) {
            let sessionUrl = '';
            if (session.authenticated) {
              const handoff = await issueSessionHandoff(env, session.accessToken, session.refreshToken, now);
              sessionUrl = handoff ? await settingsSessionUrl(env, handoff, identity.email, null, dashboardPath) : '';
            }
            return subscribedSignupWelcome('/account/signup/?open=1&subscribed=1', identity.email, sessionUrl, sessionCookie, request);
          }
          try { await syncSubscriptionProfile(env, identity.email, null, false); } catch { /* Checkout can continue. */ }
          try { await rememberSubscriptionAccount(env, identity.email, lookup.userId || ''); } catch { /* Checkout can continue. */ }
          return signupWelcome('/account/signup/?open=1&resume=checkout', identity.email, '', sessionCookie, request);
        }
      }
    } catch { /* Fall back to the dev signup welcome below. */ }
  }
  try { await rememberSubscriptionAccount(env, identity.email, 'dev-local'); } catch { /* Website sign-in still works without a vendor profile. */ }
  if (auth.intent === 'signup') return signupWelcome(auth.destination, identity.email, '', sessionCookie, request);
  const headers = new Headers(securityHeaders);
  headers.set('Location', auth.destination || '/');
  headers.set('Cache-Control', 'no-store');
  if (sessionCookie) headers.append('Set-Cookie', sessionCookie);
  headers.append('Set-Cookie', 'karstation-notice=signed-in; Path=/; Secure; SameSite=Lax; Max-Age=120');
  return new Response(null, { status: 303, headers });
}

const forwardedPublicHosts = new Set(['karstation.com', 'www.karstation.com']);

function publicSiteOrigin(request) {
  const forwardedHost = request.headers.get('X-Forwarded-Host');
  const forwardedProto = request.headers.get('X-Forwarded-Proto') || 'http';
  if (forwardedHost) {
    const host = forwardedHost.split(',')[0].trim().toLowerCase();
    if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) || forwardedPublicHosts.has(host)) {
      return `${forwardedProto}://${host}`;
    }
  }
  const current = new URL(request.url);
  const local = current.hostname === 'localhost' || current.hostname === '127.0.0.1' || current.hostname === '[::1]';
  if (local) return `http://127.0.0.1:${current.port || '80'}`;
  return current.origin;
}

function loopbackHttpOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function browserOriginMatches(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const forwardedHost = request.headers.get('X-Forwarded-Host')?.split(',')[0].trim().toLowerCase();
    if (forwardedHost && forwardedPublicHosts.has(forwardedHost)) {
      const proto = request.headers.get('X-Forwarded-Proto') || 'https';
      const publicOrigin = `${proto}://${forwardedHost}`;
      if (origin === publicOrigin || (forwardedHost === 'karstation.com' && origin === 'https://www.karstation.com')) {
        return true;
      }
    }
    if (origin === publicSiteOrigin(request)) return true;
    const devSite = String(request.headers.get('X-Karstation-Dev-Site') || '').trim();
    if (devSite && devSite === origin && loopbackHttpOrigin(origin)) return true;
    return origin === new URL(request.url).origin;
  } catch {
    return origin === new URL(request.url).origin;
  }
}

function googleOAuthCallbackUrl(request, env) {
  const override = String(env?.GOOGLE_CALLBACK_ORIGIN || '').trim();
  if (override) {
    try {
      const url = new URL(override.includes('://') ? override : `https://${override}`);
      if (/\/callback\/?$/i.test(url.pathname)) return url.origin + url.pathname.replace(/\/$/, '');
      return `${url.origin}/api/auth/google/callback`;
    } catch { /* Use the browser-facing site origin below. */ }
  }
  const fromHeader = String(request.headers.get('X-Google-Callback-Origin') || '').trim();
  if (fromHeader) {
    const forwardedHost = request.headers.get('X-Forwarded-Host')?.split(',')[0].trim().toLowerCase() || '';
    if (forwardedPublicHosts.has(forwardedHost)) {
      try {
        const url = new URL(fromHeader.includes('://') ? fromHeader : `https://${fromHeader}`);
        if (/\/callback\/?$/i.test(url.pathname)) return url.origin + url.pathname.replace(/\/$/, '');
        return `${url.origin}/api/auth/google/callback`;
      } catch { /* Fall through to public site origin. */ }
    }
  }
  return `${publicSiteOrigin(request)}/api/auth/google/callback`;
}

function safeReturn(value) {
  try {
    const target = new URL(value || '/', 'https://karstation.local');
    if (target.origin !== 'https://karstation.local' || !publicFiles.has(target.pathname)) return '/';
    return target.pathname + target.search;
  } catch {
    return '/';
  }
}

function packAuthState(intent, destination) {
  return `${intent === 'signup' ? 'signup' : 'login'}:${destination}`;
}

function unpackAuthState(value) {
  const match = /^(signup|login):(.*)$/s.exec(String(value || ''));
  if (!match) return { intent: 'login', destination: safeReturn(value) };
  return { intent: match[1], destination: safeReturn(match[2]) };
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function identityEndpoint(env, path, allowed) {
  const host = String(env.IDENTITY_LOOKUP_HOST || '');
  const port = String(env.IDENTITY_LOOKUP_PORT || '');
  const route = String(path || '');
  const hostOk = /^(?:127\.0\.0\.1|localhost|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/i.test(host);
  const portNumber = /^[1-9]\d{0,4}$/.test(port) ? Number(port) : 0;
  if (!hostOk || portNumber < 1 || portNumber > 65535 || !allowed.test(route)) return '';
  const loopback = host === '127.0.0.1' || host === 'localhost';
  return `${loopback ? 'http' : 'https'}://${host}:${port}${route}`;
}

function lookupEndpoint(env) {
  return identityEndpoint(env, env.IDENTITY_LOOKUP_PATH, /^\/api\/v1\/identity-service\/public\/users\/lookup$/);
}

function sessionAppOrigin(env) {
  try {
    const url = new URL(String(env.SESSION_APP_ORIGIN || ''));
    const loopback = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    const remote = url.protocol === 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1';
    if ((!loopback && !remote) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
    return url.origin;
  } catch {
    return '';
  }
}

function usableToken(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 8192 && !/[\u0000-\u0020#]/.test(value);
}

function sessionHandoffTtlMs(env) {
  const seconds = Number(env.SESSION_HANDOFF_SECONDS);
  if (Number.isFinite(seconds) && seconds >= 60 && seconds <= 3600) return Math.round(seconds * 1000);
  return 900_000;
}

function sessionHandoffRedeemGraceMs(env) {
  const seconds = Number(env.SESSION_HANDOFF_REDEEM_GRACE_SECONDS);
  if (Number.isFinite(seconds) && seconds >= 15 && seconds <= 600) return Math.round(seconds * 1000);
  return 120_000;
}

async function ensureHandoffPepper(db) {
  if (!db) return '';
  let pepper = '';
  try {
    const row = await db.prepare('SELECT pepper FROM human_settings WHERE id = 1').first();
    pepper = row?.pepper || '';
    if (pepper) return pepper;
    await db.prepare('INSERT INTO human_settings(id, pepper) VALUES (1, lower(hex(randomblob(32)))) ON CONFLICT(id) DO NOTHING').run();
    pepper = (await db.prepare('SELECT pepper FROM human_settings WHERE id = 1').first())?.pepper || '';
  } catch { pepper = ''; }
  return pepper;
}

async function purgeExpiredSessionHandoffs(db, now, env) {
  if (!db) return;
  const graceMs = sessionHandoffRedeemGraceMs(env);
  try {
    await db.prepare('DELETE FROM session_handoffs WHERE expires <= ? OR (redeemed_at IS NOT NULL AND redeemed_at <= ?)')
      .bind(now, now - graceMs).run();
  } catch {
    try { await db.prepare('DELETE FROM session_handoffs WHERE expires <= ?').bind(now).run(); } catch { /* Handoffs can still be redeemed. */ }
  }
}

async function fetchSessionHandoffRow(db, id) {
  try {
    return await db.prepare(
      'SELECT access_token, refresh_token, expires, redeemed_at FROM session_handoffs WHERE id = ?',
    ).bind(id).first();
  } catch {
    try {
      const row = await db.prepare(
        'SELECT access_token, refresh_token, expires FROM session_handoffs WHERE id = ?',
      ).bind(id).first();
      if (row) row.redeemed_at = null;
      return row;
    } catch {
      return null;
    }
  }
}

async function redeemSessionHandoff(env, code, now) {
  if (!env.DB) return null;
  const pepper = await ensureHandoffPepper(env.DB);
  if (!pepper) return null;
  const id = hex(await hmac(encoder.encode(pepper), `karstation:session-handoff:v1:${code}`));
  const graceMs = sessionHandoffRedeemGraceMs(env);
  const row = await fetchSessionHandoffRow(env.DB, id);
  if (!row || row.expires <= now) return null;
  if (row.redeemed_at != null) {
    if (now - Number(row.redeemed_at) > graceMs) return null;
    return row;
  }
  try {
    await env.DB.prepare(
      'UPDATE session_handoffs SET redeemed_at = ? WHERE id = ? AND redeemed_at IS NULL AND expires > ?',
    ).bind(now, id, now).run();
    return row;
  } catch {
    try {
      const legacy = await env.DB.prepare(
        'DELETE FROM session_handoffs WHERE id = ? AND redeemed_at IS NULL AND expires > ? RETURNING access_token, refresh_token',
      ).bind(id, now).first();
      return legacy || null;
    } catch {
      const legacy = await env.DB.prepare(
        'DELETE FROM session_handoffs WHERE id = ? AND expires > ? RETURNING access_token, refresh_token',
      ).bind(id, now).first();
      return legacy || null;
    }
  }
}

function sessionHandoffBrokerKey(env) {
  return String(
    env.SESSION_HANDOFF_BROKER_KEY || env.QA_WEBSITE_PAYMENT_KEY || env.WEBSITE_PAYMENT_KEY || '',
  ).trim();
}

async function issueSessionHandoffOnDatabase(env, accessToken, refreshToken, now) {
  const origin = sessionAppOrigin(env);
  if (!origin || !env.DB || !usableToken(accessToken) || !usableToken(refreshToken)) return '';
  const code = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const pepper = await ensureHandoffPepper(env.DB);
  if (!pepper) return '';
  const id = hex(await hmac(encoder.encode(pepper), `karstation:session-handoff:v1:${code}`));
  const expires = now + sessionHandoffTtlMs(env);
  await purgeExpiredSessionHandoffs(env.DB, now, env);
  await env.DB.prepare('INSERT INTO session_handoffs (id, access_token, refresh_token, expires) VALUES (?, ?, ?, ?)')
    .bind(id, accessToken, refreshToken, expires).run();
  return `${origin}/session?handoff=${code}`;
}

async function issueSessionHandoff(env, accessToken, refreshToken, now) {
  if (!usableToken(accessToken) || !usableToken(refreshToken)) return '';
  const broker = String(env.SESSION_HANDOFF_BROKER_URL || '').trim().replace(/\/$/, '');
  if (broker) {
    const brokerKey = sessionHandoffBrokerKey(env);
    if (!brokerKey) return '';
    try {
      const response = await fetch(`${broker}/api/auth/session-handoff/issue`, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Session-Handoff-Broker-Key': brokerKey,
        },
        body: JSON.stringify({ accessToken, refreshToken }),
      });
      if (response.ok) {
        const data = await response.json();
        if (typeof data.sessionUrl === 'string' && data.sessionUrl.startsWith('https://')) return data.sessionUrl;
      }
    } catch { /* Fall back to local D1 when the broker is down. */ }
  }
  return issueSessionHandoffOnDatabase(env, accessToken, refreshToken, now);
}

function identityUserExists(result) {
  if (!result || typeof result !== 'object') return false;
  if (typeof result.exists === 'boolean') return result.exists;
  if (typeof result.found === 'boolean') return result.found;
  if (typeof result.userExists === 'boolean') return result.userExists;
  const user = result.user ?? result.data?.user;
  return Boolean(user && typeof user === 'object' && (user.email || user.id || user.userId));
}

function readIsSubscribed(user) {
  if (!user || typeof user !== 'object' || !Object.hasOwn(user, 'isSubscribed') || user.isSubscribed === null) return null;
  if (user.isSubscribed === true || user.isSubscribed === 1) return true;
  if (user.isSubscribed === false || user.isSubscribed === 0) return false;
  return null;
}

function readIsActive(user) {
  if (!user || typeof user !== 'object' || !Object.hasOwn(user, 'isActive') || user.isActive === null) return null;
  return user.isActive === true;
}

async function lookupIdentityUser(env, email) {
  const endpoint = lookupEndpoint(env);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey) return { configured: false };
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({ email, includeUser: true }),
  });
  if (response.status >= 300 && response.status < 400) return { configured: true, available: false };
  if (response.status === 404) return { configured: true, available: true, exists: false };
  if (!response.ok) return { configured: true, available: false };
  const body = await response.text();
  if (body.length > 65536) return { configured: true, available: false };
  const data = JSON.parse(body);
  const user = data.user ?? data.data?.user ?? null;
  let isSubscribed = readIsSubscribed(user);
  if (isSubscribed === null && typeof data.isSubscribed === 'boolean') isSubscribed = data.isSubscribed;
  return {
    configured: true,
    available: true,
    exists: identityUserExists(data),
    userId: typeof user?.userId === 'string' ? user.userId : '',
    isSubscribed,
    isActive: readIsActive(user),
  };
}

function identityTokensFromPayload(data) {
  if (!data || typeof data !== 'object') return { accessToken: '', refreshToken: '' };
  const bags = [data, data.tokens, data.data, data.data?.tokens].filter(bag => bag && typeof bag === 'object');
  for (const bag of bags) {
    const accessToken = bag.accessToken || bag.access_token || '';
    const refreshToken = bag.refreshToken || bag.refresh_token || '';
    if (usableToken(accessToken) && usableToken(refreshToken)) {
      return { accessToken, refreshToken };
    }
  }
  for (const bag of bags) {
    const accessToken = bag.accessToken || bag.access_token || '';
    const refreshToken = bag.refreshToken || bag.refresh_token || '';
    if (usableToken(accessToken) || usableToken(refreshToken)) {
      return {
        accessToken: usableToken(accessToken) ? accessToken : '',
        refreshToken: usableToken(refreshToken) ? refreshToken : '',
      };
    }
  }
  return { accessToken: '', refreshToken: '' };
}

async function identityLogin(env, username, password) {
  const endpoint = identityEndpoint(env, env.IDENTITY_LOGIN_PATH, /^\/api\/v1\/identity-service\/public\/auth\/login$/);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey || !sessionAppOrigin(env)) return { configured: false };
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({ username, password }),
  });
  if (response.status >= 300 && response.status < 400) return { configured: true, available: false };
  const body = await response.text();
  if (body.length > 65536) return { configured: true, available: false };
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return { configured: true, available: false };
  }
  if (!response.ok || data.authenticated !== true) {
    return { configured: true, available: true, authenticated: false };
  }
  const { accessToken, refreshToken } = identityTokensFromPayload(data);
  return {
    configured: true,
    available: true,
    authenticated: true,
    accessToken,
    refreshToken,
    isSubscribed: readIsSubscribed(data.user ?? data.data?.user),
  };
}

async function identitySession(env, email) {
  const endpoint = identityEndpoint(env, env.IDENTITY_SESSION_PATH, /^\/api\/v1\/identity-service\/public\/auth\/session$/);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey || !sessionAppOrigin(env)) return { configured: false };
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({ email }),
  });
  if (response.status >= 300 && response.status < 400) return { configured: true, available: false };
  const body = await response.text();
  if (body.length > 65536) return { configured: true, available: false };
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return { configured: true, available: false };
  }
  if (!response.ok || data.authenticated !== true) {
    return { configured: true, available: true, authenticated: false };
  }
  const { accessToken, refreshToken } = identityTokensFromPayload(data);
  if (!usableToken(accessToken) || !usableToken(refreshToken)) {
    return { configured: true, available: true, authenticated: false };
  }
  return {
    configured: true,
    available: true,
    authenticated: true,
    accessToken,
    refreshToken,
    isSubscribed: readIsSubscribed(data.user ?? data.data?.user),
  };
}

async function identitySignUp(env, email, password, profile = {}) {
  const endpoint = identityEndpoint(env, env.IDENTITY_SIGNUP_PATH, /^\/api\/v1\/identity-service\/public\/auth\/sign-up$/);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey) return { configured: false };
  const signupBody = { email, password, userType: 'VENDOR' };
  const contact = checkoutProfileFields(profile);
  if (contact.firstName) signupBody.firstName = contact.firstName;
  if (contact.lastName) signupBody.lastName = contact.lastName;
  if (contact.company) signupBody.company = contact.company;
  if (contact.businessType) signupBody.businessType = contact.businessType;
  if (contact.phone) signupBody.phone = contact.phone;
  if (contact.country) signupBody.country = contact.country;
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify(signupBody),
  });
  if (response.status === 409) return { configured: true, available: true, conflict: true };
  if (response.status >= 300 && response.status < 400) return { configured: true, available: false };
  const body = await response.text();
  if (body.length > 65536) return { configured: true, available: false };
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return { configured: true, available: false };
  }
  if (!response.ok) return { configured: true, available: true, created: false, status: response.status };
  const user = data.user ?? data.data?.user ?? null;
  const userId = typeof user?.userId === 'string'
    ? user.userId
    : (typeof data.userId === 'string' ? data.userId : '');
  const created = data.created === true || Boolean(userId);
  if (!created) return { configured: true, available: true, created: false, status: response.status };
  return {
    configured: true,
    available: true,
    created: true,
    userId,
    status: response.status,
  };
}

const reviewBusinessTypes = new Set([
  'Parts manufacturer',
  'Importer, supplier or distributor',
  'Fleet operator',
  'Other automotive business',
]);

async function identityJson(env, path, allowed, body) {
  const endpoint = identityEndpoint(env, path, allowed);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey) return { configured: false };
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify(body),
  });
  if (response.status >= 300 && response.status < 400) return { configured: true, available: false };
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = {}; }
  return { configured: true, available: response.status < 500, ok: response.ok, status: response.status, data };
}

async function handleBusinessRequest(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'This request was refused.' });
  const media = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') return loginJson(415, { error: 'This request was refused.' });
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'This request was refused.' });
  let payload;
  try { payload = JSON.parse(raw); } catch { return loginJson(400, { error: 'This request was refused.' }); }
  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  const businessName = typeof payload.businessName === 'string' ? payload.businessName.trim() : '';
  const businessType = typeof payload.businessType === 'string' ? payload.businessType.trim() : '';
  const contactName = typeof payload.contactName === 'string' ? payload.contactName.trim() : '';
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) || !businessName || businessName.length > 120 || !reviewBusinessTypes.has(businessType)) {
    return loginJson(400, { error: 'Enter the business name for a review business type.' });
  }
  let result;
  try {
    result = await identityJson(env, env.IDENTITY_BUSINESS_REQUEST_PATH, /^\/api\/v1\/identity-service\/public\/auth\/business-request$/, {
      email, businessName, businessType, contactName,
    });
  } catch {
    return loginJson(502, { error: 'The request email could not be sent.' });
  }
  if (!result.configured) return loginJson(503, { error: 'Request email is not configured.' });
  if (!result.ok) return loginJson(result.status && result.status < 500 ? result.status : 502, { error: 'The request email could not be sent.' });
  return loginJson(200, { sent: true, email });
}

async function handleInspectionAccess(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'This request was refused.' });
  const media = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') return loginJson(415, { error: 'This request was refused.' });
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'This request was refused.' });
  let payload;
  try { payload = JSON.parse(raw); } catch { return loginJson(400, { error: 'This request was refused.' }); }
  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  const businessName = typeof payload.businessName === 'string' ? payload.businessName.trim().slice(0, 120) : '';
  const contactName = typeof payload.contactName === 'string' ? payload.contactName.trim().slice(0, 160) : '';
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) return loginJson(400, { error: 'A signed-in email is required.' });
  let result;
  try {
    result = await identityJson(env, env.IDENTITY_INSPECTION_ACCESS_PATH, /^\/api\/v1\/identity-service\/public\/auth\/inspection-access$/, {
      email, businessName, contactName,
    });
  } catch {
    return loginJson(502, { error: 'The inspection roles could not be created.' });
  }
  if (!result.configured) return loginJson(503, { error: 'Inspection access is not configured.' });
  if (!result.ok) return loginJson(result.status && result.status < 500 ? result.status : 502, { error: 'The inspection roles could not be created.' });
  return loginJson(200, { created: true, roles: result.data.roles || [] });
}

function accountNotice(destination, notice) {
  const headers = new Headers(securityHeaders);
  headers.set('Location', destination || '/');
  headers.set('Cache-Control', 'no-store');
  headers.append('Set-Cookie', `karstation-notice=${notice}; Path=/; Secure; SameSite=Lax; Max-Age=120`);
  return new Response(null, { status: 303, headers });
}

function signupWelcome(destination, email, sessionUrl, sessionCookie = '', request = null, signupPasswordCookie = '') {
  const headers = new Headers(securityHeaders);
  const payload = base64Url(encoder.encode(JSON.stringify({
    email: String(email || '').slice(0, 254),
    sessionUrl: sessionUrl || '',
  })));
  const secure = request && localWebsiteRequest(request) ? '' : '; Secure';
  headers.set('Location', destination || '/');
  headers.set('Cache-Control', 'no-store');
  headers.append('Set-Cookie', `karstation-notice=account-created; Path=/; SameSite=Lax; Max-Age=120${secure}`);
  headers.append('Set-Cookie', `karstation-welcome=${payload}; Path=/; SameSite=Lax; Max-Age=120${secure}`);
  if (sessionCookie) headers.append('Set-Cookie', sessionCookie);
  headers.append('Set-Cookie', pendingSignupCookie(email, request));
  headers.append('Set-Cookie', googleAccountCookieHeader(request, email));
  if (signupPasswordCookie) headers.append('Set-Cookie', signupPasswordCookie);
  return new Response(null, { status: 303, headers });
}

function subscribedSignupWelcome(destination, email, sessionUrl, sessionCookie = '', request = null) {
  const headers = new Headers(securityHeaders);
  const payload = base64Url(encoder.encode(JSON.stringify({
    email: String(email || '').slice(0, 254),
    sessionUrl: sessionUrl || '',
  })));
  const secure = request && localWebsiteRequest(request) ? '' : '; Secure';
  headers.set('Location', destination || '/account/signup/?open=1&subscribed=1');
  headers.set('Cache-Control', 'no-store');
  headers.append('Set-Cookie', `karstation-notice=already-subscribed; Path=/; SameSite=Lax; Max-Age=120${secure}`);
  headers.append('Set-Cookie', `karstation-welcome=${payload}; Path=/; SameSite=Lax; Max-Age=120${secure}`);
  if (sessionCookie) headers.append('Set-Cookie', sessionCookie);
  headers.append('Set-Cookie', pendingSignupCookie(email, request));
  headers.append('Set-Cookie', googleAccountCookieHeader(request, email));
  return new Response(null, { status: 303, headers });
}

const pendingSignupCookieName = 'karstation-pending-signup';
const googleAccountCookieName = 'karstation-google-account';
const signupPasswordSealedCookie = 'karstation-signup-password';

async function signupPasswordAesKey(env) {
  const { pepper } = await env.DB.prepare('SELECT pepper FROM human_settings WHERE id = 1').first();
  if (!pepper) return null;
  const raw = await hmac(encoder.encode(pepper), 'karstation:signup-password-seal:v1');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function sealSignupPassword(env, password) {
  if (password.length < 15 || password.length > 72) return '';
  const key = await signupPasswordAesKey(env);
  if (!key) return '';
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(password));
  const packed = new Uint8Array(iv.length + cipher.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(cipher), iv.length);
  return base64Url(packed);
}

async function openSealedSignupPassword(env, sealed) {
  if (!sealed || !env?.DB) return '';
  try {
    const key = await signupPasswordAesKey(env);
    const bytes = bytesFromBase64Url(sealed);
    if (!key || bytes.length < 13) return '';
    const iv = bytes.slice(0, 12);
    const data = bytes.slice(12);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    const password = new TextDecoder().decode(plain);
    return password.length >= 15 && password.length <= 72 ? password : '';
  } catch {
    return '';
  }
}

async function readSignupPassword(request, env) {
  const sealed = cookie(request, signupPasswordSealedCookie);
  if (!sealed) return '';
  return openSealedSignupPassword(env, sealed);
}

async function signupPasswordForPortal(env, email, request = null) {
  let password = request ? await readSignupPassword(request, env) : '';
  if (password) return password;
  try {
    const row = await subscriptionRecord(env, email);
    if (row?.signup_password_sealed) {
      password = await openSealedSignupPassword(env, row.signup_password_sealed);
    }
  } catch { /* Identity session may still work. */ }
  return password;
}

async function stashSignupPassword(env, email, password) {
  if (!env.DB || password.length < 15 || password.length > 72) return;
  const sealed = await sealSignupPassword(env, password);
  if (!sealed) return;
  const safeEmail = clip(email, 254).toLowerCase();
  await env.DB.prepare('UPDATE subscription_accounts SET signup_password_sealed = ?, updated_at = ? WHERE email = ?')
    .bind(sealed, Date.now(), safeEmail).run();
}

async function clearStoredSignupPassword(env, email) {
  if (!env.DB) return;
  const safeEmail = clip(email, 254).toLowerCase();
  try {
    await env.DB.prepare('UPDATE subscription_accounts SET signup_password_sealed = ?, updated_at = ? WHERE email = ?')
      .bind('', Date.now(), safeEmail).run();
  } catch { /* Checkout passwords still expire from the cookie. */ }
}

async function signupPasswordCookieHeader(request, env, password) {
  const sealed = await sealSignupPassword(env, password);
  if (!sealed) return '';
  return websiteHttpOnlyCookie(request, signupPasswordSealedCookie, sealed, 7200);
}

function clearSignupPasswordCookie(request) {
  return websiteHttpOnlyCookie(request, signupPasswordSealedCookie, '', 0);
}

function pendingSignupCookie(email, request = null) {
  const secure = request && localWebsiteRequest(request) ? '' : '; Secure';
  return `${pendingSignupCookieName}=${encodeURIComponent(String(email || '').slice(0, 254))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200${secure}`;
}

function googleAccountCookieHeader(request = null, email = '') {
  const value = encodeURIComponent(String(email || '').slice(0, 254).toLowerCase());
  if (!value) return websiteHttpOnlyCookie(request, googleAccountCookieName, '', 0);
  return websiteHttpOnlyCookie(request, googleAccountCookieName, value, 7200);
}

function clearGoogleAccountCookie(request = null) {
  return websiteHttpOnlyCookie(request, googleAccountCookieName, '', 0);
}

function isGoogleCheckoutRequest(request, payload = {}) {
  const storedGoogleEmail = cookieEmail(request, googleAccountCookieName);
  const email = clip(payload?.email, 254).toLowerCase();
  if (email && storedGoogleEmail && storedGoogleEmail === email) return true;
  if (cookie(request, googleAccountCookieName) === '1') return false;
  if (payload?.googleAccount === true) return true;
  return String(payload?.authProvider || '').toLowerCase() === 'google';
}

function clearPendingSignupCookie(request = null) {
  const secure = request && localWebsiteRequest(request) ? '' : '; Secure';
  return `${pendingSignupCookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function websiteHttpOnlyCookie(request, name, value, seconds) {
  const secure = localWebsiteRequest(request) ? '' : '; Secure';
  const maxAge = seconds > 0 ? `; Max-Age=${seconds}` : '; Max-Age=0';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}${maxAge}`;
}

function pendingSignupEmail(request) {
  try {
    const email = decodeURIComponent(cookie(request, pendingSignupCookieName) || '').trim();
    return /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) ? email : '';
  } catch {
    return '';
  }
}

function loginJson(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...securityHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function randomPassword() {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%^&*-_=+'];
  const all = sets.join('');
  const draw = (alphabet) => alphabet[crypto.getRandomValues(new Uint32Array(1))[0] % alphabet.length];
  const chars = sets.map(draw);
  while (chars.length < 24) chars.push(draw(all));
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = crypto.getRandomValues(new Uint32Array(1))[0] % (index + 1);
    [chars[index], chars[swap]] = [chars[swap], chars[index]];
  }
  return chars.join('');
}

function bytesFromBase64Url(value) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(value.length + (4 - value.length % 4) % 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function websiteSessionCookieName(request) {
  return request && localWebsiteRequest(request) ? localWebsiteSessionCookie : googleSessionCookie;
}

function websiteSessionCookieHeader(name, token, seconds, request) {
  const secure = request && localWebsiteRequest(request) ? '' : '; Secure';
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}`;
}

async function rememberSignedIn(env, email, name, now, request = null) {
  const { token, digest } = await createToken(env.DB, 'google-session', now);
  const safeEmail = String(email || '').slice(0, 254);
  const safeName = String(name || safeEmail).slice(0, 120);
  await env.DB.prepare('INSERT INTO google_sessions (id, email, name, expires) VALUES (?, ?, ?, ?)')
    .bind(digest, safeEmail, safeName, now + googleSessionSeconds * 1000).run();
  return websiteSessionCookieHeader(websiteSessionCookieName(request), token, googleSessionSeconds, request);
}

async function accountLabel(request, env) {
  if (!env?.DB) return '';
  try {
    const now = Date.now();
    for (const cookieName of [googleSessionCookie, localWebsiteSessionCookie]) {
      const digest = await tokenDigest(env.DB, 'google-session', cookie(request, cookieName), now);
      if (!digest) continue;
      const row = await env.DB.prepare('SELECT email FROM google_sessions WHERE id = ? AND expires > ?').bind(digest, now).first();
      if (row?.email) return row.email;
    }
    return '';
  } catch {
    return '';
  }
}

async function beginGoogleSignIn(request, env, url) {
  if (!googleConfigured(env)) {
    return error(request, 503, 'Google sign-in needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the Worker.\n');
  }
  const now = Date.now();
  if (await rateLimitExceeded(request, env.DB, 'google-start', now)) return rateLimited(request, securityHeaders, now);
  const destination = packAuthState(url.searchParams.get('intent'), safeReturn(url.searchParams.get('return')));
  const { token: state, digest } = await createToken(env.DB, 'google-oauth', now);
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const nonce = crypto.randomUUID();
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
  await env.DB.prepare('INSERT INTO google_oauth_states (id, verifier, nonce, destination, expires) VALUES (?, ?, ?, ?, ?)')
    .bind(digest, verifier, nonce, destination, now + googleStateSeconds * 1000).run();
  const authorize = new URL(googleAuthorize);
  authorize.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set('redirect_uri', googleOAuthCallbackUrl(request, env));
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('scope', 'openid email profile');
  authorize.searchParams.set('state', state);
  authorize.searchParams.set('nonce', nonce);
  authorize.searchParams.set('code_challenge', challenge);
  authorize.searchParams.set('code_challenge_method', 'S256');
  authorize.searchParams.set('prompt', 'select_account');
  return new Response(null, {
    status: 302,
    headers: { ...securityHeaders, Location: authorize.href, 'Cache-Control': 'no-store' },
  });
}

async function verifyGoogleIdentity(idToken, clientId, nonce, now) {
  const [encodedHeader, encodedPayload, encodedSignature] = idToken.split('.');
  if (!encodedHeader || !encodedPayload || !encodedSignature) return null;
  const header = JSON.parse(new TextDecoder().decode(bytesFromBase64Url(encodedHeader)));
  const payload = JSON.parse(new TextDecoder().decode(bytesFromBase64Url(encodedPayload)));
  if (header.alg !== 'RS256' || !header.kid) return null;
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(payload.iss)) return null;
  if (payload.aud !== clientId || payload.nonce !== nonce || payload.exp * 1000 <= now) return null;
  if (payload.email_verified !== true || !/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(payload.email || '')) return null;
  const certificates = await fetch(googleCertificates, { headers: { Accept: 'application/json' } });
  if (!certificates.ok) return null;
  const jwk = (await certificates.json()).keys?.find(key => key.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    bytesFromBase64Url(encodedSignature),
    encoder.encode(`${encodedHeader}.${encodedPayload}`),
  );
  if (!valid) return null;
  return {
    email: payload.email,
    name: String(payload.name || payload.email).replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, 120) || payload.email,
  };
}

async function finishGoogleSignIn(request, env, url) {
  if (!googleConfigured(env)) return error(request, 503, 'Google sign-in is not configured.\n');
  const now = Date.now();
  if (await rateLimitExceeded(request, env.DB, 'google-callback', now)) return rateLimited(request, securityHeaders, now);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  if (!code || url.searchParams.get('error')) return error(request, 400, 'Google did not complete sign-in.\n');
  const digest = await tokenDigest(env.DB, 'google-oauth', state, now);
  const pending = digest && await env.DB.prepare('DELETE FROM google_oauth_states WHERE id = ? AND expires > ? RETURNING verifier, nonce, destination')
    .bind(digest, now).first();
  if (!pending) return error(request, 400, 'This Google sign-in attempt has expired. Start again.\n');
  const exchanged = await fetch(googleTokenEndpoint, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: pending.verifier,
      grant_type: 'authorization_code',
      redirect_uri: googleOAuthCallbackUrl(request, env),
    }),
  });
  if (!exchanged.ok) return error(request, 502, 'Google did not accept this sign-in.\n');
  const identity = await verifyGoogleIdentity((await exchanged.json()).id_token || '', env.GOOGLE_CLIENT_ID, pending.nonce, now);
  if (!identity) return error(request, 502, 'Google did not confirm this account.\n');
  if (shouldBypassIdentityForLocalWebsite(env)) {
    return await completeDevGoogleSignIn(env, identity, pending, now, request);
  }
  let lookup;
  try {
    lookup = await lookupIdentityUser(env, identity.email);
  } catch {
    if (localWebsiteRequest(request)) return await completeDevGoogleSignIn(env, identity, pending, now, request);
    return error(request, 502, 'Account lookup is unavailable.\n');
  }
  if (!lookup.configured) return error(request, 503, 'Account lookup is not configured.\n');
  if (!lookup.available) {
    if (localWebsiteRequest(request)) return await completeDevGoogleSignIn(env, identity, pending, now, request);
    return error(request, 502, 'Account lookup is unavailable.\n');
  }
  const auth = unpackAuthState(pending.destination);
  if (auth.intent === 'signup' && !lookup.exists) {
    const password = randomPassword();
    console.log(`[google-sso] signup email=${identity.email} password=${password}`);
    let created;
    try {
      created = await identitySignUp(env, identity.email, password);
    } catch {
      return error(request, 502, 'Account sign-up is unavailable.\n');
    }
    if (!created.configured) return error(request, 503, 'Account sign-up is not configured.\n');
    if (created.conflict) return accountNotice(auth.destination, 'account-exists');
    if (!created.available || !created.created) return error(request, 502, 'Account sign-up is unavailable.\n');
    try { await rememberSubscriptionAccount(env, identity.email, created.userId); } catch { /* The account still exists when the subscription record cannot be stored. */ }
    try { await stashSignupPassword(env, identity.email, password); } catch { /* Google checkout can still open the portal with session tokens. */ }
    let sessionUrl = '';
    try {
      const login = await identityLogin(env, identity.email, password);
      if (login.authenticated) sessionUrl = await issueSessionHandoff(env, login.accessToken, login.refreshToken, now) || '';
    } catch {
      sessionUrl = '';
    }
    let sessionCookie = '';
    try { sessionCookie = await rememberSignedIn(env, identity.email, identity.name, now); } catch { sessionCookie = ''; }
    let signupPasswordCookie = '';
    try { signupPasswordCookie = await signupPasswordCookieHeader(request, env, password); } catch { signupPasswordCookie = ''; }
    return signupWelcome(auth.destination, identity.email, sessionUrl, sessionCookie, request, signupPasswordCookie);
  }
  if (auth.intent === 'signup' && lookup.exists) {
    let session;
    try {
      session = await identitySession(env, identity.email);
    } catch {
      return error(request, 502, 'Account sign-in is unavailable.\n');
    }
    const subscribed = await resolveAccountSubscribed(env, identity.email, { lookup, session });
    let sessionCookie = '';
    try { sessionCookie = await rememberSignedIn(env, identity.email, identity.name, now); } catch { sessionCookie = ''; }
    if (subscribed) {
      let sessionUrl = '';
      if (session.authenticated) {
        const handoff = await issueSessionHandoff(env, session.accessToken, session.refreshToken, now);
        sessionUrl = handoff ? await settingsSessionUrl(env, handoff, identity.email, null, dashboardPath) : '';
      }
      return subscribedSignupWelcome('/account/signup/?open=1&subscribed=1', identity.email, sessionUrl, sessionCookie, request);
    }
    try { await syncSubscriptionProfile(env, identity.email, null, false); } catch { /* Checkout can continue and payment still records the subscription. */ }
    try { await rememberSubscriptionAccount(env, identity.email, lookup.userId || ''); } catch { /* The unpaid account can still continue on the website. */ }
    return signupWelcome('/account/signup/?open=1&resume=checkout', identity.email, '', sessionCookie, request);
  }
  if (!lookup.exists) return accountNotice(auth.destination, 'account-missing');
  let login;
  try {
    login = await identitySession(env, identity.email);
  } catch {
    return error(request, 502, 'Account sign-in is unavailable.\n');
  }
  if (!login.configured) return error(request, 503, 'Account sign-in is not configured.\n');
  if (!login.available) return error(request, 502, 'Account sign-in is unavailable.\n');
  if (!login.authenticated) return error(request, 401, 'Google sign-in was not accepted by the account service.\n');
  const subscribed = await resolveAccountSubscribed(env, identity.email, { lookup, session: login });
  if (!subscribed) {
    try { await syncSubscriptionProfile(env, identity.email, null, false); } catch { /* Checkout can continue and payment still records the subscription. */ }
    try { await rememberSubscriptionAccount(env, identity.email, ''); } catch { /* The unpaid account can still continue on the website. */ }
    let sessionCookie = '';
    try { sessionCookie = await rememberSignedIn(env, identity.email, identity.name, now); } catch { sessionCookie = ''; }
    return signupWelcome('/account/signup/?open=1&resume=checkout', identity.email, '', sessionCookie, request);
  }
  const sessionUrl = await issueSessionHandoff(env, login.accessToken, login.refreshToken, now);
  if (!sessionUrl) return error(request, 502, 'Account sign-in is unavailable.\n');
  const headers = new Headers(securityHeaders);
  headers.set('Location', await settingsSessionUrl(env, sessionUrl, identity.email));
  headers.set('Cache-Control', 'no-store');
  try { headers.append('Set-Cookie', await rememberSignedIn(env, identity.email, identity.name, now)); } catch { /* The vendor session can still open. */ }
  headers.append('Set-Cookie', 'karstation-notice=signed-in; Path=/; Secure; SameSite=Lax; Max-Age=120');
  return new Response(null, { status: 303, headers });
}

async function handleCredentialSignup(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Sign-up was refused.' });
  const media = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') return loginJson(415, { error: 'Sign-up was refused.' });
  const now = Date.now();
  if (env.DB) {
    try {
      if (await rateLimitExceeded(request, env.DB, 'credential-signup', now)) {
        return loginJson(429, { error: 'Too many sign-up attempts. Wait a minute and try again.' });
      }
    } catch { /* Sign-up still works when rate limiting is briefly unavailable. */ }
  }
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'Sign-up was refused.' });
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return loginJson(400, { error: 'Sign-up was refused.' });
  }
  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  const signupProfile = checkoutProfileFields(payload);
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) || password.length < 15 || password.length > 72) {
    return loginJson(400, { error: 'Enter a valid email and a password of 15 to 72 characters.' });
  }
  let lookup;
  try {
    lookup = await lookupIdentityUser(env, email);
  } catch {
    return loginJson(502, { error: 'Account lookup is unavailable.' });
  }
  if (!lookup.configured) return loginJson(503, { error: 'Account sign-up is not configured.' });
  if (!lookup.available) return loginJson(502, { error: 'Account lookup is unavailable.' });
  if (lookup.exists) {
    let login;
    try {
      login = await identityLogin(env, email, password);
    } catch {
      return loginJson(502, { error: 'Sign-up is unavailable.' });
    }
    if (!login.authenticated) {
      return loginJson(409, { error: 'An account already exists for that email. Sign in with that password to continue the subscription.', code: 'account-exists' });
    }
    const subscribed = await resolveAccountSubscribed(env, email, { lookup, login });
    if (subscribed) {
      const headers = new Headers({
        ...securityHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      try { headers.append('Set-Cookie', await rememberSignedIn(env, email, email, now)); } catch { /* Portal handoff can still open. */ }
      headers.append('Set-Cookie', pendingSignupCookie(email, request));
      headers.append('Set-Cookie', clearGoogleAccountCookie(request));
      let sessionUrl = '';
      try {
        const handoff = await issueSessionHandoff(env, login.accessToken, login.refreshToken, now);
        if (handoff) sessionUrl = await settingsSessionUrl(env, handoff, email, null, dashboardPath);
      } catch { sessionUrl = ''; }
      return new Response(JSON.stringify({
        error: 'This account is already subscribed.',
        code: 'already-subscribed',
        email,
        sessionUrl,
      }), { status: 409, headers });
    }
    try { await syncSubscriptionProfile(env, email, null, false); } catch { /* Checkout can continue and payment still records the subscription. */ }
    const headers = new Headers({
      ...securityHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    try { headers.append('Set-Cookie', await rememberSignedIn(env, email, email, now, request)); } catch { /* Checkout can still continue. */ }
    headers.append('Set-Cookie', pendingSignupCookie(email, request));
    headers.append('Set-Cookie', clearGoogleAccountCookie(request));
    try { await stashSignupPassword(env, email, password); } catch { /* Provisioning can still use the cookie password. */ }
    try {
      const signupPasswordCookie = await signupPasswordCookieHeader(request, env, password);
      if (signupPasswordCookie) headers.append('Set-Cookie', signupPasswordCookie);
    } catch { /* Provisioning can still complete without a sealed password cookie. */ }
    const resume = await unsubscribedCheckoutResume(env, email);
    return new Response(JSON.stringify({
      existingAccount: true,
      email,
      ...resume,
    }), { status: 200, headers });
  }
  let created;
  try {
    created = await identitySignUp(env, email, password, signupProfile);
  } catch {
    return loginJson(502, { error: 'Sign-up is unavailable.' });
  }
  if (!created.configured) return loginJson(503, { error: 'Account sign-up is not configured.' });
  if (created.conflict) return loginJson(409, { error: 'An account already exists for that email.', code: 'account-exists' });
  if (!created.available || !created.created) return loginJson(502, { error: 'Sign-up is unavailable.' });
  try { await rememberSubscriptionAccount(env, email, created.userId); } catch { /* The account still exists when the subscription record cannot be stored. */ }
  try { await mergeSubscriptionCheckoutPayload(env, email, signupProfile, request); } catch { /* Checkout can still collect phone later. */ }
  if (signupProfile.phone) {
    try {
      await syncSubscriptionProfile(env, email, {
        first_name: signupProfile.firstName,
        last_name: signupProfile.lastName,
        company: signupProfile.company,
        phone: signupProfile.phone,
        country: signupProfile.country,
        business_type: signupProfile.businessType,
      }, false);
    } catch { /* Identity still has the sign-up payload when accepted. */ }
  }
  try { await stashSignupPassword(env, email, password); } catch { /* Provisioning can still use the cookie password. */ }
  const headers = new Headers({
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  try { headers.append('Set-Cookie', await rememberSignedIn(env, email, email, now, request)); } catch { /* The account is still created. */ }
  headers.append('Set-Cookie', pendingSignupCookie(email, request));
  headers.append('Set-Cookie', clearGoogleAccountCookie(request));
  try {
    const signupPasswordCookie = await signupPasswordCookieHeader(request, env, password);
    if (signupPasswordCookie) headers.append('Set-Cookie', signupPasswordCookie);
  } catch { /* Provisioning can still use the identity password when the seal is unavailable. */ }
  return new Response(JSON.stringify({ created: true, email }), { status: 201, headers });
}

async function scriptDocument(source) {
  const digest = await crypto.subtle.digest('SHA-384', new TextEncoder().encode(source));
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return {
    body: `<!doctype html><meta charset="utf-8"><title>KARSTATION</title><script>${source}</script>`,
    policy: `default-src 'none'; script-src 'sha384-${btoa(binary)}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
}

function allowedPortalReturn(request, env) {
  const fallbackOrigin = env.SESSION_APP_ORIGIN || 'http://localhost:3001';
  const fallback = `${fallbackOrigin.replace(/\/$/, '')}/app/account-management/subscription`;
  try {
    const requested = new URL(new URL(request.url).searchParams.get('return') || fallback);
    const allowed = new URL(fallbackOrigin);
    if (requested.origin === allowed.origin && requested.pathname.startsWith('/app/')) return requested.href;
  } catch {
    // An unusable return address falls back to the subscription page.
  }
  return fallback;
}

async function clearPendingAccount(request, env) {
  const email = pendingSignupEmail(request);
  const headers = new Headers({
    ...securityHeaders,
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', clearPendingSignupCookie());
  headers.append('Set-Cookie', setCookie(googleSessionCookie, '', 0));
  headers.append('Set-Cookie', websiteSessionCookieHeader(localWebsiteSessionCookie, '', 0, request));
  headers.append('Set-Cookie', 'karstation-notice=signed-out; Path=/; Secure; SameSite=Lax; Max-Age=120');
  if (!email) return headers;
  try {
    if (env.DB) await env.DB.prepare('DELETE FROM google_sessions WHERE lower(email) = lower(?)').bind(email).run();
  } catch {
    // The sign-in cookie is still cleared when session storage is unavailable.
  }
  try {
    await identityJson(env, env.IDENTITY_ABANDON_SIGNUP_PATH, /^\/api\/v1\/identity-service\/public\/auth\/abandon-signup$/, { email });
  } catch {
    // The browser cookie is still cleared when the account service is unavailable.
  }
  return headers;
}

async function handleAbandonSignup(request, env) {
  if (request.method === 'GET') {
    const headers = await clearPendingAccount(request, env);
    headers.set('Location', '/?left=1');
    return new Response(null, { status: 303, headers });
  }
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'GET, POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'This request was refused.' });
  const headers = await clearPendingAccount(request, env);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(null, { status: 204, headers });
}

async function handleKeepSignup(request, env) {
  if (request.method === 'GET') {
    const destination = allowedPortalReturn(request, env);
    const source = `try{var email=sessionStorage.getItem('karstation-payment-handoff')||sessionStorage.getItem('karstation-signup-created')||'';if(email)sessionStorage.setItem('karstation-signup-completed',email);sessionStorage.removeItem('karstation-payment-handoff');sessionStorage.removeItem('karstation-checkout-started');}catch(e){}location.replace(${JSON.stringify(destination)});`;
    const document = await scriptDocument(source);
    const headers = new Headers(securityHeaders);
    headers.set('Cache-Control', 'no-store');
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Content-Security-Policy', document.policy);
    headers.append('Set-Cookie', clearPendingSignupCookie());
    headers.append('Set-Cookie', 'karstation-signup-kept=1; Path=/; Secure; SameSite=Lax; Max-Age=7200');
    return new Response(document.body, { status: 200, headers });
  }
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'GET, POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'This request was refused.' });
  const headers = new Headers(securityHeaders);
  headers.set('Cache-Control', 'no-store');
  headers.append('Set-Cookie', clearPendingSignupCookie());
  return new Response(null, { status: 204, headers });
}

const settingsPath = '/app/my-profile';
const dashboardPath = '/app/dashboard';
const profileCookieName = 'karstation-signup-profile';

function profileCookie(request, profile) {
  const payload = base64Url(encoder.encode(JSON.stringify(profile)));
  return websiteHttpOnlyCookie(request, profileCookieName, payload, 7200);
}

function checkoutProfileFields(source = {}) {
  if (!source || typeof source !== 'object') return {};
  const names = splitContact(source.contactName || '');
  return {
    firstName: clip(source.firstName || names.firstName, 80),
    lastName: clip(source.lastName || names.lastName, 80),
    company: clip(source.company, 120),
    businessType: clip(source.businessType, 80),
    phone: clip(source.phone, 40),
    country: clip(source.country || source.countryCode, 80),
    planId: clip(source.planId, 40),
    planName: clip(source.planName, 80),
    amountUsd: Number(source.amountUsd),
  };
}

function profileFromCookie(request) {
  try {
    const encoded = cookie(request, profileCookieName);
    if (!encoded) return null;
    const padded = encoded.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - encoded.length % 4) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const profile = JSON.parse(new TextDecoder().decode(bytes));
    return profile && typeof profile === 'object' ? profile : null;
  } catch {
    return null;
  }
}

function clip(value, max) {
  return (typeof value === 'string' ? value.trim() : '').slice(0, max);
}

async function rememberSubscriptionAccount(env, email, userId) {
  const safeEmail = clip(email, 254).toLowerCase();
  if (!env.DB || !/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(safeEmail)) return;
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO subscription_accounts (email, subscribed, vendor_user_id, updated_at)
    VALUES (?, 0, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      vendor_user_id = CASE WHEN excluded.vendor_user_id = '' THEN subscription_accounts.vendor_user_id ELSE excluded.vendor_user_id END,
      updated_at = excluded.updated_at`)
    .bind(safeEmail, clip(userId, 64), now).run();
}

async function subscriptionRecord(env, email) {
  const safeEmail = clip(email, 254).toLowerCase();
  if (!env.DB || !safeEmail) return null;
  return env.DB.prepare(`SELECT email, subscribed, first_name, last_name, company, business_type, phone, country,
    plan_id, plan_name, amount_usd, vendor_user_id, signup_password_sealed, checkout_step, team_size
    FROM subscription_accounts WHERE email = ?`)
    .bind(safeEmail).first();
}

async function accountIsSubscribed(env, email) {
  if (await emailLooksSubscribed(env, email)) return true;
  try {
    const lookup = await lookupIdentityUser(env, email);
    return await resolveAccountSubscribed(env, email, { lookup });
  } catch {
    return false;
  }
}

function profileFromRow(row) {
  if (!row) return null;
  const profile = {
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    company: row.company || '',
    businessType: row.business_type || '',
    phone: row.phone || '',
    country: row.country || '',
    planName: row.plan_name || '',
  };
  return Object.values(profile).some(Boolean) ? profile : null;
}

async function unsubscribedCheckoutResume(env, email) {
  let resumeAt = 'plan';
  let savedPlanId = '';
  let savedProfile = null;
  let checkoutStep = '';
  let teamSize = 0;
  try {
    const row = await subscriptionRecord(env, email);
    savedPlanId = typeof row?.plan_id === 'string' ? row.plan_id.trim() : '';
    checkoutStep = typeof row?.checkout_step === 'string' ? row.checkout_step.trim() : '';
    teamSize = Number(row?.team_size) || 0;
    if (savedPlanId || checkoutStep || profileFromRow(row)) resumeAt = 'checkout';
    savedProfile = profileFromRow(row);
  } catch { resumeAt = 'checkout'; }
  return { resumeAt, savedPlanId, savedProfile, checkoutStep, teamSize };
}

function sessionHandoffCode(url) {
  const named = url.searchParams.get('handoff') || '';
  if (/^[A-Za-z0-9_-]{43}$/.test(named)) return named;
  for (const [key, value] of url.searchParams) {
    if (value === '' && /^[A-Za-z0-9_-]{43}$/.test(key)) return key;
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'session' && parts[1] === 'handoff' && /^[A-Za-z0-9_-]{43}$/.test(parts[2] || '')) return parts[2];
  return '';
}

async function settingsSessionUrl(env, sessionUrl, email, fallbackProfile, nextPath = settingsPath) {
  const parsed = new URL(sessionUrl);
  const handoff = sessionHandoffCode(parsed);
  const url = handoff ? new URL(`${parsed.origin}/session?handoff=${handoff}`) : parsed;
  url.searchParams.set('next', nextPath === dashboardPath ? dashboardPath : settingsPath);
  let profile = fallbackProfile || null;
  try { profile = profileFromRow(await subscriptionRecord(env, email)) || profile; } catch { /* The signup cookie can still carry the profile. */ }
  if (profile) url.searchParams.set('profile', base64Url(encoder.encode(JSON.stringify(profile))));
  return url.href;
}

async function saveSubscriptionDetails(env, email, details) {
  const now = Date.now();
  await env.DB.prepare(`UPDATE subscription_accounts SET
    first_name = ?, last_name = ?, company = ?, business_type = ?, phone = ?, country = ?,
    plan_id = ?, plan_name = ?, amount_usd = ?, updated_at = ?
    WHERE email = ? AND subscribed = 0`)
    .bind(
      clip(details.firstName, 80),
      clip(details.lastName, 80),
      clip(details.company, 120),
      clip(details.businessType, 80),
      clip(details.phone, 40),
      clip(details.country, 80),
      clip(details.planId, 40),
      clip(details.planName, 80),
      Number.isFinite(details.amountUsd) ? details.amountUsd : 0,
      now,
      email,
    ).run();
}

function mergeDetail(incoming, existing, max = 120) {
  const next = clip(String(incoming ?? ''), max);
  return next || clip(String(existing ?? ''), max);
}

async function mergeSubscriptionCheckoutPayload(env, email, payload = {}, request = null) {
  if (!env.DB) return;
  const safeEmail = clip(email, 254).toLowerCase();
  const row = await subscriptionRecord(env, safeEmail);
  let merged = { ...payload };
  const cookieProfile = request ? profileFromCookie(request) : null;
  if (cookieProfile && typeof cookieProfile === 'object') {
    merged = {
      ...merged,
      firstName: merged.firstName || cookieProfile.firstName,
      lastName: merged.lastName || cookieProfile.lastName,
      company: merged.company || cookieProfile.company,
      businessType: merged.businessType || cookieProfile.businessType,
      phone: merged.phone || cookieProfile.phone,
      country: merged.country || cookieProfile.country,
      planId: merged.planId || cookieProfile.planId,
      planName: merged.planName || cookieProfile.planName,
    };
  }
  const names = splitContact(merged.contactName || '');
  const firstName = mergeDetail(merged.firstName || names.firstName, row?.first_name);
  const lastName = mergeDetail(merged.lastName || names.lastName, row?.last_name);
  const company = mergeDetail(merged.company, row?.company);
  const businessType = mergeDetail(merged.businessType, row?.business_type);
  const phone = mergeDetail(merged.phone, row?.phone, 40);
  const country = mergeDetail(merged.country || merged.countryCode, row?.country);
  const planId = mergeDetail(payload.planId, row?.plan_id);
  const planName = mergeDetail(payload.planName, row?.plan_name);
  const amountUsd = Number(payload.amountUsd);
  const amount = Number.isFinite(amountUsd) && amountUsd > 0
    ? amountUsd
    : (Number(row?.amount_usd) || 0);
  const checkoutStep = mergeDetail(payload.checkoutStep, row?.checkout_step, 40);
  const teamSize = Number(payload.users ?? payload.teamSize);
  const team = Number.isFinite(teamSize) && teamSize > 0 ? Math.round(teamSize) : (Number(row?.team_size) || 0);
  const now = Date.now();
  await env.DB.prepare(`UPDATE subscription_accounts SET
    first_name = ?, last_name = ?, company = ?, business_type = ?, phone = ?, country = ?,
    plan_id = ?, plan_name = ?, amount_usd = ?, checkout_step = ?, team_size = ?, updated_at = ?
    WHERE email = ?`)
    .bind(firstName, lastName, company, businessType, phone, country, planId, planName, amount, checkoutStep, team, now, safeEmail).run();
}

async function ensurePaidAndProvisioned(env, email, payload = {}, request = null) {
  const safeEmail = clip(email, 254).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(safeEmail)) {
    throw new Error('A valid email is required.');
  }
  if (!env.DB) throw new Error('Vendor provisioning is temporarily unavailable.');
  const googleAccount = isGoogleCheckoutRequest(request, payload);
  if (!await subscriptionRecord(env, safeEmail)) await rememberSubscriptionAccount(env, safeEmail, '');
  await mergeSubscriptionCheckoutPayload(env, safeEmail, payload, request);
  let row = await subscriptionRecord(env, safeEmail);
  if (row?.vendor_user_id && payload.force !== true && googleAccount && await emailLooksSubscribed(env, safeEmail)) {
    await env.DB.prepare('UPDATE subscription_accounts SET subscribed = 1, updated_at = ? WHERE email = ?')
      .bind(Date.now(), safeEmail).run();
    try { await syncSubscriptionProfile(env, safeEmail, await subscriptionRecord(env, safeEmail), true); } catch { /* Portal can still open from identity. */ }
    return {
      ok: true,
      configured: true,
      googleSignIn: true,
      credentialsEmailed: false,
      provisioned: true,
      userId: row.vendor_user_id,
      alreadyProvisioned: true,
    };
  }
  const names = splitContact(payload.contactName || '');
  if (!row?.first_name && (payload.firstName || names.firstName)) {
    row = { ...row, first_name: payload.firstName || names.firstName, last_name: payload.lastName || names.lastName || payload.firstName || names.firstName };
  }
  if (!row?.first_name || !row?.last_name) {
    throw new Error('Checkout contact details were not found. Complete payment from the same browser session.');
  }
  await env.DB.prepare('UPDATE subscription_accounts SET subscribed = 1, updated_at = ? WHERE email = ?')
    .bind(Date.now(), safeEmail).run();
  return finalizePaidAccount(env, safeEmail, request, { googleAccount, payload });
}

function paymentSuccessUrl(request, env) {
  const forced = String(env.WEBSITE_CHECKOUT_SUCCESS_URL || '').trim();
  if (/^https:\/\/[a-z0-9.-]+\/account\/payment-success\/?$/i.test(forced)) {
    return forced.replace(/\/?$/, '/');
  }
  if (localWebsiteRequest(request)) {
    const localForced = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/account\/payment-success\/?$/i.test(forced)
      ? forced
      : '';
    if (localForced) return localForced.replace(/\/?$/, '/');
    return `${publicSiteOrigin(request).replace(/\/$/, '')}/account/payment-success/`;
  }
  const configured = String(env.PAYMENT_SUCCESS_ORIGIN || '').replace(/\/$/, '');
  let origin;
  if (/^https:\/\/[a-z0-9.-]+$/i.test(configured)) {
    origin = configured;
  } else if (/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(configured)) {
    const site = publicSiteOrigin(request);
    origin = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(site) ? site : configured;
  } else {
    origin = new URL(request.url).origin;
  }
  return `${origin}/account/payment-success/`;
}

function splitContact(name) {
  const parts = clip(name, 160).split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' ') };
}

async function syncSubscriptionProfile(env, email, row, subscribed) {
  const endpoint = identityEndpoint(env, env.IDENTITY_SUBSCRIPTION_PROFILE_PATH, /^\/api\/v1\/identity-service\/public\/auth\/subscription-profile$/);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey) return;
  const body = {
    email,
    subscribed,
    firstName: row?.first_name || row?.firstName || '',
    lastName: row?.last_name || row?.lastName || '',
    company: row?.company || '',
    phone: row?.phone || '',
  };
  const country = row?.country || '';
  if (country) body.country = country;
  const businessType = row?.business_type || row?.businessType || '';
  if (businessType) body.businessType = businessType;
  await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify(body),
  });
}

function cookieEmail(request, name) {
  try {
    const email = decodeURIComponent(cookie(request, name) || '').trim().toLowerCase();
    return /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) ? email : '';
  } catch {
    return '';
  }
}

function checkoutStatusEmail(request) {
  return pendingSignupEmail(request).toLowerCase() || cookieEmail(request, subscriptionPaymentEmailCookie);
}

async function provisionWebsiteSubscriptionVendor(env, row, request = null, options = {}) {
  if (!row) return { ok: false, configured: false, error: 'The account was not found.' };
  const email = clip(row.email, 254).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) {
    return { ok: false, configured: true, error: 'Email is invalid.' };
  }
  const path = String(env.IDENTITY_WEBSITE_SUBSCRIPTION_PROVISION_PATH || '/api/v1/identity-service/public/auth/website-subscription-provision');
  const endpoint = identityEndpoint(env, path, /^\/api\/v1\/identity-service\/public\/auth\/website-subscription-provision$/);
  const apiKey = env.KAR_LOOKUP_API_KEY;
  if (!endpoint || !apiKey) return { ok: false, configured: false, error: 'Identity is not configured.' };
  const googleAccount = options.googleAccount === true || isGoogleCheckoutRequest(request, options.payload || {});
  const signupPassword = googleAccount ? '' : (request || env ? await signupPasswordForPortal(env, email, request) : '');
  const provisionBody = {
    email,
    firstName: clip(row.first_name, 80),
    lastName: clip(row.last_name, 80),
    company: clip(row.company, 120),
    businessType: clip(row.business_type, 80),
    businessAddress: '',
    city: '',
    phone: clip(row.phone, 40),
    country: clip(row.country, 80),
    afterPayment: true,
  };
  if (googleAccount) {
    provisionBody.googleAccount = true;
    provisionBody.authProvider = 'google';
    provisionBody.skipCredentialsEmail = true;
  } else if (signupPassword) {
    provisionBody.password = signupPassword;
  }
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(25000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Api-Key': apiKey,
      },
      body: JSON.stringify(provisionBody),
    });
  } catch {
    return { ok: false, configured: true, error: 'Vendor provisioning is temporarily unavailable.' };
  }
  if (response.status >= 300 && response.status < 400) {
    return { ok: false, configured: true, error: 'Vendor account could not be created.' };
  }
  const body = await response.text();
  if (body.length > 65536) return { ok: false, configured: true, error: 'Vendor account could not be created.' };
  let data = {};
  try { data = JSON.parse(body); } catch { data = {}; }
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, configured: true, error: 'Vendor account could not be created.' };
  }
  const userId = typeof data.userId === 'string' ? data.userId : '';
  const vendorId = typeof data.vendorId === 'string' ? data.vendorId : '';
  const provisioned = data.provisioned === true || userId !== '' || vendorId !== '';
  return {
    ok: true,
    configured: true,
    googleSignIn: googleAccount,
    userId: userId || vendorId,
    username: typeof data.username === 'string' ? data.username : '',
    provisioned,
    credentialsEmailed: googleAccount ? false : data.credentialsEmailed === true,
  };
}

async function finalizePaidAccount(env, email, request = null, options = {}) {
  const row = await subscriptionRecord(env, email);
  if (!row) throw new Error('subscription account missing');
  const provision = await provisionWebsiteSubscriptionVendor(env, row, request, options);
  if (!provision.configured) return provision;
  if (!provision.ok) throw new Error(provision.error || 'provision failed');
  if (provision.userId) {
    try { await rememberSubscriptionAccount(env, email, provision.userId); } catch { /* The vendor account still exists in identity. */ }
  }
  const next = await subscriptionRecord(env, email);
  try { await syncSubscriptionProfile(env, email, next, true); } catch { /* Approval can still continue. */ }
  try {
    const password = await signupPasswordForPortal(env, email, request);
    if (password) await stashSignupPassword(env, email, password);
  } catch { /* Portal can still open from identity session tokens. */ }
  return provision;
}

async function handleStartPayment(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Payment was refused.' });
  const email = pendingSignupEmail(request).toLowerCase();
  if (!email) return loginJson(401, { error: 'Create an account before paying.' });
  const raw = await request.text();
  if (raw.length > 8192) return loginJson(413, { error: 'Payment was refused.' });
  let payload;
  try { payload = JSON.parse(raw); } catch { return loginJson(400, { error: 'Payment was refused.' }); }
  const amount = Number(payload.amountUsd);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return loginJson(400, { error: 'The payment amount is not valid.' });
  const splitNames = splitContact(payload.contactName);
  const names = {
    firstName: clip(payload.firstName, 80) || splitNames.firstName,
    lastName: clip(payload.lastName, 80) || splitNames.lastName || clip(payload.firstName, 80) || splitNames.firstName,
  };
  const paymentBase = String(env.PAYMENT_SERVICE_URL || '').replace(/\/$/, '');
  const paymentKey = resolveWebsitePaymentKey(env);
  if (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(paymentBase) && !/^https:\/\/[a-z0-9.-]+$/i.test(paymentBase)) {
    return loginJson(503, { error: 'Payment is not configured.' });
  }
  if (!paymentKey) return loginJson(503, { error: 'Payment is not configured.' });
  let row = null;
  try { row = await subscriptionRecord(env, email); } catch { row = null; }
  if (env.DB && !row) {
    try {
      await rememberSubscriptionAccount(env, email, '');
      row = await subscriptionRecord(env, email);
    } catch {
      row = null;
    }
  }
  let alreadySubscribed = false;
  try {
    const lookup = await lookupIdentityUser(env, email);
    alreadySubscribed = await resolveAccountSubscribed(env, email, { lookup });
  } catch {
    alreadySubscribed = false;
  }
  if (alreadySubscribed) {
    return loginJson(409, { error: 'This account is already subscribed.' });
  }
  const savedDetails = {
    firstName: names.firstName,
    lastName: names.lastName,
    company: payload.company,
    businessType: payload.businessType,
    phone: payload.phone,
    country: payload.country,
    planId: payload.planId,
    planName: payload.planName,
    amountUsd: amount,
  };
  if (env.DB) {
    try { await saveSubscriptionDetails(env, email, savedDetails); } catch { /* The profile cookie still carries the details. */ }
  }
  const signupProfile = {
    firstName: savedDetails.firstName,
    lastName: savedDetails.lastName,
    company: clip(savedDetails.company, 120),
    businessType: clip(savedDetails.businessType, 80),
    phone: clip(savedDetails.phone, 40),
    country: clip(savedDetails.country, 80),
    planName: clip(savedDetails.planName, 80),
  };
  try { await syncSubscriptionProfile(env, email, { first_name: signupProfile.firstName, last_name: signupProfile.lastName, company: signupProfile.company, phone: signupProfile.phone }, false); } catch { /* Payment can still start when the account service is unavailable. */ }
  let vendorId = row?.vendor_user_id || '';
  if (!vendorId) {
    try {
      const lookup = await lookupIdentityUser(env, email);
      vendorId = lookup.userId || '';
      if (vendorId && env.DB) {
        try { await rememberSubscriptionAccount(env, email, vendorId); } catch { /* Payment can continue without the local row. */ }
      }
    } catch {
      vendorId = '';
    }
  }
  if (!vendorId || vendorId.length > 64) return loginJson(502, { error: 'The account is not ready for payment.' });
  const successUrl = paymentSuccessUrl(request, env);
  let started;
  try {
    const response = await fetch(`${paymentBase}/api/v1/payment-service/payments/website-checkout`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Website-Payment-Key': paymentKey,
      },
      body: JSON.stringify({ vendorId, email, amountUsd: amount, successUrl }),
    });
    started = await response.json().catch(() => ({}));
    if (!response.ok || typeof started.paymentPageUrl !== 'string') {
      return loginJson(502, { error: 'The payment page could not be opened.' });
    }
  } catch {
    return loginJson(502, { error: 'The payment page could not be opened.' });
  }
  let page;
  try { page = new URL(started.paymentPageUrl); } catch { return loginJson(502, { error: 'The payment page could not be opened.' }); }
  if (page.protocol !== 'https:' || !(page.hostname === 'paycorp.lk' || page.hostname.endsWith('.paycorp.lk'))) {
    return loginJson(502, { error: 'The payment page could not be opened.' });
  }
  const headers = new Headers({
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', profileCookie(request, signupProfile));
  return new Response(JSON.stringify({ paymentPageUrl: page.href }), { status: 200, headers });
}

const subscriptionPaymentEmailCookie = 'karstation-subscription-payment-email';

function paymentServiceBase(env) {
  const base = String(env.PAYMENT_SERVICE_URL || '').replace(/\/$/, '');
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(base)) return base;
  if (/^https:\/\/[a-z0-9.-]+$/i.test(base)) return base;
  return '';
}

const qaPaymentServiceOrigin = 'https://qa.vendor.karstation.com';

function resolveWebsitePaymentKey(env) {
  const base = paymentServiceBase(env);
  if (base === qaPaymentServiceOrigin && env.QA_WEBSITE_PAYMENT_KEY) {
    return env.QA_WEBSITE_PAYMENT_KEY;
  }
  return env.WEBSITE_PAYMENT_KEY || '';
}

function paymentDevStubEnabled(request, env) {
  return localWebsiteRequest(request) && String(env.PAYMENT_DEV_STUB || '').toLowerCase() === 'true';
}

function localPaymentDevUrl(request, query = '') {
  const base = `${publicSiteOrigin(request).replace(/\/$/, '')}/api/payments/dev-redirect`;
  if (!query) return base;
  return `${base}${query.startsWith('?') ? query : `?${query}`}`;
}

function paymentPageUrlAllowed(request, env, paymentPageUrl) {
  let page;
  try { page = new URL(paymentPageUrl); } catch { return false; }
  if (paymentDevStubEnabled(request, env)) {
    const origin = new URL(publicSiteOrigin(request));
    if (page.hostname === origin.hostname && (page.protocol === 'http:' || page.protocol === 'https:') && page.pathname === '/api/payments/dev-redirect') {
      return true;
    }
  }
  return page.protocol === 'https:' && (page.hostname === 'paycorp.lk' || page.hostname.endsWith('.paycorp.lk'));
}

async function resolveCheckoutVendorId(env, email, row, marketingCheckout, request) {
  let vendorId = typeof row?.vendor_user_id === 'string' ? row.vendor_user_id : '';
  if (!vendorId) {
    try {
      const lookup = await lookupIdentityUser(env, email);
      if (lookup.available) {
        vendorId = lookup.userId || '';
        if (vendorId) {
          try { await rememberSubscriptionAccount(env, email, vendorId); } catch { /* Checkout can continue without the local row. */ }
        }
      }
    } catch {
      vendorId = '';
    }
  }
  if (vendorId && vendorId.length <= 64) return vendorId;
  const configured = clip(env.SUBSCRIPTION_CHECKOUT_VENDOR_ID, 64);
  if (configured) return configured;
  const localPaymentService = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(paymentServiceBase(env));
  if (marketingCheckout && localPaymentService) return 'dev-local';
  if (marketingCheckout && localWebsiteRequest(request) && paymentDevStubEnabled(request, env)) {
    return 'dev-local';
  }
  return '';
}

async function handleSubscriptionStartPayment(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Payment was refused.' });
  const raw = await request.text();
  if (raw.length > 8192) return loginJson(413, { error: 'Payment was refused.' });
  let payload;
  try { payload = JSON.parse(raw); } catch { return loginJson(400, { error: 'Payment was refused.' }); }
  const email = clip(payload.email, 254).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) return loginJson(400, { error: 'A valid email is required before paying.' });
  const amount = Number(payload.amountUsd);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return loginJson(400, { error: 'The payment amount is not valid.' });
  const paymentBase = paymentServiceBase(env);
  const paymentKey = resolveWebsitePaymentKey(env);
  if (!paymentBase || !paymentKey) return loginJson(503, { error: 'Payment is not configured.' });
  const splitNames = splitContact(payload.contactName);
  const names = {
    firstName: clip(payload.firstName, 80) || splitNames.firstName,
    lastName: clip(payload.lastName, 80) || splitNames.lastName || clip(payload.firstName, 80) || splitNames.firstName,
  };
  let row = null;
  try { row = await subscriptionRecord(env, email); } catch { row = null; }
  if (env.DB && !row) {
    try {
      await rememberSubscriptionAccount(env, email, '');
      row = await subscriptionRecord(env, email);
    } catch {
      row = null;
    }
  }
  let alreadySubscribed = false;
  try {
    const lookup = await lookupIdentityUser(env, email);
    alreadySubscribed = await resolveAccountSubscribed(env, email, { lookup });
  } catch {
    alreadySubscribed = false;
  }
  if (alreadySubscribed) return loginJson(409, { error: 'This account is already subscribed.' });
  const savedDetails = {
    firstName: names.firstName,
    lastName: names.lastName,
    company: payload.company,
    businessType: payload.businessType,
    phone: payload.phone,
    country: payload.country,
    planId: payload.planId,
    planName: payload.planName,
    amountUsd: amount,
    contactName: payload.contactName,
  };
  if (env.DB) {
    try { await mergeSubscriptionCheckoutPayload(env, email, savedDetails, request); } catch { /* Payment can still start without the saved profile. */ }
  }
  const signupProfile = {
    firstName: clip(savedDetails.firstName, 80),
    lastName: clip(savedDetails.lastName, 80),
    company: clip(savedDetails.company, 120),
    businessType: clip(savedDetails.businessType, 80),
    phone: clip(savedDetails.phone, 40),
    country: clip(savedDetails.country, 80),
    planName: clip(savedDetails.planName, 80),
  };
  try {
    await syncSubscriptionProfile(env, email, {
      first_name: signupProfile.firstName,
      last_name: signupProfile.lastName,
      company: signupProfile.company,
      phone: signupProfile.phone,
      country: signupProfile.country,
      business_type: signupProfile.businessType,
    }, false);
  } catch { /* Payment can still start when the account service is unavailable. */ }
  const vendorId = await resolveCheckoutVendorId(env, email, row, true, request);
  if (!vendorId) {
    if (localWebsiteRequest(request)) {
      return loginJson(503, { error: 'Payment is not configured for this email. Point PAYMENT_SERVICE_URL at the local payment API (port 8104) or use a vendor email that exists in QA.' });
    }
    return loginJson(502, { error: 'The account is not ready for payment. Use an email that already has a KARSTATION vendor account.' });
  }
  const localPaymentService = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(paymentBase);
  if (!localPaymentService && vendorId === 'dev-local' && !localWebsiteRequest(request)) {
    return loginJson(503, { error: 'This email cannot pay through QA without a real vendor account. Sign up first or set USE_QA_PAYMENT_SERVICE with a known QA user.' });
  }
  const successUrl = paymentSuccessUrl(request, env);
  let started = {};
  let status = 0;
  let connected = true;
  try {
    const response = await fetch(`${paymentBase}/api/v1/payment-service/payments/website-checkout`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Website-Payment-Key': paymentKey,
      },
      body: JSON.stringify({ vendorId, email, amountUsd: amount, successUrl }),
    });
    status = response.status;
    started = await response.json().catch(() => ({}));
  } catch {
    connected = false;
  }
  const paymentPageUrl = typeof started.paymentPageUrl === 'string' ? started.paymentPageUrl : '';
  if (!connected || status < 200 || status >= 300 || !paymentPageUrl) {
    if (paymentDevStubEnabled(request, env)) {
      const headers = new Headers({
        ...securityHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      headers.append('Set-Cookie', websiteHttpOnlyCookie(request, subscriptionPaymentEmailCookie, encodeURIComponent(email), 7200));
      headers.append('Set-Cookie', pendingSignupCookie(email, request));
      return new Response(JSON.stringify({ paymentPageUrl: localPaymentDevUrl(request, 'flow=subscription-checkout') }), { status: 200, headers });
    }
    let message = 'The payment page could not be opened.';
    if (!connected && localWebsiteRequest(request)) {
      message += ` Start Karstation.Payment.Functions on ${paymentBase} (dotnet run in kar_payment_functions with appsettings.Local.json).`;
    } else if (status === 403) {
      message += ' The website payment key was refused. For QA, set QA_WEBSITE_PAYMENT_KEY in .dev.vars and run npm run sync:cpanel-config.';
    } else if (status >= 400 && status < 500) {
      const upstream = typeof started.message === 'string' ? started.message.trim() : '';
      if (upstream) message += ` ${upstream}`;
    }
    return loginJson(502, { error: message });
  }
  if (!paymentPageUrlAllowed(request, env, paymentPageUrl)) {
    return loginJson(502, { error: 'The payment page could not be opened.' });
  }
  const headers = new Headers({
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', websiteHttpOnlyCookie(request, subscriptionPaymentEmailCookie, encodeURIComponent(email), 7200));
  headers.append('Set-Cookie', pendingSignupCookie(email, request));
  headers.append('Set-Cookie', profileCookie(request, signupProfile));
  return new Response(JSON.stringify({ paymentPageUrl }), { status: 200, headers });
}

async function handleSubscriptionCheckoutProfile(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Checkout details were refused.' });
  const raw = await request.text();
  if (raw.length > 8192) return loginJson(413, { error: 'Checkout details were refused.' });
  let payload;
  try { payload = JSON.parse(raw); } catch { return loginJson(400, { error: 'Checkout details were refused.' }); }
  let email = clip(payload.email, 254).toLowerCase();
  if (!email) email = checkoutStatusEmail(request);
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) {
    return loginJson(401, { error: 'Create an account before saving checkout details.' });
  }
  if (!env.DB) return loginJson(503, { error: 'Checkout details are temporarily unavailable.' });
  try {
    if (!await subscriptionRecord(env, email)) await rememberSubscriptionAccount(env, email, '');
    await mergeSubscriptionCheckoutPayload(env, email, { ...payload, email }, request);
    const row = await subscriptionRecord(env, email);
    const profile = profileFromRow(row) || checkoutProfileFields(payload);
    try {
      await syncSubscriptionProfile(env, email, row || {
        first_name: profile.firstName,
        last_name: profile.lastName,
        company: profile.company,
        phone: profile.phone,
        country: profile.country,
        business_type: profile.businessType,
      }, false);
    } catch { /* Local checkout details are still stored. */ }
    const headers = new Headers({
      ...securityHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    headers.append('Set-Cookie', profileCookie(request, profile));
    return new Response(JSON.stringify({ saved: true, email }), { status: 200, headers });
  } catch {
    return loginJson(502, { error: 'Checkout details could not be saved.' });
  }
}

function devPaymentGatewayHtml(request, flow, completeUrl) {
  const site = escapeHtml(publicSiteOrigin(request).replace(/\/$/, ''));
  const action = escapeHtml(completeUrl);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Local payment gateway | KARSTATION</title>
<style>
  :root{color-scheme:light;font-family:system-ui,sans-serif;background:#eef3fb;color:#081324}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1.5rem}
  main{max-width:26rem;width:100%;background:#fff;border-radius:1rem;padding:1.5rem;box-shadow:0 12px 40px rgba(8,19,36,.12)}
  h1{font-size:1.25rem;margin:0 0 .5rem}
  p{margin:0 0 1rem;color:#4a5568;line-height:1.5;font-size:.95rem}
  button{font:inherit;width:100%;padding:.85rem 1rem;border:0;border-radius:.65rem;background:#0b57d0;color:#fff;cursor:pointer}
  small{display:block;margin-top:1rem;color:#6b7280;font-size:.85rem}
</style>
</head>
<body>
<main>
  <h1>Local payment gateway</h1>
  <p>Simulated Paycorp checkout for <strong>${site}</strong>. No card is charged. Use this to finish subscription testing on your computer.</p>
  <form method="get" action="${action}">
    <input type="hidden" name="flow" value="${escapeHtml(flow || 'subscription-checkout')}">
    <input type="hidden" name="complete" value="1">
    <button type="submit">Complete payment</button>
  </form>
  <small>Flow: ${escapeHtml(flow || 'subscription-checkout')}</small>
</main>
</body>
</html>`;
}

async function handlePaymentDevRedirect(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return error(request, 405, 'This request method is not allowed\n', { Allow: 'GET, HEAD' });
  }
  if (!paymentDevStubEnabled(request, env)) return error(request, 404, 'Not found\n');
  const url = new URL(request.url);
  const flow = url.searchParams.get('flow') || '';
  const complete = url.searchParams.get('complete') === '1';
  if (!complete) {
    if (request.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: { ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const html = devPaymentGatewayHtml(request, flow, url.pathname);
    return new Response(html, {
      status: 200,
      headers: {
        ...securityHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      },
    });
  }
  if (flow === 'subscription-checkout') {
    let email = '';
    try { email = decodeURIComponent(cookie(request, subscriptionPaymentEmailCookie) || '').trim().toLowerCase(); } catch { email = ''; }
    if (/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) && env.DB) {
      try {
        if (!await subscriptionRecord(env, email)) await rememberSubscriptionAccount(env, email, '');
        await env.DB.prepare('UPDATE subscription_accounts SET subscribed = 1, updated_at = ? WHERE email = ?')
          .bind(Date.now(), email).run();
        try { await finalizePaidAccount(env, email); } catch { /* The success page can still open. */ }
      } catch { /* The success page can still open. */ }
    }
    return new Response(null, {
      status: 303,
      headers: { ...securityHeaders, Location: `${paymentSuccessUrl(request, env)}?payment=success`, 'Cache-Control': 'no-store' },
    });
  }
  const email = pendingSignupEmail(request).toLowerCase();
  if (!email) {
    return new Response(null, {
      status: 303,
      headers: { ...securityHeaders, Location: '/account/signup/?open=1', 'Cache-Control': 'no-store' },
    });
  }
  if (env.DB) {
    try {
      if (!await subscriptionRecord(env, email)) await rememberSubscriptionAccount(env, email, '');
      await env.DB.prepare('UPDATE subscription_accounts SET subscribed = 1, updated_at = ? WHERE email = ?')
        .bind(Date.now(), email).run();
      const row = await subscriptionRecord(env, email);
      try { await syncSubscriptionProfile(env, email, row, true); } catch { /* The success page can still open. */ }
    } catch { /* The success page can still open. */ }
  }
  return new Response(null, {
    status: 303,
    headers: { ...securityHeaders, Location: `${paymentSuccessUrl(request, env)}?payment=success`, 'Cache-Control': 'no-store' },
  });
}

function paymentResultRedirect(location) {
  return new Response(null, {
    status: 303,
    headers: { ...securityHeaders, Location: location, 'Cache-Control': 'no-store' },
  });
}

function allowedWebsitePaymentResult(request, env, location) {
  let target;
  try {
    target = new URL(location, paymentSuccessUrl(request, env));
  } catch {
    return '';
  }
  const expected = new URL(paymentSuccessUrl(request, env));
  const requestOrigin = new URL(request.url).origin;
  if (target.origin !== expected.origin && target.origin !== requestOrigin) return '';
  const path = target.pathname.replace(/\/$/, '') || '/';
  if (path !== '/account/payment-success') return '';
  const payment = target.searchParams.get('payment');
  if (payment !== 'success' && payment !== 'failed') return '';
  return `${target.origin}/account/payment-success/?payment=${payment}`;
}

async function markCheckoutPaidAfterGateway(request, env) {
  const email = checkoutStatusEmail(request);
  if (!email || !env.DB) return;
  try {
    await ensurePaidAndProvisioned(env, email, {}, request);
  } catch { /* The success page can still open and retry provisioning. */ }
}

async function handleCardSetupReturn(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return error(request, 405, 'This request method is not allowed\n', { Allow: 'GET, HEAD' });
  }
  const failed = `${paymentSuccessUrl(request, env)}?payment=failed`;
  if (request.method === 'HEAD') return paymentResultRedirect(failed);
  const url = new URL(request.url);
  const session = url.searchParams.get('session')
    || url.searchParams.get('session-id')
    || url.searchParams.get('sessionId')
    || '';
  if (!/^[0-9a-f]{32}$/i.test(session) && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session)) {
    return paymentResultRedirect(failed);
  }
  const paymentBase = paymentServiceBase(env);
  if (!paymentBase) return paymentResultRedirect(failed);
  const query = new URLSearchParams(url.search);
  if (!query.has('session') && session) query.set('session', session);
  try {
    const complete = `${paymentBase}/api/v1/payment-service/payments/card-setup/complete?${query.toString()}`;
    const response = await fetch(complete, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { Accept: 'text/html,application/json' },
    });
    const allowed = allowedWebsitePaymentResult(request, env, response.headers.get('Location') || '');
    if (allowed) {
      if (allowed.includes('payment=success')) await markCheckoutPaidAfterGateway(request, env);
      return paymentResultRedirect(allowed);
    }
  } catch {
    // A failed confirmation still returns the visitor to the payment result page.
  }
  return paymentResultRedirect(failed);
}

async function handleSubscriptionCompleteReturn(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Payment was refused.' });
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'Payment was refused.' });
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { return loginJson(400, { error: 'Payment was refused.' }); }
  const payment = String(payload.payment || '').toLowerCase();
  if (payment !== 'success') return loginJson(400, { error: 'Payment was not confirmed.' });
  let email = clip(payload.email, 254).toLowerCase();
  if (!email) email = checkoutStatusEmail(request);
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) {
    return loginJson(401, { error: 'Complete checkout in this browser before confirming payment.' });
  }
  if (!env.DB) {
    return loginJson(503, { error: 'Vendor provisioning is temporarily unavailable.' });
  }
  const googleAccount = isGoogleCheckoutRequest(request, payload);
  try {
    const provision = await ensurePaidAndProvisioned(env, email, payload, request);
    const row = await subscriptionRecord(env, email);
    let sessionUrl = '';
    if (await accountIsSubscribed(env, email)) {
      try { sessionUrl = await vendorPortalSessionUrl(env, email, request); } catch { /* Portal can still open from the button. */ }
    }
    const provisioned = Boolean(provision?.ok) || Boolean(row?.vendor_user_id);
    const emailed = googleAccount ? false : provision?.credentialsEmailed === true;
    const successPayload = {
      paymentAccepted: true,
      googleSignIn: googleAccount,
      provisioned,
      credentialsEmailed: emailed,
      vendorId: provision?.userId || row?.vendor_user_id || '',
      email,
      sessionUrl,
      provisionError: (googleAccount && provisioned) || emailed ? '' : (provision?.error || ''),
    };
    return loginJson(200, successPayload);
  } catch (error) {
    return loginJson(200, {
      paymentAccepted: true,
      googleSignIn: googleAccount,
      provisioned: false,
      credentialsEmailed: false,
      vendorId: '',
      email,
      sessionUrl: '',
      provisionError: error?.message || 'Vendor provisioning failed.',
    });
  }
}

async function handleConfirmPayment(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  const presented = request.headers.get('X-Website-Payment-Key') || '';
  const expected = env.WEBSITE_PAYMENT_KEY || '';
  if (!expected || presented.length !== expected.length) return loginJson(403, { error: 'Payment confirmation was refused.' });
  let mismatch = 0;
  for (let index = 0; index < expected.length; index += 1) mismatch |= presented.charCodeAt(index) ^ expected.charCodeAt(index);
  if (mismatch !== 0) return loginJson(403, { error: 'Payment confirmation was refused.' });
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'Payment confirmation was refused.' });
  let payload;
  try { payload = JSON.parse(raw); } catch { return loginJson(400, { error: 'Payment confirmation was refused.' }); }
  const email = clip(payload.email, 254).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) || payload.approved !== true) {
    return loginJson(400, { error: 'Payment confirmation was refused.' });
  }
  let row = null;
  if (env.DB) {
    row = await subscriptionRecord(env, email);
    if (!row) return loginJson(404, { error: 'The account was not found.' });
    await env.DB.prepare('UPDATE subscription_accounts SET subscribed = 1, updated_at = ? WHERE email = ?')
      .bind(Date.now(), email).run();
    row = await subscriptionRecord(env, email);
    try { await finalizePaidAccount(env, email); } catch { /* Confirmation still succeeds if identity is briefly unavailable. */ }
    row = await subscriptionRecord(env, email);
  }
  try {
    await syncSubscriptionProfile(env, email, row, true);
  } catch {
    if (!env.DB) return loginJson(502, { error: 'Payment confirmation is temporarily unavailable.' });
  }
  return new Response(null, { status: 204, headers: { ...securityHeaders, 'Cache-Control': 'no-store' } });
}

async function handleSubscriptionProvision(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Provisioning was refused.' });
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'Provisioning was refused.' });
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { return loginJson(400, { error: 'Provisioning was refused.' }); }
  let email = clip(payload.email, 254).toLowerCase();
  if (!email) email = checkoutStatusEmail(request);
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) return loginJson(400, { error: 'A valid email is required.' });
  if (!env.DB) return loginJson(503, { error: 'Vendor provisioning is temporarily unavailable.' });
  const row = await subscriptionRecord(env, email);
  if (!row) return loginJson(404, { error: 'The account was not found.' });
  if (Number(row.subscribed) !== 1) return loginJson(409, { error: 'Payment has not been confirmed yet.' });
  const googleAccount = isGoogleCheckoutRequest(request, payload);
  try {
    const provision = await ensurePaidAndProvisioned(env, email, { ...payload, force: payload.force === true }, request);
    const next = await subscriptionRecord(env, email);
    return loginJson(200, {
      googleSignIn: googleAccount,
      provisioned: Boolean(provision?.ok) || Boolean(next?.vendor_user_id),
      credentialsEmailed: googleAccount ? false : provision?.credentialsEmailed === true,
      vendorId: provision?.userId || next?.vendor_user_id || '',
      email,
    });
  } catch (error) {
    return loginJson(502, { error: error?.message || 'Vendor provisioning failed.' });
  }
}

async function emailLooksSubscribed(env, email) {
  if (env.DB) {
    try {
      const row = await subscriptionRecord(env, email);
      if (Number(row?.subscribed) === 1) return true;
    } catch { /* Identity lookup still applies. */ }
  }
  try {
    const lookup = await lookupIdentityUser(env, email);
    if (lookup.isSubscribed === true) return true;
  } catch { /* Local paid state stands. */ }
  return false;
}

async function resolveAccountSubscribed(env, email, hints = {}) {
  if (hints.login?.isSubscribed === true || hints.session?.isSubscribed === true || hints.lookup?.isSubscribed === true) {
    return true;
  }
  if (await emailLooksSubscribed(env, email)) return true;
  const shouldSession = hints.lookup?.exists !== false;
  if (!shouldSession) return false;
  let session = hints.session;
  if (!session) {
    try { session = await identitySession(env, email); } catch { session = null; }
  }
  return session?.isSubscribed === true;
}

async function handleSubscriptionCheckEmail(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'This request was refused.' });
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'This request was refused.' });
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { return loginJson(400, { error: 'This request was refused.' }); }
  const email = clip(payload.email, 254).toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) return loginJson(400, { error: 'Enter a valid email address.' });
  const now = Date.now();
  if (env.DB) {
    try {
      if (await rateLimitExceeded(request, env.DB, 'subscription-check-email', now)) {
        return loginJson(429, { error: 'Too many checks. Wait a minute and try again.' });
      }
    } catch { /* Continue when rate limiting is unavailable. */ }
  }
  try {
    const lookup = await lookupIdentityUser(env, email);
    if (!lookup.configured) return loginJson(503, { error: 'Account lookup is not configured.' });
    if (!lookup.available) return loginJson(502, { error: 'Account lookup is unavailable.' });
    const subscribed = await resolveAccountSubscribed(env, email, { lookup });
    return loginJson(200, { email, exists: lookup.exists === true, subscribed });
  } catch {
    return loginJson(502, { error: 'Account lookup is unavailable.' });
  }
}

async function handleSubscriptionStatus(request, env) {
  if (request.method !== 'GET') return error(request, 405, 'This request method is not allowed\n', { Allow: 'GET' });
  const email = checkoutStatusEmail(request);
  const pending = { subscribed: false, reviewed: false, accessGranted: false, paidLocally: false };
  if (!email) return loginJson(200, pending);
  let subscribed = false;
  let accessGranted = false;
  let paidLocally = false;
  if (env.DB) {
    try {
      const row = await subscriptionRecord(env, email);
      paidLocally = Number(row?.subscribed) === 1;
      if (paidLocally) subscribed = true;
    } catch { /* Identity lookup still applies. */ }
  }
  try {
    const lookup = await lookupIdentityUser(env, email);
    if (lookup.isSubscribed === true) subscribed = true;
    accessGranted = lookup.isActive === true;
  } catch {
    // Keep local paid state when identity is briefly unavailable.
  }
  return loginJson(200, {
    subscribed,
    reviewed: accessGranted,
    accessGranted,
    paidLocally,
  });
}

async function checkoutIdentityEmail(request, env, bodyEmail = '') {
  const fromBody = clip(bodyEmail, 254).toLowerCase();
  if (/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(fromBody)) return fromBody;
  let email = checkoutStatusEmail(request);
  if (!email && env) {
    try { email = (await accountLabel(request, env)) || ''; } catch { email = ''; }
  }
  return clip(email, 254).toLowerCase();
}

function identityHasSessionTokens(identity) {
  return Boolean(
    identity?.authenticated
    && usableToken(identity.accessToken)
    && usableToken(identity.refreshToken),
  );
}

async function resolvePortalIdentityTokens(env, email, request = null, explicitPassword = '') {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const session = await identitySession(env, email);
      if (identityHasSessionTokens(session)) return session;
    } catch { /* Password login can still open the portal. */ }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 350 + attempt * 250));
  }
  try {
    let password = typeof explicitPassword === 'string' ? explicitPassword : '';
    if (password.length < 15 || password.length > 72) {
      password = await signupPasswordForPortal(env, email, request);
    }
    if (password) {
      const login = await identityLogin(env, email, password);
      if (identityHasSessionTokens(login)) return login;
      if (login.authenticated && usableToken(login.accessToken)) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const retry = await identitySession(env, email);
          if (identityHasSessionTokens(retry)) return retry;
          await new Promise(resolve => setTimeout(resolve, 400));
        }
      }
    }
  } catch { /* Portal falls through below. */ }
  return { authenticated: false, accessToken: '', refreshToken: '' };
}

async function vendorSessionUrlForTokens(env, email, accessToken, refreshToken, now) {
  let handoff = await issueSessionHandoff(env, accessToken, refreshToken, now);
  if (!handoff) {
    try {
      const session = await identitySession(env, email);
      if (identityHasSessionTokens(session)) {
        handoff = await issueSessionHandoff(env, session.accessToken, session.refreshToken, now);
      }
    } catch { /* Portal can still open through the website session cookie. */ }
  }
  if (!handoff) return '';
  return settingsSessionUrl(env, handoff, email, null, dashboardPath);
}

async function vendorPortalSessionUrl(env, email, request = null, explicitPassword = '') {
  const tokens = await resolvePortalIdentityTokens(env, email, request, explicitPassword);
  if (!identityHasSessionTokens(tokens)) return '';
  return vendorSessionUrlForTokens(env, email, tokens.accessToken, tokens.refreshToken, Date.now());
}

async function handleSubscriptionPortal(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'The vendor portal could not be opened.' });
  const raw = await request.text();
  let bodyEmail = '';
  let bodyPassword = '';
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      bodyEmail = clip(parsed?.email, 254).toLowerCase();
      bodyPassword = typeof parsed?.password === 'string' ? parsed.password : '';
    } catch { bodyEmail = ''; }
  }
  if (bodyPassword && (bodyPassword.length < 15 || bodyPassword.length > 256)) bodyPassword = '';
  const email = await checkoutIdentityEmail(request, env, bodyEmail);
  if (!email) return loginJson(401, { error: 'Complete checkout in this browser before opening the vendor portal.' });
  if (!await accountIsSubscribed(env, email)) return loginJson(403, { error: 'Subscribe before opening the vendor portal.' });
  const vendorSessionUrl = await vendorPortalSessionUrl(env, email, request, bodyPassword);
  if (!vendorSessionUrl) {
    return loginJson(502, {
      error: bodyPassword
        ? 'Those credentials could not open the vendor portal.'
        : 'The vendor portal could not be opened.',
      needsPassword: !bodyPassword,
    });
  }
  if (bodyPassword) {
    try { await stashSignupPassword(env, email, bodyPassword); } catch { /* Portal still opens. */ }
  } else {
    try { await clearStoredSignupPassword(env, email); } catch { /* Portal still opens. */ }
  }
  const response = loginJson(200, { sessionUrl: vendorSessionUrl });
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', clearSignupPasswordCookie(request));
  return new Response(response.body, { status: response.status, headers });
}

async function handleCredentialLogin(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  if (!browserOriginMatches(request)) return loginJson(403, { error: 'Sign-in was refused.' });
  const media = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') return loginJson(415, { error: 'Sign-in was refused.' });
  if (!env.DB) return loginJson(503, { error: 'Sign-in is temporarily unavailable.' });
  const now = Date.now();
  try {
    if (await rateLimitExceeded(request, env.DB, 'credential-login', now)) {
      return loginJson(429, { error: 'Too many sign-in attempts. Wait a minute and try again.' });
    }
  } catch { /* Sign-in still works when rate limiting is briefly unavailable. */ }
  const raw = await request.text();
  if (raw.length > 4096) return loginJson(413, { error: 'Sign-in was refused.' });
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return loginJson(400, { error: 'Sign-in was refused.' });
  }
  const username = typeof payload.username === 'string' ? payload.username.trim() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  if (!username || username.length > 190 || !password || password.length > 256) return loginJson(401, { error: 'Those credentials were not accepted.' });
  let lookup;
  try {
    lookup = await lookupIdentityUser(env, username);
  } catch {
    return loginJson(502, { error: 'Account lookup is unavailable.' });
  }
  if (!lookup.configured) return loginJson(503, { error: 'Account lookup is not configured.' });
  if (!lookup.available) return loginJson(502, { error: 'Account lookup is unavailable.' });
  if (!lookup.exists) return loginJson(401, { error: 'No account was found for that username.', code: 'account-missing' });
  let login;
  try {
    login = await identityLogin(env, username, password);
  } catch {
    return loginJson(502, { error: 'Sign-in is unavailable.' });
  }
  if (!login.configured) return loginJson(503, { error: 'Sign-in is not configured.' });
  if (!login.available) return loginJson(502, { error: 'Sign-in is unavailable.' });
  if (!login.authenticated) return loginJson(401, { error: 'Those credentials were not accepted.' });
  const headers = new Headers({
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  try { headers.append('Set-Cookie', await rememberSignedIn(env, username, username, now, request)); } catch { /* The vendor session can still open. */ }
  headers.append('Set-Cookie', clearGoogleAccountCookie(request));
  try { await stashSignupPassword(env, username, password); } catch { /* Portal can still open from login tokens. */ }
  const subscribed = await resolveAccountSubscribed(env, username, { lookup, login });
  if (!subscribed) {
    try { await syncSubscriptionProfile(env, username, null, false); } catch { /* Checkout can continue and payment still records the subscription. */ }
    try { await rememberSubscriptionAccount(env, username, ''); } catch { /* The unpaid account can still continue on the website. */ }
    headers.append('Set-Cookie', pendingSignupCookie(username, request));
    const resume = await unsubscribedCheckoutResume(env, username);
    return new Response(JSON.stringify({ subscribed: false, email: username, ...resume }), { status: 200, headers });
  }
  const vendorSessionUrl = await vendorSessionUrlForTokens(env, username, login.accessToken, login.refreshToken, now);
  const noticeSecure = localWebsiteRequest(request) ? '' : '; Secure';
  headers.append('Set-Cookie', `karstation-notice=signed-in; Path=/; SameSite=Lax; Max-Age=120${noticeSecure}`);
  return new Response(JSON.stringify({
    subscribed: true,
    email: username,
    sessionUrl: vendorSessionUrl,
  }), { status: 200, headers });
}

function handoffCorsHeaders(origin) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    Vary: 'Origin',
  };
}

async function handleSessionHandoffIssue(request, env) {
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const refused = (status, message) => new Response(JSON.stringify({ error: message }), { status, headers });
  const expected = sessionHandoffBrokerKey(env);
  const provided = request.headers.get('X-Session-Handoff-Broker-Key') || '';
  if (!expected || provided !== expected) return refused(403, 'Sign-in was refused.');
  if (!env.DB) return refused(503, 'Sign-in is temporarily unavailable.');
  const raw = await request.text();
  if (raw.length > 20_000) return refused(413, 'Sign-in was refused.');
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return refused(400, 'Sign-in was refused.');
  }
  const accessToken = typeof payload.accessToken === 'string' ? payload.accessToken : '';
  const refreshToken = typeof payload.refreshToken === 'string' ? payload.refreshToken : '';
  const now = Date.now();
  try {
    const sessionUrl = await issueSessionHandoffOnDatabase(env, accessToken, refreshToken, now);
    if (!sessionUrl) return refused(503, 'Sign-in is temporarily unavailable.');
    return new Response(JSON.stringify({ sessionUrl }), { status: 200, headers });
  } catch {
    return refused(503, 'Sign-in is temporarily unavailable.');
  }
}

async function handleSessionHandoff(request, env) {
  const origin = sessionAppOrigin(env);
  if (!origin) return error(request, 503, 'Account sign-in is not configured.\n');
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: handoffCorsHeaders(origin) });
  }
  if (request.method !== 'POST') return error(request, 405, 'This request method is not allowed\n', { Allow: 'POST' });
  const headers = handoffCorsHeaders(origin);
  const refused = (status, message) => new Response(JSON.stringify({ error: message }), { status, headers });
  const requestOrigin = request.headers.get('Origin');
  if (requestOrigin && requestOrigin !== origin) return refused(403, 'Sign-in was refused.');
  if (!env.DB) return refused(503, 'Sign-in is temporarily unavailable.');
  const now = Date.now();
  try {
    if (await rateLimitExceeded(request, env.DB, 'session-handoff', now)) return refused(429, 'Too many sign-in attempts. Wait a minute and try again.');
  } catch {
    return refused(503, 'Sign-in is temporarily unavailable.');
  }
  const raw = await request.text();
  if (raw.length > 256) return refused(413, 'Sign-in was refused.');
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return refused(400, 'Sign-in was refused.');
  }
  const code = typeof payload.handoff === 'string' ? payload.handoff : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return refused(401, 'This sign-in link has expired.');
  try {
    const row = await redeemSessionHandoff(env, code, now);
    if (!row) return refused(401, 'This sign-in link has expired.');
    return new Response(JSON.stringify({ accessToken: row.access_token, refreshToken: row.refresh_token }), { status: 200, headers });
  } catch {
    return refused(503, 'Sign-in is temporarily unavailable.');
  }
}

async function endGoogleSession(request, env) {
  const now = Date.now();
  try {
    const digest = await tokenDigest(env.DB, 'google-session', cookie(request, googleSessionCookie), now);
    if (digest) await env.DB.prepare('DELETE FROM google_sessions WHERE id = ?').bind(digest).run();
  } catch {
    // Signing out still clears the browser cookie when storage is unavailable.
  }
  const headers = new Headers(securityHeaders);
  headers.set('Location', '/');
  headers.set('Cache-Control', 'no-store');
  headers.append('Set-Cookie', setCookie(googleSessionCookie, '', 0));
  headers.append('Set-Cookie', websiteSessionCookieHeader(localWebsiteSessionCookie, '', 0, request));
  headers.append('Set-Cookie', 'karstation-notice=signed-out; Path=/; Secure; SameSite=Lax; Max-Age=120');
  return new Response(null, { status: 303, headers });
}

async function handleGoogleSignIn(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return error(request, 405, 'This request method is not allowed\n', { Allow: 'GET, HEAD' });
  }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...securityHeaders, 'Cache-Control': 'no-store' } });
  if (!env.DB) return error(request, 503, 'Google sign-in is temporarily unavailable\n');
  try {
    if (url.pathname === '/api/auth/signout') return await endGoogleSession(request, env);
    if (url.pathname === '/api/auth/google/callback') return await finishGoogleSignIn(request, env, url);
    return await beginGoogleSignIn(request, env, url);
  } catch {
    return error(request, 503, 'Google sign-in is temporarily unavailable\n');
  }
}
