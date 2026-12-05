// Shared helpers: crypto, cookies, responses, throttling. No platform-specific imports.


export const MAX_ROOMS = 5; // open rooms, enforced by Directory DO
export const MAX_SEATS = 15; // incl. host, enforced by Room DO

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I/O/0/1 ambiguity

export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export function validCode(code) {
  return typeof code === 'string' && new RegExp(`^[${CODE_ALPHABET}]{5}$`).test(code);
}

export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function newParticipantId() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return 'p_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Compare secrets by fixed-length SHA-256 digests with a no-early-exit XOR
// loop (no reliance on crypto.timingSafeEqual availability).
export async function secretEquals(candidate, secret) {
  if (typeof candidate !== 'string' || typeof secret !== 'string') return false;
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(candidate)));
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookieName(code) {
  return `pt_session_${code}`;
}

// One cookie per room so several room sessions coexist in one browser.
export function sessionCookie(code, token, reqUrl) {
  const host = new URL(reqUrl).hostname;
  const secure = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' ? '' : '; Secure';
  return `${sessionCookieName(code)}=${token}; Path=/api/rooms/${code}; HttpOnly; SameSite=Lax${secure}; Max-Age=2592000`;
}

// CSRF guard: browsers send Origin on same-origin POST/WebSocket; it must match.
export function originAllowed(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}

export function json(status, obj, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export async function readJsonBody(req) {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object') throw new Error('bad');
    return body;
  } catch {
    throw new ApiError(400, 'expected a JSON object body');
  }
}

// Basic fixed-window password-attempt throttle. In-memory: resets on isolate restart.
export function makeThrottle(limit = 8, windowMs = 15 * 60 * 1000) {
  const hits = new Map();
  return function check(key) {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.until <= now) {
      if (h) hits.delete(key);
      return { blocked: false, fail() {
        const c = hits.get(key);
        if (c && c.until > now) { c.n += 1; } else hits.set(key, { n: 1, until: now + windowMs });
      }, clear() { hits.delete(key); } };
    }
    return { blocked: h.n >= limit, fail() { h.n += 1; }, clear() { hits.delete(key); } };
  };
}

export function clientIp(req) {
  return req.headers.get('cf-connecting-ip') ?? 'unknown';
}

export function cleanNickname(raw) {
  if (typeof raw !== 'string') throw new ApiError(400, 'nickname required');
  const n = raw.trim().replaceAll(/[<>]/g, '').replace(/\s+/g, ' ');
  if (n.length < 1 || n.length > 24) throw new ApiError(400, 'nickname must be 1-24 characters');
  // eslint-disable-next-line no-control-regex
  if (/[^\P{C}]/u.test(n)) throw new ApiError(400, 'nickname has invalid characters');
  return n;
}
