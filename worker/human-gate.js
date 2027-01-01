const unlockPath = '/unlock';
const sessionCookie = '__Host-karstation-access';
const challengeCookie = '__Host-karstation-challenge';
const minute = 60_000;
const day = 24 * 60 * minute;
const challengeSeconds = 5 * 60;
const sessionSeconds = 60 * 60;
const checkpointSeconds = 60;
const requestsPerMinute = 20;
const unknownIpRequestsPerMinute = 120;
const maxUnlockBodyBytes = 1024;
const alignmentTolerance = 3;
const publicPaths = new Set(['/contact/', '/contact']);
const checkpointScopes = new Set(['privacy', 'terms']);
const accessTokenPattern = /^(\d{1,8})\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const encoder = new TextEncoder();
const sinhalaLock = {
  title: 'KARSTATION වෙත පිවිසෙන්න',
  instructions: 'ස්ලයිඩරයේ හැඬලය රන් පැහැති ඊතලයට හරියටම යටින් තබන්න. පිහිටීම තරමක් වෙනස් කිරීමට යතුරුපුවරුවේ ඊතල යතුරු භාවිත කළ හැකිය. කොටුව සලකුණු කර «පිවිසෙන්න» ඔබන්න.',
  slider: 'පිහිටීම සකසන ස්ලයිඩරය',
  image: 'රන් පැහැති ඊතලය ඉලක්කය පෙන්වයි. රූපයේ නිල් රවුමක් සහ දම් පැහැති දියමන්ති හැඩයක් ද ඇත. ඊතලය නොපෙනේ නම් පහත සහාය සබැඳිය භාවිත කරන්න.',
  unlock: 'පිවිසෙන්න',
  confirmHuman: 'මෙම පරීක්ෂාව මා විසින්ම සම්පූර්ණ කරන බව තහවුරු කරමි.',
  retry: 'ස්ලයිඩරයේ පිහිටීම නිවැරදි නැත, නැතහොත් පරීක්ෂාව සඳහා දුන් කාලය අවසන් වී ඇත. පහත නව පරීක්ෂාව සම්පූර්ණ කරන්න.',
  expires: 'මෙම පරීක්ෂාව සම්පූර්ණ කිරීමට මිනිත්තු පහක් ඇත.',
  fresh: 'නව පරීක්ෂාවක් ආරම්භ කරන්න',
  privacy: 'පෞද්ගලිකත්ව ප්‍රකාශය විවෘත කරන්න',
  terms: 'නියම සහ කොන්දේසි විවෘත කරන්න',
  retryButton: 'නැවත උත්සාහ කරන්න',
  invalid: 'පිවිසුම් පරීක්ෂාව නැවත විවෘත කර උත්සාහ කරන්න.',
  encoding: 'පිවිසුම් පරීක්ෂාව නැවත විවෘත කර පෝරමය යළි යවන්න.',
  incomplete: 'පිවිසුම් පරීක්ෂාවේ සියලු විස්තර ලැබී නැත. නැවත උත්සාහ කරන්න.',
  tooLarge: 'පිවිසුම් ඉල්ලීමේ ප්‍රමාණය සීමාව ඉක්මවා ඇත. පරීක්ෂාව නැවත ආරම්භ කරන්න.',
  confirmation: 'ඉදිරියට යාමට පෙර තහවුරු කිරීමේ කොටුව සලකුණු කරන්න.',
  direct: 'මෙම පිටුව ඔබේ බ්‍රව්සරයෙන් කෙළින්ම විවෘත කරන්න.',
  unavailable: 'පිවිසුම් පරීක්ෂාව තාවකාලිකව ලබා ගත නොහැක. නැවත උත්සාහ කරන්න හෝ සහාය ලබා ගන්න.',
  rateLimit: 'කෙටි කාලයක් තුළ වැඩි වාර ගණනක් උත්සාහ කර ඇත. මිනිත්තුවක් රැඳී සිට නව පරීක්ෂාවක් ආරම්භ කරන්න.',
};

const englishLock = {
  title: 'Unlock KARSTATION',
  retryButton: 'Try again',
  invalid: 'Reopen the access check and try again.',
  encoding: 'Reopen the access check and submit the form again.',
  incomplete: 'We did not receive the complete access check. Please try again.',
  tooLarge: 'The request exceeds the size limit. Start a new access check.',
  confirmation: 'Select the confirmation checkbox before continuing.',
  direct: 'Open this page directly in your browser.',
  unavailable: 'The access check is temporarily unavailable. Try again or contact support.',
  rateLimit: 'Too many attempts. Wait up to a minute, then start a new access check.',
};

function unlockLanguage(request, url = new URL(request.url)) {
  const englishLocale = regionalEnglishLocale(countryFor(request));
  return englishLocale || (url.searchParams.get('lockLanguage') === 'si' ? 'si' : 'en-GB');
}

function gateError(request, headers, status, message, { retry = false, extraHeaders } = {}) {
  const lang = unlockLanguage(request);
  const copy = lang === 'si' ? sinhalaLock : englishLock;
  const action = retry ? `<a class="primary" href="${lang === 'si' ? '/?lockLanguage=si' : '/'}">${copy.retryButton}</a>` : '';
  return gatePage(request, headers, status, `<p>${copy[message]}</p>${action}`, extraHeaders, { title: copy.title, lang });
}

function checkpointFor(url) {
  switch (url.pathname) {
    case '/privacy': case '/privacy/': return ['privacy', 'Open the Privacy Statement'];
    case '/terms': case '/terms/': return ['terms', 'Open the Terms and Conditions'];
    default: return null;
  }
}

function cookie(request, name) {
  return request.headers.get('Cookie')?.split(';').map(v => v.trim())
    .find(v => v.startsWith(name + '='))?.slice(name.length + 1) ?? '';
}

function setCookie(name, value, seconds) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
}

function challengeCookieFor(scope) {
  return scope ? `${challengeCookie}-${scope}` : challengeCookie;
}

async function hmac(key, message) {
  const signingKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', signingKey, encoder.encode(message));
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function tokenDigest(db, purpose, token, now) {
  const match = accessTokenPattern.exec(token);
  if (!match) return null;
  const epoch = Number(match[1]);
  const currentEpoch = Math.floor(now / day);
  if (epoch < currentEpoch - 1 || epoch > currentEpoch) return null;
  const { pepper } = await db.prepare('SELECT pepper FROM human_settings WHERE id = 1').first();
  const key = await hmac(encoder.encode(pepper), `karstation:access-key:v1:${purpose}:${epoch}`);
  return hex(await hmac(key, token));
}

async function createToken(db, purpose, now) {
  const token = `${Math.floor(now / day)}.${crypto.randomUUID()}`;
  return { token, digest: await tokenDigest(db, purpose, token, now) };
}

function escapeHtml(value) {
  return value.replace(/[&"'<>]/g, ch => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' })[ch]);
}

function pngChunk(type, data) {
  const buffer = new Uint8Array(data.length + 12);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, data.length);
  buffer.set(encoder.encode(type), 4);
  buffer.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of buffer.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(buffer.length - 4, crc ^ 0xffffffff);
  return buffer;
}

async function sliderImage(target) {
  const width = 320, height = 74;
  const stride = width * 3 + 1;
  const pixels = new Uint8Array(height * stride);
  const thumbRadius = 13;
  const travel = (width - 2 * thumbRadius) / 100;
  const markerAt = position => Math.round(thumbRadius + position * travel);
  const anchor = markerAt(target);
  const zoneRadius = Math.round(alignmentTolerance * travel);
  const random = crypto.getRandomValues(new Uint8Array(4));
  let options = Array.from({ length: 77 }, (_, index) => index + 12)
    .filter(position => Math.abs(position - target) >= 17);
  const circlePosition = options[random[2] % options.length];
  options = options.filter(position => Math.abs(position - circlePosition) >= 17);
  const circleAnchor = markerAt(circlePosition);
  const diamondAnchor = markerAt(options[random[3] % options.length]);
  const goldColour = [255, 225, 129];
  const circleColour = [100, 224, 245];
  const diamondColour = [220, 171, 248];
  for (let y = 0; y < height; y++) {
    const dy = Math.abs(y - 37);
    for (let x = 0; x < width; x++) {
      const index = y * stride + 1 + x * 3;
      const distance = Math.abs(x - anchor);
      const zone = y >= 10 && y <= 55 && distance <= zoneRadius;
      const arrow = y >= 56 && y <= 68 && distance <= 68 - y;
      const centre = y >= 20 && y <= 44 && distance <= 1;
      const circle = (x - circleAnchor) ** 2 + dy ** 2 <= 13 ** 2;
      const diamond = Math.abs(x - diamondAnchor) + dy <= 16;
      if ((zone && !centre) || arrow || circle || diamond) {
        pixels.set(circle ? circleColour : diamond ? diamondColour : goldColour, index);
      } else {
        const texture = Math.round(13 * Math.sin((x + y * 2 + random[0]) / 20) + 10 * Math.sin((x * 2 - y + random[1]) / 16));
        pixels[index] = 36 + texture;
        pixels[index + 1] = 68 + texture;
        pixels[index + 2] = 115 + texture;
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stream = new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const png = [new Uint8Array([137,80,78,71,13,10,26,10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', new Uint8Array())];
  let bytes = '';
  for (const chunk of png) bytes += String.fromCharCode(...chunk);
  return btoa(bytes);
}

function attributeValue(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sitePreview(destination, request) {
  try {
    const entry = publicFiles.get(new URL(destination, request.url).pathname);
    if (!entry?.type.startsWith('text/html')) return '';
    const html = new TextDecoder().decode(decode(entry.content));
    const styles = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/gi)]
      .map(match => match[0])
      .filter(tag => /href="\/assets\/[^"]+\.css"/.test(tag))
      .join('');
    const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? '';
    const previewBody = body
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<form\b/gi, '<div')
      .replace(/<\/form>/gi, '</div>')
      .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
    const srcdoc = `<!doctype html><html data-theme="light"><head><meta charset="utf-8">${styles}</head><body>${previewBody}</body></html>`;
    return `<iframe class="site-preview" tabindex="-1" inert aria-hidden="true" sandbox="allow-same-origin" srcdoc="${attributeValue(srcdoc)}"></iframe>`;
  } catch {
    return '';
  }
}

function gatePage(request, extraHeaders, status, content, initHeaders, { title = englishLock.title, lang = unlockLanguage(request), preview = '' } = {}) {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'private, no-store');
  // Native form submissions need a real Origin for the same-origin check.
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('Content-Security-Policy', `default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self' 'sha384-${unlockStyleHash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  for (const [name, value] of initHeaders ?? []) headers.append(name, value);
  const sinhala = lang === 'si';
  return new Response(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title}</title><style>${unlockStyle}</style></head><body>${preview}<main>
  <h1>${title}</h1>${content}
  <nav aria-label="${sinhala ? 'සහාය සහ නීතිමය තොරතුරු' : 'Help and legal'}"><a href="/contact/?type=support">${sinhala ? 'පිවිසීමට සහාය' : 'Help with access'}</a><a href="/privacy/${sinhala ? "?lockLanguage=si" : ""}">${sinhala ? 'පෞද්ගලිකත්වය' : 'Privacy'}</a><a href="/terms/${sinhala ? "?lockLanguage=si" : ""}">${sinhala ? 'කොන්දේසි' : 'Terms'}</a></nav></main></body></html>`, { status, headers });
}

function rateLimitClientIdentity(request) {
  const cfAddress = request.headers.get('CF-Connecting-IP');
  if (cfAddress && /^[0-9a-f.:]{3,45}$/i.test(cfAddress)) return cfAddress;
  const forwarded = request.headers.get('X-Forwarded-For') || '';
  const firstHop = forwarded.split(',')[0]?.trim() || '';
  if (/^[0-9a-f.:]{3,45}$/i.test(firstHop)) return firstHop;
  return 'unknown';
}

async function rateLimitExceeded(request, db, scope, now) {
  const identity = rateLimitClientIdentity(request);
  const limit = identity === 'unknown' ? unknownIpRequestsPerMinute : requestsPerMinute;
  const { pepper } = await db.prepare('SELECT pepper FROM human_settings WHERE id = 1').first();
  const id = hex(await hmac(encoder.encode(pepper), `karstation:rate:v1:${scope}:${Math.floor(now / minute)}:${identity}`));
  const rate = await db.prepare('INSERT INTO human_limits (id, count, expires) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count')
    .bind(id, now + 2 * minute, limit).first();
  return !rate;
}

function rateLimited(request, headers, now) {
  const retrySeconds = Math.ceil((minute - now % minute) / 1000);
  return gateError(request, headers, 429, 'rateLimit', { retry: true, extraHeaders: [['Retry-After', String(retrySeconds)]] });
}

async function issueChallenge(request, db, headers, destination, notice, now) {
  if (await rateLimitExceeded(request, db, 'issue', now)) {
    return rateLimited(request, headers, now);
  }
  const destinationUrl = new URL(destination, request.url);
  const checkpoint = checkpointFor(destinationUrl);
  const scope = checkpoint?.[0] ?? '';
  const regionalLocale = regionalEnglishLocale(countryFor(request));
  const lang = unlockLanguage(request, destinationUrl);
  const sinhala = lang === 'si';
  const languageLink = new URL(destinationUrl);
  languageLink.searchParams.set('lockLanguage', sinhala ? 'en' : 'si');
  const copy = sinhala ? sinhalaLock : null;
  const { token, digest } = await createToken(db, `challenge:${scope}`, now);
  const random = crypto.getRandomValues(new Uint32Array(1))[0];
  const target = 12 + 76 * (random / 2 ** 32);
  const start = target < 50 ? 100 : 0;
  await db.prepare('INSERT INTO human_challenges (id, target, destination, expires) VALUES (?, ?, ?, ?)').bind(digest, target, destination, now + challengeSeconds * 1000).run();
  if (crypto.getRandomValues(new Uint8Array(1))[0] < 16) {
    await db.batch([
      db.prepare('DELETE FROM human_challenges WHERE expires < ?').bind(now),
      db.prepare('DELETE FROM human_sessions WHERE expires < ?').bind(now),
      db.prepare('DELETE FROM human_limits WHERE expires < ?').bind(now),
      db.prepare('DELETE FROM human_checkpoint_grants WHERE expires < ?').bind(now),
    ]);
  }
  const image = await sliderImage(target);
  const message = notice ? `<p role="alert">${copy?.retry ?? 'The slider was out of position or the check expired. Complete the new check below.'}</p>` : '';
  return gatePage(request, headers, 200, `${message}
  ${regionalLocale ? '' : `<p><a class="language-switch" href="${escapeHtml(languageLink.pathname + languageLink.search)}" lang="${sinhala ? 'en' : 'si'}" hreflang="${sinhala ? 'en' : 'si'}">${sinhala ? 'English' : 'සිංහල'}</a></p>`}
  ${checkpoint ? `<p><strong>${copy?.[scope] ?? checkpoint[1]}</strong></p>` : ''}
  <p id="instructions">${copy?.instructions ?? `${regionalLocale === 'en-US' ? 'Center' : 'Centre'} the slider handle directly below the gold arrow. Use the arrow keys if you need to adjust it. Check the box, then select Unlock.`}</p>
  <form method="post" action="${unlockPath}${sinhala ? '?lockLanguage=si' : ''}">
    <label for="position">${copy?.slider ?? 'Alignment slider'}</label>
    <img class="marker" src="data:image/png;base64,${image}" width="320" height="74" alt="${copy?.image ?? 'A gold downward arrow, a blue circle and a purple diamond. If you cannot see the target, use Help with access below.'}">
    <input id="position" name="position" type="range" min="0" max="100" step="0.1" value="${start}" aria-describedby="instructions">
    <input type="hidden" name="challenge" value="${escapeHtml(token)}">
    <input type="hidden" name="scope" value="${scope}">
    <label class="human-confirmation"><input type="checkbox" name="confirmHuman" value="yes" required>
      ${copy?.confirmHuman ?? 'I confirm that I’m a person'}
    </label>
    <button type="submit">${copy?.unlock ?? 'Unlock'}</button>
  </form>
  <p>${copy?.expires ?? 'You have five minutes to complete this check.'} <a href="${escapeHtml(destination)}">${copy?.fresh ?? 'Start a new check'}</a></p>`,
  [['Set-Cookie', setCookie(challengeCookieFor(scope), token, challengeSeconds)]], { title: copy?.title, lang, preview: sitePreview(destination, request) });
}

async function resolveChallenge(request, db, headers, now) {
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  const mediaType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if ((fetchSite !== null && fetchSite !== 'same-origin') ||
      request.headers.get('Origin') !== new URL(request.url).origin ||
      mediaType !== 'application/x-www-form-urlencoded') {
    return gateError(request, headers, 403, 'invalid', { retry: true });
  }
  const contentEncoding = request.headers.get('Content-Encoding');
  if (contentEncoding !== null && contentEncoding.trim().toLowerCase() !== 'identity') {
    return gateError(request, headers, 415, 'encoding');
  }
  const length = request.headers.get('Content-Length');
  if (length !== null && !/^[0-9]+$/.test(length)) {
    return gateError(request, headers, 400, 'incomplete');
  }
  if (length !== null && Number(length) > maxUnlockBodyBytes) {
    return gateError(request, headers, 413, 'tooLarge');
  }
  if (await rateLimitExceeded(request, db, 'verify', now)) {
    return rateLimited(request, headers, now);
  }
  const reader = request.body?.getReader();
  if (!reader) return gateError(request, headers, 400, 'incomplete');
  const bytes = new Uint8Array(maxUnlockBodyBytes);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxUnlockBodyBytes) {
        // Do not make the rejection depend on the sender closing the stream.
        void reader.cancel().catch(() => {});
        return gateError(request, headers, 413, 'tooLarge');
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } catch {
    return gateError(request, headers, 400, 'incomplete');
  } finally {
    reader.releaseLock();
  }
  const form = new URLSearchParams(new TextDecoder().decode(bytes.subarray(0, size)));
  if (form.get('confirmHuman') !== 'yes') {
    return gateError(request, headers, 400, 'confirmation');
  }
  if (form.size !== 4 || !['challenge', 'scope', 'position', 'confirmHuman'].every(field => form.has(field))) {
    return gateError(request, headers, 400, 'invalid', { retry: true });
  }
  const token = form.get('challenge') ?? '';
  const scope = form.get('scope') ?? '';
  const position = form.get('position') ?? '';
  if ((scope && !checkpointScopes.has(scope)) || !accessTokenPattern.test(token) ||
      token !== cookie(request, challengeCookieFor(scope)) ||
      !/^(?:[0-9]{1,2}(?:\.[0-9]{1,3})?|100(?:\.0{1,3})?)$/.test(position)) {
    return gateError(request, headers, 400, 'invalid', { retry: true });
  }
  const digest = await tokenDigest(db, `challenge:${scope}`, token, now);
  const challenge = digest && await db.prepare('DELETE FROM human_challenges WHERE id = ? RETURNING target, destination, expires').bind(digest).first();
  if (!challenge || challenge.expires <= now || Math.abs(Number(position) - challenge.target) > alignmentTolerance) {
    const retryDestination = unlockLanguage(request) === 'si' ? '/?lockLanguage=si' : '/';
    return issueChallenge(request, db, headers, challenge?.destination ?? retryDestination, true, now);
  }
  const checkpoint = checkpointFor(new URL(challenge.destination, request.url));
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'private, no-store');
  responseHeaders.set('Location', challenge.destination);
  if (checkpoint) {
    const { token: grant, digest } = await createToken(db, `grant:${checkpoint[0]}`, now);
    await db.prepare('INSERT INTO human_checkpoint_grants (id, destination, expires) VALUES (?, ?, ?)')
      .bind(digest, challenge.destination, now + checkpointSeconds * 1000).run();
    responseHeaders.append('Set-Cookie', setCookie(`__Host-karstation-${checkpoint[0]}`, grant, checkpointSeconds));
  } else {
    const { token: session, digest } = await createToken(db, 'session', now);
    await db.prepare('INSERT INTO human_sessions (id, expires) VALUES (?, ?)').bind(digest, now + sessionSeconds * 1000).run();
    responseHeaders.append('Set-Cookie', setCookie(sessionCookie, session, sessionSeconds));
  }
  responseHeaders.append('Set-Cookie', setCookie(challengeCookieFor(scope), '', 0));
  return new Response(null, { status: 303, headers: responseHeaders });
}

async function enforceHumanGate(request, env, url, route, headers) {
  const checkingChallenge = url.pathname === unlockPath && request.method === 'POST';
  const protectedPage = route?.type.startsWith('text/html') && !publicPaths.has(url.pathname) && request.method === 'GET';
  if (!checkingChallenge && !protectedPage) return null;
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  const fetchMode = request.headers.get('Sec-Fetch-Mode');
  const fetchDestination = request.headers.get('Sec-Fetch-Dest');
  // A top-level navigation from another site can still open a protected page.
  if (protectedPage && (fetchSite === 'cross-site' || fetchSite === 'same-site') &&
      ((fetchMode !== null && fetchMode !== 'navigate') ||
        (fetchDestination !== null && fetchDestination !== 'document'))) {
    return gateError(request, headers, 403, 'direct');
  }
  if (!env.DB) return gateError(request, headers, 503, 'unavailable');
  try {
    const now = Date.now();
    if (checkingChallenge) return await resolveChallenge(request, env.DB, headers, now);
    const destination = url.pathname + url.search;
    const checkpoint = checkpointFor(url);
    if (checkpoint) {
      const digest = await tokenDigest(env.DB, `grant:${checkpoint[0]}`, cookie(request, `__Host-karstation-${checkpoint[0]}`), now);
      if (digest && await env.DB.prepare('DELETE FROM human_checkpoint_grants WHERE id = ? AND destination = ? AND expires > ? RETURNING id')
        .bind(digest, destination, now).first()) return null;
      return await issueChallenge(request, env.DB, headers, destination, false, now);
    }
    const digest = await tokenDigest(env.DB, 'session', cookie(request, sessionCookie), now);
    if (digest && await env.DB.prepare('SELECT id FROM human_sessions WHERE id = ? AND expires > ?').bind(digest, now).first()) return null;
    return await issueChallenge(request, env.DB, headers, destination, false, now);
  } catch {
    return gateError(request, headers, 503, 'unavailable');
  }
}
