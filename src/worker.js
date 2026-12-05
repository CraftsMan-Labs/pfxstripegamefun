// ToBeHeroX Worker entry: static assets and the JSON API. Directory owns accounts
// and room admission; Room owns each game's state. Only this Worker forwards
// validated account identities to rooms.

import { Room } from './room.js';
import { Directory, roomLimitError } from './directory.js';
import {
  ACCOUNT_COOKIE,
  ApiError,
  clientIp,
  json,
  newCode,
  originAllowed,
  parseCookies,
  readJsonBody,
  validCode,
} from './util.js';

import { validArtStyle } from './art-styles.js';
export { Room, Directory };


const ROOM_RE = /^\/api\/rooms\/([^/]+)(?:\/(join|action|checkout|offer|purchase|live|qr|design|comic))?$/;
export default {
  async fetch(req, env, ctx) {
    try {
      const url = new URL(req.url);
      if (!url.pathname.startsWith('/api/')) {
        if (!env.ASSETS) throw new ApiError(404, 'not found');
        return env.ASSETS.fetch(req);
      }
      if (/^\/api\/auth\/(register|login|me|logout)$/.test(url.pathname)) return await authRoute(req, env, url);
      if (req.method === 'POST' && url.pathname === '/api/rooms') return await createRoom(req, env);
      if (req.method === 'POST' && url.pathname === '/api/stripe/webhook') return await stripeWebhook(req, env);

      const m = ROOM_RE.exec(url.pathname);
      if (!m) throw new ApiError(404, 'not found');
      const code = m[1].toUpperCase();
      if (!validCode(code)) throw new ApiError(404, 'no such room');
      const sub = m[2];

      const user = await requireAccount(req, env);
      if (sub === undefined && req.method === 'GET') return await toRoom(env, code, '/state', req, user);
      if (sub === 'join' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/join', req, user);
      }
      if (sub === 'action' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/action', req, user);
      }
      if (sub === 'offer' && req.method === 'GET') return await toRoom(env, code, '/offer', req, user);
      if (sub === 'checkout' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/checkout', req, user);
      }
      if (sub === 'purchase' && req.method === 'GET') return await toRoom(env, code, '/purchase', req, user);
      if (sub === 'qr' && req.method === 'GET') return await toRoom(env, code, '/qr', req, user);
      if (sub === 'design' && req.method === 'GET') return await toRoom(env, code, '/design', req, user);
      if (sub === 'comic' && req.method === 'GET') return await toRoom(env, code, '/comic', req, user);
      if (sub === 'live' && req.method === 'GET' && req.headers.get('upgrade') === 'websocket') {
        requireAllowedOrigin(req);
        // Preserve upgrade headers while replacing all client-supplied identity.
        const headers = new Headers(req.headers);
        headers.delete('cookie');
        headers.set('x-plot-tax-account-id', user.id);
        return await env.ROOM.get(env.ROOM.idFromName(code)).fetch(new Request(req, { headers }));
      }
      throw new ApiError(404, 'not found');
    } catch (err) {
      if (err instanceof ApiError) return json(err.status, { error: err.message });
      console.error('plot-tax worker error:', err?.stack ?? err); // never log cookies/passwords
      return json(500, { error: 'internal error' });
    }
  },
};

function requireAllowedOrigin(req) {
  if (!originAllowed(req)) throw new ApiError(403, 'cross-origin request rejected');
}

async function createRoom(req, env) {
  requireAllowedOrigin(req);
  const user = await requireAccount(req, env);
  const body = await readJsonBody(req);
  if (!validArtStyle(body.artStyle)) throw new ApiError(400, 'choose a valid art style');

  // Reserve one of the five global slots, then init the room inside its DO.
  let admitted = null;
  for (let attempt = 0; attempt < 5 && !admitted; attempt++) {
    const code = newCode();
    const res = await directory(env).fetch(jsonRequest('https://directory/create', { code, accountId: user.id }));
    if (res.status === 200) {
      admitted = code;
      break;
    }
    const j = await res.json().catch(() => ({}));
    if (!j.retry) throw new ApiError(res.status, j.error ?? roomLimitError()); // cap reached, not a collision
  }
  if (!admitted) throw new ApiError(409, roomLimitError());

  const init = await room(env, admitted).fetch(
    jsonRequest(
      'https://room/init',
      { code: admitted, characterCount: body.characterCount, plot: body.plot, artStyle: body.artStyle },
      { 'x-plot-tax-account-id': user.id },
    ),
  );
  if (!init.ok) {
    // Never leak a directory slot when the room failed to initialize.
    await directory(env).fetch(jsonRequest('https://directory/close', { code: admitted, accountId: user.id }));
    const j = await init.json().catch(() => ({}));
    throw new ApiError(init.status, j.error ?? 'room could not be created');
  }
  return init; // {code, state}; the account cookie is the sole session.
}

function directory(env) {
  if (!env.DIRECTORY) throw new ApiError(500, 'server misconfigured: DIRECTORY binding missing');
  return env.DIRECTORY.get(env.DIRECTORY.idFromName('directory'));
}
function room(env, code) {
  if (!env.ROOM) throw new ApiError(500, 'server misconfigured: ROOM binding missing');
  return env.ROOM.get(env.ROOM.idFromName(code));
}

function jsonRequest(url, obj, headers = {}) {
  return new Request(url, { method: 'POST', body: JSON.stringify(obj), headers });
}

async function toRoom(env, code, path, req, user) {
  const headers = {
    'x-plot-tax-account-id': user.id,
    'x-plot-tax-origin': new URL(req.url).origin,
  };
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();
  return room(env, code).fetch(new Request(`https://room${path}${new URL(req.url).search}`, init));
}

async function authRoute(req, env, url) {
  if (req.method === 'POST') requireAllowedOrigin(req);
  const headers = { cookie: req.headers.get('cookie') ?? '', 'cf-connecting-ip': clientIp(req) };
  const init = { method: req.method, headers };
  if (req.method === 'POST') init.body = await req.arrayBuffer();
  return directory(env).fetch(new Request(`${url.origin}${url.pathname.replace('/api', '')}`, init));
}

async function requireAccount(req, env) {
  const token = parseCookies(req)[ACCOUNT_COOKIE];
  if (!token) throw new ApiError(401, 'sign in first');
  const res = await directory(env).fetch(new Request('https://directory/auth/session', { headers: { cookie: `${ACCOUNT_COOKIE}=${encodeURIComponent(token)}` } }));
  if (!res.ok) throw new ApiError(401, 'sign in first');
  return (await res.json()).user;
}

async function stripeGet(env, path) {
  if (!env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) throw new ApiError(503, 'test-mode payments are not configured');
  let response;
  try {
    response = await (env.__stripeFetch ?? fetch)(`https://api.stripe.com/v1/${path}`, {
      headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
    });
  } catch { throw new ApiError(502, 'payment provider unavailable'); }
  if (!response.ok) throw new ApiError(502, 'payment provider unavailable');
  try { return await response.json(); }
  catch { throw new ApiError(502, 'invalid payment provider response'); }
}

async function stripeWebhook(req, env) {
  if (!env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_') || !env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) {
    throw new ApiError(503, 'test-mode payment webhook is not configured');
  }
  const signature = req.headers.get('stripe-signature') ?? '';
  const timestamp = Number(/(?:^|,)t=(\d+)/.exec(signature)?.[1]);
  const hashes = [...signature.matchAll(/(?:^|,)v1=([a-f0-9]{64})/g)].map(m => m[1]);
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300 || !hashes.length) throw new ApiError(400, 'invalid payment signature');
  const body = await req.text();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`)));
  const expected = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  if (!hashes.some(h => { let diff = 0; for (let i = 0; i < 64; i++) diff |= h.charCodeAt(i) ^ expected.charCodeAt(i); return diff === 0; })) throw new ApiError(400, 'invalid payment signature');
  let event;
  try { event = JSON.parse(body); } catch { throw new ApiError(400, 'invalid payment event'); }
  if (!event || typeof event !== 'object') throw new ApiError(400, 'invalid payment event');
  if (event.type?.startsWith('charge.dispute.')) {
    throw new ApiError(501, 'payment dispute requires manual review; no automatic settlement');
  }
  const sessionEvents = ['checkout.session.completed', 'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed', 'checkout.session.expired'];
  if (!sessionEvents.includes(event.type) && event.type !== 'charge.refunded') return json(200, { received: true });
  if (event.livemode !== false || event.data?.object?.livemode !== false) throw new ApiError(400, 'test-mode events only');

  let sessionId = event.data.object.id;
  let refunded = false;
  if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    if (!/^pi_[\w]+$/.test(charge.payment_intent) || !charge.refunded ||
        !Number.isSafeInteger(charge.amount) || charge.amount <= 0 || charge.amount_refunded !== charge.amount) {
      return json(200, { received: true }); // Partial refunds do not revoke a full Miracle.
    }
    refunded = true;
    const listing = await stripeGet(env, `checkout/sessions?${new URLSearchParams({ payment_intent: charge.payment_intent, limit: '2' })}`);
    if (listing.data?.length !== 1 || listing.has_more) throw new ApiError(409, 'refund needs a unique checkout session');
    sessionId = listing.data[0].id;
  }
  if (!/^cs_test_[\w]+$/.test(sessionId)) throw new ApiError(400, 'invalid test checkout session');
  const session = await stripeGet(env, `checkout/sessions/${encodeURIComponent(sessionId)}?${new URLSearchParams({ 'expand[]': 'line_items.data.price' })}`);
  if (session.id !== sessionId || session.livemode !== false ||
      (event.type !== 'charge.refunded' && event.data.object.metadata?.room !== session.metadata?.room) ||
      (event.type !== 'charge.refunded' && event.data.object.metadata?.participant !== session.metadata?.participant) ||
      (event.type === 'charge.refunded' && (event.data.object.payment_intent !== session.payment_intent ||
        event.data.object.currency !== session.currency || event.data.object.amount !== session.amount_total))) {
    throw new ApiError(400, 'checkout event does not match Stripe session');
  }
  const code = session.metadata?.room;
  if (!validCode(code)) throw new ApiError(400, 'invalid checkout room');
  const response = await room(env, code).fetch(new Request('https://room/payment', {
    method: 'POST', body: JSON.stringify({ session, eventType: event.type, refunded }),
  }));
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new ApiError(response.status, error.error ?? 'Miracle fulfillment failed');
  }
  return json(200, { received: true });
}
