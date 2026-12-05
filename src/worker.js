// Plot Tax Worker entry: static assets + JSON API in front of the Directory
// and Room Durable Objects. All authoritative state lives in the DOs; this
// layer only authenticates origins, throttles host-room creation, orchestrates
// the create handshake (directory slot -> room init), and forwards sessions.

import { Room } from './room.js';
import { Directory, roomLimitError } from './directory.js';
import {
  ApiError,
  clientIp,
  json,
  makeThrottle,
  newCode,
  originAllowed,
  readJsonBody,
  secretEquals,
  validCode,
} from './util.js';

import { validArtStyle } from './art-styles.js';
export { Room, Directory };

const createThrottle = makeThrottle(); // host-password attempts, per client IP
const ROOM_RE = /^\/api\/rooms\/([^/]+)(?:\/(host|join|action|checkout|live|qr|design))?$/;

export default {
  async fetch(req, env, ctx) {
    try {
      const url = new URL(req.url);
      if (!url.pathname.startsWith('/api/')) {
        if (!env.ASSETS) throw new ApiError(404, 'not found');
        return env.ASSETS.fetch(req);
      }
      if (req.method === 'POST' && url.pathname === '/api/rooms') return await createRoom(req, env);
      if (req.method === 'POST' && url.pathname === '/api/stripe/webhook') return await stripeWebhook(req, env);

      const m = ROOM_RE.exec(url.pathname);
      if (!m) throw new ApiError(404, 'not found');
      const code = m[1].toUpperCase();
      if (!validCode(code)) throw new ApiError(404, 'no such room');
      const sub = m[2];

      if (sub === undefined && req.method === 'GET') return await toRoom(env, code, '/state', req);
      if (sub === 'host' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/host', req);
      }
      if (sub === 'join' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/join', req);
      }
      if (sub === 'action' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/action', req);
      }
      if (sub === 'checkout' && req.method === 'POST') {
        requireAllowedOrigin(req);
        return await toRoom(env, code, '/checkout', req);
      }
      if (sub === 'qr' && req.method === 'GET') return await toRoom(env, code, '/qr', req);
      if (sub === 'design' && req.method === 'GET') return await toRoom(env, code, '/design', req);
      if (sub === 'live' && req.method === 'GET' && req.headers.get('upgrade') === 'websocket') {
        requireAllowedOrigin(req);
        // Forward the original request so the platform can hand the WebSocket
        // upgrade to the Room DO (hibernating sockets).
        return await env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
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
  const body = await readJsonBody(req);
  if (!env.HOST_PASSWORD) throw new ApiError(500, 'server misconfigured: HOST_PASSWORD secret missing');
  const limit = createThrottle(clientIp(req));
  if (limit.blocked) throw new ApiError(429, 'too many incorrect attempts; try again in a few minutes');
  if (!(await secretEquals(body.password ?? '', env.HOST_PASSWORD))) {
    limit.fail();
    throw new ApiError(401, 'incorrect host password');
  }
  if (!validArtStyle(body.artStyle)) throw new ApiError(400, 'choose a valid art style');
  limit.clear();

  // Reserve one of the five global slots, then init the room inside its DO.
  let admitted = null;
  for (let attempt = 0; attempt < 5 && !admitted; attempt++) {
    const code = newCode();
    const res = await directory(env).fetch(jsonRequest('https://directory/create', { code }));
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
      { password: body.password, code: admitted, characterCount: body.characterCount, plot: body.plot, artStyle: body.artStyle },
      { 'x-plot-tax-origin': new URL(req.url).origin, 'cf-connecting-ip': clientIp(req) },
    ),
  );
  if (!init.ok) {
    // Never leak a directory slot when the room failed to initialize.
    await directory(env).fetch(jsonRequest('https://directory/close', { code: admitted }));
    const j = await init.json().catch(() => ({}));
    throw new ApiError(init.status, j.error ?? 'room could not be created');
  }
  return init; // {code, state} + host session cookie, straight from the Room DO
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

async function toRoom(env, code, path, req) {
  const headers = {
    cookie: req.headers.get('cookie') ?? '',
    'x-plot-tax-origin': new URL(req.url).origin,
    'cf-connecting-ip': clientIp(req),
  };
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();
  return room(env, code).fetch(new Request(`https://room${path}`, init));
}

async function stripeWebhook(req, env) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new ApiError(503, 'payment webhook is not configured');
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
  if (event.type !== 'checkout.session.completed') return json(200, { received: true });
  const session = event.data?.object;
  const code = session?.metadata?.room;
  if (session?.payment_status !== 'paid' || session?.mode !== 'payment' || !validCode(code) || session?.metadata?.credits !== '10' || !/^cs_[\w]+$/.test(session.id)) throw new ApiError(400, 'invalid completed checkout');
  const response = await room(env, code).fetch(new Request('https://room/payment', {
    method: 'POST',
    body: JSON.stringify({ sessionId: session.id, participantId: session.metadata.participant, credits: 10 }),
  }));
  if (!response.ok) throw new ApiError(response.status, 'credit fulfillment failed');
  return json(200, { received: true });
}
