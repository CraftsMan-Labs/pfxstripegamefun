// Each room owns a base plot, private character diaries, anonymous page actions,
// a secret imposter, and paid-credit accounting. It does NOT generate prose.
import qrcode from 'qrcode-generator';
import { ApiError, MAX_SEATS, cleanNickname, clientIp, json, makeThrottle, newParticipantId, originAllowed, parseCookies, randomToken, readJsonBody, secretEquals, sessionCookie, sessionCookieName, sha256Hex, validCode } from './util.js';
import { SqlRepo } from './db.js';
import { DurableObjectBase as DurableObject } from './do-base.js';
import { characterGraph, comfyFetch, comfyUrl, sheetImage } from './character-art.js';
import { DEFAULT_ART_STYLE, validArtStyle } from './art-styles.js';

const MIRACLE_COST = 2;
const WINDOW_LIMIT = 4; // at most two miracles, per character per ten pages
const CREDIT_PACK = 10;
function clean(raw, label, min, max) {
  if (typeof raw !== 'string') throw new ApiError(400, `${label} required`);
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length < min || value.length > max || /[<>\p{C}]/u.test(value)) throw new ApiError(400, `${label} must be ${min}-${max} plain characters`);
  return value;
}
function windowFor(page) { return Math.floor((page - 1) / 10) * 10 + 1; }
function shuffled(actions) {
  const result = actions.map(({ text, kind }) => ({ text, miracle: kind === 'miracle' }));
  for (let i = result.length - 1; i > 0; i--) {
    const bytes = crypto.getRandomValues(new Uint32Array(1));
    const j = bytes[0] % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export class Room extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.state = state;
    this.env = env;
    this.db = env.__roomRepoFor ? env.__roomRepoFor(String(state.id)) : new SqlRepo(state.storage.sql);
    this.throttle = makeThrottle();
    this.hostThrottle = makeThrottle();
    this.artBusy = false;
  }
  meta(key) { const value = this.db.getMeta(key); if (value === null) throw new ApiError(404, 'no such room'); return value; }
  get code() { return this.meta('code'); }
  origin(req) { return req.headers.get('x-plot-tax-origin') ?? new URL(req.url).origin; }
  async session(req) {
    const token = parseCookies(req)[sessionCookieName(this.code)];
    if (!token) return null;
    const row = this.db.getSession(await sha256Hex(token));
    return row ? this.db.getParticipant(row.participant_id) : null;
  }
  async requireSession(req) { const p = await this.session(req); if (!p) throw new ApiError(401, 'join this room first'); return p; }
  seedFullRoom() {
    if (this.meta('phase') === 'closed' || this.db.seatCount() - 1 !== Number(this.meta('characterCount'))) return false;
    const players = this.db.listParticipants().filter(p => p.role !== 'host');
    let changed = false;
    if (this.db.getMeta('imposter') === null) {
      this.db.setMeta('imposter', players[crypto.getRandomValues(new Uint32Array(1))[0] % players.length].id);
      changed = true;
    }
    if (players.some(p => !this.db.getDesign(p.id))) {
      this.db.seedDesigns();
      changed = true;
    }
    return changed;
  }
  async ensureFullRoom() {
    if (this.db.getMeta('code') === null) return;
    if (this.meta('phase') === 'closed') return;
    const changed = this.state.storage.transactionSync(() => {
      const updated = this.seedFullRoom();
      if (updated) this.bump();
      return updated;
    });
    if (changed) this.broadcast();
    if (this.db.unfinishedDesigns() && !this.artBusy && !(await this.state.storage.getAlarm())) {
      await this.state.storage.setAlarm(Date.now() + 1000);
    }
  }
  async fetch(req) {
    try {
      const path = new URL(req.url).pathname;
      if (path !== '/init') await this.ensureFullRoom();
      if (req.headers.get('upgrade') === 'websocket') return await this.live(req);
      if (req.method === 'POST' && path === '/init') return await this.init(req);
      if (req.method === 'POST' && path === '/host') return await this.hostLogin(req);
      if (req.method === 'POST' && path === '/join') return await this.join(req);
      if (req.method === 'GET' && path === '/state') return json(200, { state: this.snapshot(await this.requireSession(req)) });
      if (req.method === 'POST' && path === '/action') return await this.action(req);
      if (req.method === 'POST' && path === '/checkout') return await this.checkout(req);
      if (req.method === 'GET' && path === '/design') return await this.design(req);
      if (req.method === 'POST' && path === '/payment') return await this.payment(req);
      if (req.method === 'GET' && path === '/qr') return await this.qr(req);
      throw new ApiError(404, 'not found');
    } catch (err) {
      if (err instanceof ApiError) return json(err.status, { error: err.message });
      throw err;
    }
  }
  async init(req) {
    const body = await readJsonBody(req);
    if (!validCode(body.code)) throw new ApiError(400, 'bad room code');
    const count = Number(body.characterCount);
    if (!Number.isInteger(count) || count < 2 || count > MAX_SEATS - 1) throw new ApiError(400, 'character count must be 2-14');
    const plot = clean(body.plot, 'base plot', 20, 1200);
    if (!validArtStyle(body.artStyle)) throw new ApiError(400, 'choose a valid art style');
    if (!this.env.HOST_PASSWORD || !(await secretEquals(body.password, this.env.HOST_PASSWORD))) throw new ApiError(401, 'incorrect host password');
    if (this.db.getMeta('code') !== null) throw new ApiError(409, 'room already exists');
    const token = randomToken(), hash = await sha256Hex(token), hostId = newParticipantId();
    this.state.storage.transactionSync(() => {
      this.db.setMeta('code', body.code);
      this.db.setMeta('characterCount', count);
      this.db.setMeta('plot', plot);
      this.db.setMeta('artStyle', body.artStyle);
      this.db.setMeta('page', 1);
      this.db.setMeta('phase', 'lobby');
      this.db.setMeta('history', '[]');
      this.db.setMeta('version', 1);
      this.db.addParticipant(hostId, 'Host', 'host');
      this.db.addSession(hash, hostId);
    });
    return json(200, { code: this.code, state: this.snapshot(this.db.getParticipant(hostId)) }, { 'set-cookie': sessionCookie(this.code, token, this.origin(req)) });
  }
  async hostLogin(req) {
    const code = this.code; // Require an initialized room.
    const existing = await this.session(req);
    if (existing?.role === 'participant') throw new ApiError(409, 'This browser already holds a character seat. Use another browser profile for the host.');
    const body = await readJsonBody(req);
    if (!this.env.HOST_PASSWORD) throw new ApiError(500, 'host password missing');
    const limit = this.hostThrottle(clientIp(req));
    if (limit.blocked) throw new ApiError(429, 'too many incorrect attempts');
    if (!(await secretEquals(body.password, this.env.HOST_PASSWORD))) {
      limit.fail();
      throw new ApiError(401, 'incorrect host password');
    }
    limit.clear();
    if (existing) return json(200, { state: this.snapshot(existing) });
    const host = this.db.listParticipants().find(p => p.role === 'host');
    const token = randomToken();
    const hash = await sha256Hex(token);
    this.state.storage.transactionSync(() => this.db.addSession(hash, host.id));
    return json(200, { state: this.snapshot(host) }, { 'set-cookie': sessionCookie(code, token, this.origin(req)) });
  }
  async join(req) {
    const body = await readJsonBody(req);
    const existing = await this.session(req);
    if (existing) throw new ApiError(409, 'This browser already has a session in this room. Use another device or browser profile; private windows may share one session.');
    const nickname = cleanNickname(body.nickname);
    const name = clean(body.character?.name, 'character name', 1, 40);
    const description = clean(body.character?.description, 'character description', 10, 300);
    if (!this.env.DEMO_PASSWORD) throw new ApiError(500, 'demo password missing');
    const limit = this.throttle(clientIp(req));
    if (limit.blocked) throw new ApiError(429, 'too many incorrect attempts');
    if (!(await secretEquals(body.password, this.env.DEMO_PASSWORD))) { limit.fail(); throw new ApiError(401, 'incorrect room password'); }
    limit.clear();
    const token = randomToken(), hash = await sha256Hex(token), pid = newParticipantId();
    this.state.storage.transactionSync(() => {
      if (this.meta('phase') !== 'lobby') throw new ApiError(409, 'room has already started');
      if (this.db.seatCount() - 1 >= Number(this.meta('characterCount'))) throw new ApiError(409, 'room has all its characters');
      this.db.addParticipant(pid, nickname, 'participant');
      this.db.addCharacter(pid, name, description);
      this.db.addSession(hash, pid);
      this.seedFullRoom();
      this.bump();
    });
    if (this.db.unfinishedDesigns()) await this.state.storage.setAlarm(Date.now() + 1000);
    this.broadcast();
    return json(200, { state: this.snapshot(this.db.getParticipant(pid)) }, { 'set-cookie': sessionCookie(this.code, token, this.origin(req)) });
  }
  qr(req) {
    return this.session(req).then(p => {
      if (!p || p.role !== 'host') throw new ApiError(403, 'host only');
      const q = qrcode(0, 'M'); q.addData(`${this.origin(req)}/room.html?c=${this.code}`); q.make();
      return new Response(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' } });
    });
  }
  async action(req) {
    const p = await this.requireSession(req);
    const body = await readJsonBody(req);
    const type = body.type;
    const host = p.role === 'host';
    const page = Number(this.meta('page'));
    const phase = this.meta('phase');
    if (phase === 'closed') throw new ApiError(410, 'room closed');
    const requirePhase = want => { if (phase !== want) throw new ApiError(409, `needs ${want} phase`); };
    const requireHost = () => { if (!host) throw new ApiError(403, 'host only'); };
    const requirePlayer = () => { if (host) throw new ApiError(403, 'characters only'); };
    let close = false;
    this.state.storage.transactionSync(() => {
      switch (type) {
        case 'start': {
          requireHost(); requirePhase('lobby');
          if (this.db.seatCount() - 1 !== Number(this.meta('characterCount'))) throw new ApiError(409, 'wait for every configured character');
          this.db.setMeta('phase', 'collecting'); break;
        }
        case 'submit': case 'miracle': case 'sabotage': {
          requirePlayer(); requirePhase('collecting');
          const text = clean(body.text, 'action', 1, 500);
          if (type === 'sabotage' && p.id !== this.meta('imposter')) throw new ApiError(403, 'secret role only');
          const from = windowFor(page);
          if (type === 'sabotage' && this.db.countSabotage(p.id, from, from + 10) >= 1) throw new ApiError(409, 'one disruption per ten pages');
          if (type === 'miracle') {
            if (this.db.getParticipant(p.id).credits < MIRACLE_COST) throw new ApiError(402, 'buy credits before requesting a miracle');
            if (this.db.countSpending(p.id, from, from + 10) * MIRACLE_COST >= WINDOW_LIMIT) throw new ApiError(409, 'ten-page miracle spending limit reached');
          }
          if (!this.db.addAction(p.id, page, type === 'submit' ? 'action' : type, text)) throw new ApiError(409, 'already submitted this type of action this page');
          if (type === 'miracle') this.db.creditDelta(p.id, -MIRACLE_COST);
          break;
        }
        case 'publish': {
          requireHost(); requirePhase('collecting');
          if (this.db.countActions(page) !== Number(this.meta('characterCount'))) throw new ApiError(409, 'wait for every character action');
          const history = JSON.parse(this.meta('history'));
          history.push({ page, actions: shuffled(this.db.listPageActions(page)) });
          this.db.setMeta('history', JSON.stringify(history));
          this.db.setMeta('phase', 'published'); break;
        }
        case 'next': requireHost(); requirePhase('published'); this.db.setMeta('page', page + 1); this.db.setMeta('phase', 'collecting'); break;
        case 'close': requireHost(); this.db.setMeta('phase', 'closed'); close = true; break;
        default: throw new ApiError(400, 'unknown action');
      }
      this.bump();
    });
    if (close) {
      const id = this.env.DIRECTORY.idFromName('directory');
      await this.env.DIRECTORY.get(id).fetch(new Request('https://directory/close', { method: 'POST', body: JSON.stringify({ code: this.code }) }));
    }
    this.broadcast();
    return json(200, { state: this.snapshot(this.db.getParticipant(p.id)) });
  }
  async checkout(req) {
    const p = await this.requireSession(req);
    if (p.role === 'host') throw new ApiError(403, 'characters only');
    if (!this.env.STRIPE_SECRET_KEY || !this.env.STRIPE_PRICE_ID || !this.env.STRIPE_WEBHOOK_SECRET) throw new ApiError(503, 'credit purchases are not configured');
    const origin = this.origin(req);
    const form = new URLSearchParams({ mode: 'payment', 'line_items[0][price]': this.env.STRIPE_PRICE_ID, 'line_items[0][quantity]': '1', success_url: `${origin}/room.html?code=${this.code}`, cancel_url: `${origin}/room.html?code=${this.code}`, 'metadata[room]': this.code, 'metadata[participant]': p.id, 'metadata[credits]': String(CREDIT_PACK) });
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${this.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    if (!response.ok) throw new ApiError(502, 'could not start credit checkout');
    const session = await response.json();
    if (typeof session.url !== 'string' || !session.url.startsWith('https://checkout.stripe.com/')) throw new ApiError(502, 'payment provider returned no checkout link');
    return json(200, { url: session.url });
  }
  async payment(req) {
    // Only the Worker forwards a signature-verified, paid Stripe event here.
    const { sessionId, participantId, credits } = await readJsonBody(req);
    if (credits !== CREDIT_PACK || typeof sessionId !== 'string' || !this.db.getParticipant(participantId)) throw new ApiError(400, 'invalid fulfillment');
    const applied = this.state.storage.transactionSync(() => {
      if (!this.db.fulfill(sessionId, participantId, credits)) return false;
      this.db.creditDelta(participantId, credits);
      this.bump(); return true;
    });
    if (applied) this.broadcast();
    return json(200, { applied });
  }
  async design(req) {
    const p = await this.requireSession(req);
    if (p.role === 'host') throw new ApiError(403, 'characters only');
    const d = this.db.getDesign(p.id);
    if (!d || d.status !== 'ready') throw new ApiError(404, 'character sheet is not ready');
    const url = comfyUrl(this.env, '/view');
    url.search = new URLSearchParams({ filename: d.filename, subfolder: d.subfolder, type: d.type }).toString();
    let response;
    try { response = await comfyFetch(this.env, url, { signal: AbortSignal.timeout(30000) }); }
    catch { throw new ApiError(503, 'character sheet storage is unavailable'); }
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw new ApiError(503, 'character sheet storage is unavailable');
    return new Response(response.body, { headers: { 'content-type': 'image/png', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  }
  async alarm() {
    if (this.artBusy || this.db.getMeta('code') === null || this.meta('phase') === 'closed') return;
    this.artBusy = true;
    let nextDelay = 1000;
    try {
      const active = this.db.nextDesign('generating');
      if (active) {
        nextDelay = 10000;
        try {
          const response = await comfyFetch(this.env, comfyUrl(this.env, `/history/${encodeURIComponent(active.prompt_id)}`), { signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw new Error('ComfyUI history unavailable');
          const history = await response.json();
          const image = sheetImage(history, active.prompt_id);
          if (image) {
            this.state.storage.transactionSync(() => {
              this.db.setDesign(active.participant_id, 'ready', image);
              this.bump();
            });
            this.broadcast();
            nextDelay = 1000;
          } else if (active.started_at && Date.now() - active.started_at > 30 * 60_000) {
            throw new Error('Character design expired before completion');
          }
        } catch (err) {
          if (err.message === 'Character design generation failed' || err.message === 'Character design returned no usable sheet' ||
              err.message === 'Character design expired before completion') {
            this.state.storage.transactionSync(() => {
              this.db.setDesign(active.participant_id, 'error', { message: err.message });
              this.bump();
            });
            this.broadcast();
            nextDelay = 1000;
          } else nextDelay = 30000;
        }
      } else {
        const pending = this.db.nextDesign('pending');
        if (!pending) return;
        nextDelay = 30000;
        try {
          const response = await comfyFetch(this.env, comfyUrl(this.env, '/prompt'), {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ client_id: `room-${this.code}-${pending.participant_id}`, prompt: characterGraph({ ...pending, artStyle: this.meta('artStyle') ?? DEFAULT_ART_STYLE }) }),
            signal: AbortSignal.timeout(30000),
          });
          if (!response.ok) {
            this.state.storage.transactionSync(() => {
              this.db.setDesign(pending.participant_id, 'error', { message: 'The character workflow was rejected by ComfyUI.' });
              this.bump();
            });
            this.broadcast();
            nextDelay = 1000;
          } else {
            const { prompt_id: promptId } = await response.json();
            if (typeof promptId !== 'string' || !/^[\w-]{8,80}$/.test(promptId)) throw new Error('ComfyUI returned no prompt ID');
            this.state.storage.transactionSync(() => {
              this.db.setDesign(pending.participant_id, 'generating', { prompt_id: promptId, started_at: Date.now() });
              this.bump();
            });
            this.broadcast();
            nextDelay = 10000;
          }
        } catch { /* ComfyUI may be offline; leave pending and retry. */ }
      }
    } finally {
      this.artBusy = false;
      if (this.db.unfinishedDesigns() && this.meta('phase') !== 'closed') {
        await this.state.storage.setAlarm(Date.now() + nextDelay);
      }
    }
  }
  bump() { this.db.setMeta('version', Number(this.meta('version')) + 1); }
  snapshot(p) {
    const page = Number(this.meta('page'));
    const imposter = this.db.getMeta('imposter');
    const from = windowFor(page);
    const design = p.role === 'host' ? null : this.db.getDesign(p.id);
    const self = { id: p.id, nickname: p.nickname, role: p.role, credits: p.credits,
      character: p.role === 'host' ? null : this.db.getCharacter(p.id),
      roleAssigned: p.role !== 'host' && imposter !== null,
      imposter: p.role !== 'host' && p.id === imposter,
      design: design ? { status: design.status, ...(design.status === 'ready' ? { url: `/api/rooms/${this.code}/design` } : {}),
        ...(design.message ? { message: design.message } : {}) } : null,
      sabotageAvailable: p.id === imposter && this.db.countSabotage(p.id, from, from + 10) === 0,
      diary: p.role === 'host' ? [] : this.db.diary(p.id).map(a => ({ page: a.page, text: a.text, kind: a.kind })),
      spentThisWindow: p.role === 'host' ? 0 : this.db.countSpending(p.id, from, from + 10) * MIRACLE_COST,
    };
    return { code: this.code, page, phase: this.meta('phase'), version: Number(this.meta('version')),
      host: p.role === 'host', plot: this.meta('plot'), artStyle: this.meta('artStyle') ?? DEFAULT_ART_STYLE, characterCount: Number(this.meta('characterCount')),
      joined: this.db.seatCount() - 1, characters: this.db.listCharacters(),
      submitted: this.db.countActions(page), actions: this.meta('phase') === 'published' ? JSON.parse(this.meta('history')).at(-1)?.actions ?? [] : [],
      history: JSON.parse(this.meta('history')), self };
  }
  broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() ?? {};
      const p = pid ? this.db.getParticipant(pid) : null;
      if (!p) ws.close(4001, 'session ended');
      else ws.send(JSON.stringify({ state: this.snapshot(p) }));
    }
  }
  async live(req) {
    if (!originAllowed(req)) throw new ApiError(403, 'cross-origin request rejected');
    const p = await this.requireSession(req);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); server.serializeAttachment({ pid: p.id });
    server.send(JSON.stringify({ state: this.snapshot(p) }));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws) { ws.close(1009, 'use HTTP actions'); }
  webSocketClose() {}
  webSocketError() {}
}
