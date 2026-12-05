// Each room owns a base plot, private character diaries, anonymous page actions,
// a secret imposter, and Miracle purchase accounting. It does NOT generate prose.
import qrcode from 'qrcode-generator';
import { ApiError, MAX_SEATS, cleanNickname, json, newParticipantId, originAllowed, readJsonBody, validCode } from './util.js';
import { SqlRepo } from './db.js';
import { DurableObjectBase as DurableObject } from './do-base.js';
import { characterGraph, comfyFetch, comfyUrl, sheetImage } from './character-art.js';
import { DEFAULT_ART_STYLE, validArtStyle } from './art-styles.js';
import { advanceComic, ComicGenerationError } from './comic-art.js';

const WINDOW_LIMIT = 2; // at most two miracles per character per ten pages
const COMIC_CHUNK_SIZE = 1024 * 1024; // DO storage values cannot exceed 2 MiB
const MIRACLE_PRODUCT = 'prod_Vkj2wAcl2Ep796'; // test-mode default; override with STRIPE_MIRACLE_PRODUCT_ID
function stripeConfiguration(env) {
  if (!env.STRIPE_SECRET_KEY?.startsWith('sk_test_') || !env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) {
    throw new ApiError(503, 'test-mode Miracle purchases are not configured');
  }
  return env.STRIPE_MIRACLE_PRODUCT_ID || MIRACLE_PRODUCT;
}
async function stripeRequest(env, path, form) {
  let response;
  try {
    response = await (env.__stripeFetch ?? fetch)(`https://api.stripe.com/v1/${path}`, {
      method: form ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(form ? { body: form } : {}),
    });
  } catch {
    throw new ApiError(502, 'payment provider unavailable');
  }
  if (!response.ok) throw new ApiError(502, 'payment provider unavailable');
  try { return await response.json(); }
  catch { throw new ApiError(502, 'invalid payment provider response'); }
}
async function miraclePrice(env) {
  const productId = stripeConfiguration(env);
  const override = env.STRIPE_MIRACLE_PRICE_ID;
  const price = override
    ? await stripeRequest(env, `prices/${encodeURIComponent(override)}?expand[]=currency_options`)
    : await stripeRequest(env, `prices?${new URLSearchParams({ product: productId, active: 'true', type: 'one_time', limit: '2', 'expand[]': 'data.currency_options' })}`);
  if (!override && (price.has_more || price.data?.length !== 1)) throw new ApiError(503, 'Miracle needs exactly one active one-time price');
  const selected = override ? price : price.data[0];
  const product = typeof selected.product === 'string' ? selected.product : selected.product?.id;
  if ((override && selected.id !== override) || !/^price_[\w]+$/.test(selected.id) ||
      product !== productId || selected.livemode !== false ||
      selected.active !== true || selected.type !== 'one_time' || selected.recurring ||
      !/^[a-z]{3}$/.test(selected.currency) || !Number.isSafeInteger(selected.unit_amount) || selected.unit_amount <= 0) {
    throw new ApiError(503, 'Miracle price is not a valid test-mode one-time price');
  }
  return selected;
}
function priceOptions(price) {
  const prices = [{ currency: price.currency, amount: price.unit_amount }];
  for (const [currency, option] of Object.entries(price.currency_options ?? {})) {
    if (currency === price.currency) continue;
    if (!/^[a-z]{3}$/.test(currency) || !Number.isSafeInteger(option.unit_amount) || option.unit_amount <= 0) continue;
    prices.push({ currency, amount: option.unit_amount });
  }
  return prices;
}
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
    this.artBusy = false;
  }
  meta(key) { const value = this.db.getMeta(key); if (value === null) throw new ApiError(404, 'no such room'); return value; }
  get code() { return this.meta('code'); }
  origin(req) { return req.headers.get('x-plot-tax-origin') ?? new URL(req.url).origin; }
  account(req) { return req.headers.get('x-plot-tax-account-id'); }
  session(req) {
    const account = this.account(req);
    return account ? this.db.getParticipantByAccount(account) : null;
  }
  requireSession(req) {
    if (!this.account(req)) throw new ApiError(401, 'sign in first');
    const p = this.session(req);
    if (!p) throw new ApiError(403, 'join this room first');
    return p;
  }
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
    const changed = this.state.storage.transactionSync(() => {
      let updated = this.meta('phase') !== 'closed' && this.seedFullRoom();
      const history = JSON.parse(this.meta('history'));
      if (history.some(entry => !entry.comicStatus)) {
        for (const entry of history) if (!entry.comicStatus) entry.comicStatus = 'pending';
        this.db.setMeta('history', JSON.stringify(history));
        updated = true;
      }
      if (updated) this.bump();
      return updated;
    });
    if (changed) this.broadcast();
    if ((this.hasPendingComic() || (this.meta('phase') !== 'closed' && this.db.unfinishedDesigns())) &&
        !this.artBusy && !(await this.state.storage.getAlarm())) {
      await this.state.storage.setAlarm(Date.now() + 1000);
    }
  }
  async fetch(req) {
    try {
      const path = new URL(req.url).pathname;
      if (path !== '/init') await this.ensureFullRoom();
      if (req.headers.get('upgrade') === 'websocket') return await this.live(req);
      if (req.method === 'POST' && path === '/init') return await this.init(req);
      if (req.method === 'POST' && path === '/join') return await this.join(req);
      if (req.method === 'GET' && path === '/state') return json(200, { state: this.snapshot(await this.requireSession(req)) });
      if (req.method === 'POST' && path === '/action') return await this.action(req);
      if (req.method === 'GET' && path === '/offer') return await this.offer(req);
      if (req.method === 'POST' && path === '/checkout') return await this.checkout(req);
      if (req.method === 'GET' && path === '/purchase') return await this.purchase(req);
      if (req.method === 'POST' && path === '/payment') return await this.payment(req);
      if (req.method === 'GET' && path === '/design') return await this.design(req);
      if (req.method === 'GET' && path === '/comic') return await this.comic(req);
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
    const account = this.account(req);
    if (!account) throw new ApiError(401, 'sign in first');
    if (this.db.getMeta('code') !== null) throw new ApiError(409, 'room already exists');
    const hostId = newParticipantId();
    this.state.storage.transactionSync(() => {
      this.db.setMeta('code', body.code);
      this.db.setMeta('ownerAccountId', account);
      this.db.setMeta('characterCount', count);
      this.db.setMeta('plot', plot);
      this.db.setMeta('artStyle', body.artStyle);
      this.db.setMeta('page', 1);
      this.db.setMeta('phase', 'lobby');
      this.db.setMeta('history', '[]');
      this.db.setMeta('version', 1);
      this.db.addParticipant(hostId, 'Host', 'host', account);
    });
    return json(200, { code: this.code, state: this.snapshot(this.db.getParticipant(hostId)) });
  }
  async join(req) {
    const account = this.account(req);
    if (!account) throw new ApiError(401, 'sign in first');
    const body = await readJsonBody(req);
    if (this.session(req)) throw new ApiError(409, 'this account already has a seat in this room');
    const nickname = cleanNickname(body.nickname);
    const name = clean(body.character?.name, 'character name', 1, 40);
    const description = clean(body.character?.description, 'character description', 10, 300);
    const pid = newParticipantId();
    this.state.storage.transactionSync(() => {
      if (this.meta('phase') !== 'lobby') throw new ApiError(409, 'room has already started');
      if (this.db.seatCount() - 1 >= Number(this.meta('characterCount'))) throw new ApiError(409, 'room has all its characters');
      if (this.db.getParticipantByAccount(account)) throw new ApiError(409, 'this account already has a seat in this room');
      this.db.addParticipant(pid, nickname, 'participant', account);
      this.db.addCharacter(pid, name, description);
      this.seedFullRoom();
      this.bump();
    });
    if (this.db.unfinishedDesigns()) await this.state.storage.setAlarm(Date.now() + 1000);
    this.broadcast();
    return json(200, { state: this.snapshot(this.db.getParticipant(pid)) });
  }
  qr(req) {
    const p = this.requireSession(req);
    if (p.role !== 'host') throw new ApiError(403, 'host only');
    const q = qrcode(0, 'M'); q.addData(`${this.origin(req)}/room.html?c=${this.code}`); q.make();
    return new Response(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' } });
  }
  async action(req) {
    const p = await this.requireSession(req);
    const body = await readJsonBody(req);
    const type = body.type;
    const host = p.role === 'host';
    const page = Number(this.meta('page'));
    const phase = this.meta('phase');
    if (phase === 'closed' && type !== 'retryComic') throw new ApiError(410, 'room closed');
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
            if (this.db.getParticipant(p.id).miracles < 1) throw new ApiError(402, 'buy a Miracle before requesting one');
            if (this.db.countSpending(p.id, from, from + 10) >= WINDOW_LIMIT) throw new ApiError(409, 'ten-page miracle limit reached');
          }
          if (!this.db.addAction(p.id, page, type === 'submit' ? 'action' : type, text)) throw new ApiError(409, 'already submitted this type of action this page');
          if (type === 'miracle') {
            if (!this.db.spendMiracle(p.id)) throw new ApiError(409, 'Miracle purchase unavailable');
            this.db.miracleDelta(p.id, -1);
          }
          break;
        }
        case 'publish': {
          requireHost(); requirePhase('collecting');
          if (this.db.countActions(page) !== Number(this.meta('characterCount'))) throw new ApiError(409, 'wait for every character action');
          const history = JSON.parse(this.meta('history'));
          history.push({ page, actions: shuffled(this.db.listPageActions(page)), comicStatus: 'pending' });
          this.db.setMeta('history', JSON.stringify(history));
          this.db.setMeta('phase', 'published'); break;
        }
        case 'retryComic': {
          requireHost();
          if (!Number.isSafeInteger(body.page) || body.page < 1) throw new ApiError(400, 'invalid comic page');
          const history = JSON.parse(this.meta('history'));
          const entry = history.find(item => item.page === body.page);
          if (!entry) throw new ApiError(404, 'no such published page');
          if (entry.comicStatus !== 'error') throw new ApiError(409, 'comic is not in an error state');
          entry.comicStatus = 'pending';
          delete entry.comicMessage;
          this.db.setMeta('history', JSON.stringify(history));
          break;
        }
        case 'next': requireHost(); requirePhase('published'); this.db.setMeta('page', page + 1); this.db.setMeta('phase', 'collecting'); break;
        case 'close': requireHost(); this.db.setMeta('phase', 'closed'); close = true; break;
        default: throw new ApiError(400, 'unknown action');
      }
      this.bump();
    });
    if (type === 'publish' || type === 'retryComic') {
      if (type === 'retryComic') await this.state.storage.delete(`comic-job:${body.page}`);
      await this.state.storage.setAlarm(Date.now() + 1000);
    }
    if (close) {
      const id = this.env.DIRECTORY.idFromName('directory');
      await this.env.DIRECTORY.get(id).fetch(new Request('https://directory/close', { method: 'POST', body: JSON.stringify({ code: this.code, accountId: this.meta('ownerAccountId') }) }));
    }
    this.broadcast();
    return json(200, { state: this.snapshot(this.db.getParticipant(p.id)) });
  }
  async offer(req) {
    const p = this.requireSession(req);
    if (p.role === 'host') throw new ApiError(403, 'characters only');
    if (this.meta('phase') === 'closed') throw new ApiError(410, 'room closed');
    const price = await miraclePrice(this.env);
    return json(200, { offer: { name: 'Miracle', prices: priceOptions(price) } });
  }
  async checkout(req) {
    const p = this.requireSession(req);
    if (p.role === 'host') throw new ApiError(403, 'characters only');
    if (this.meta('phase') === 'closed') throw new ApiError(410, 'room closed');
    const { currency } = await readJsonBody(req);
    const price = await miraclePrice(this.env);
    const selected = priceOptions(price).find(option => option.currency === currency);
    if (!selected) throw new ApiError(400, 'unsupported Miracle currency');
    const origin = this.origin(req);
    const form = new URLSearchParams({
      mode: 'payment',
      currency,
      'line_items[0][price]': price.id,
      'line_items[0][quantity]': '1',
      success_url: `${origin}/room.html?c=${this.code}&checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/room.html?c=${this.code}&checkout=cancel`,
      client_reference_id: p.id,
      'metadata[room]': this.code,
      'metadata[participant]': p.id,
      'payment_intent_data[metadata][room]': this.code,
      'payment_intent_data[metadata][participant]': p.id,
    });
    const session = await stripeRequest(this.env, 'checkout/sessions', form);
    if (session.livemode !== false || !/^cs_test_[\w]+$/.test(session.id) ||
        typeof session.url !== 'string' || !session.url.startsWith('https://checkout.stripe.com/')) {
      throw new ApiError(502, 'payment provider returned no test checkout link');
    }
    // No receipt is shown until the session and its expected price are durable.
    this.state.storage.transactionSync(() => {
      if (this.meta('phase') === 'closed') throw new ApiError(409, 'room closed during checkout; do not pay');
      this.db.addPurchase(session.id, p.id, price.id, currency, selected.amount);
    });
    return json(200, { url: session.url, sessionId: session.id });
  }
  purchase(req) {
    const p = this.requireSession(req);
    const sessionId = new URL(req.url).searchParams.get('session_id');
    if (!sessionId) throw new ApiError(400, 'session_id required');
    const purchase = this.db.getPurchase(sessionId);
    if (!purchase || purchase.participant_id !== p.id) throw new ApiError(404, 'purchase not found');
    return json(200, { status: purchase.status,
      ...(purchase.refund_required ? { refundRequired: true, message: 'Room closed before payment confirmation; contact support for a refund.' } : {}) });
  }
  async payment(req) {
    // Only the Worker forwards a signature-verified Stripe event, fetched from Stripe.
    const { session, eventType, refunded } = await readJsonBody(req);
    const purchase = this.db.getPurchase(session?.id);
    if (!purchase) throw new ApiError(404, 'unknown checkout session');
    if (purchase.participant_id !== session.metadata?.participant || this.code !== session.metadata?.room ||
        session.client_reference_id !== purchase.participant_id || session.livemode !== false ||
        session.mode !== 'payment' || session.currency !== purchase.currency || session.amount_total !== purchase.amount ||
        !Array.isArray(session.line_items?.data) || session.line_items.data.length !== 1 || session.line_items.has_more ||
        session.line_items.data[0].quantity !== 1 ||
        session.line_items.data[0].price?.id !== purchase.price_id ||
        (typeof session.line_items.data[0].price?.product === 'string'
          ? session.line_items.data[0].price.product : session.line_items.data[0].price?.product?.id) !== (this.env.STRIPE_MIRACLE_PRODUCT_ID || MIRACLE_PRODUCT) ||
        session.line_items.data[0].price?.livemode !== false ||
        session.line_items.data[0].price?.type !== 'one_time' ||
        session.line_items.data[0].amount_total !== purchase.amount ||
        (session.payment_intent !== null && !/^pi_[\w]+$/.test(session.payment_intent))) throw new ApiError(400, 'checkout does not match pending purchase');
    if (eventType === 'checkout.session.async_payment_failed' || eventType === 'checkout.session.expired') {
      const changed = this.state.storage.transactionSync(() => this.db.cancelPurchase(session.id));
      return json(200, { status: changed ? 'canceled' : purchase.status });
    }
    if (eventType === 'charge.refunded') {
      if (refunded !== true || session.payment_status !== 'paid' || !session.payment_intent) throw new ApiError(400, 'refund is not complete');
      const changed = this.state.storage.transactionSync(() => {
        if (purchase.status !== 'confirmed') return this.db.pendingRefund(session.id);
        const entry = this.db.refundPurchase(session.id);
        if (!entry) return false;
        if (!entry.used) this.db.miracleDelta(entry.participant_id, -1);
        this.bump(); return true;
      });
      if (changed) this.broadcast();
      return json(200, { status: 'refunded' });
    }
    if (eventType === 'checkout.session.completed' && session.payment_status === 'unpaid') {
      return json(200, { status: purchase.status });
    }
    if (session.payment_status !== 'paid' || !session.payment_intent ||
        !['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(eventType)) {
      throw new ApiError(400, 'checkout not paid');
    }
    if (purchase.status === 'confirmed' || purchase.status === 'refunded') return json(200, { status: purchase.status });
    if (purchase.status === 'canceled' || purchase.refund_required || this.meta('phase') === 'closed') {
      this.state.storage.transactionSync(() => this.db.requireRefund(session.id, session.payment_intent));
      throw new ApiError(409, 'paid checkout cannot be used; manual refund required');
    }
    const changed = this.state.storage.transactionSync(() => {
      if (this.meta('phase') === 'closed') {
        this.db.requireRefund(session.id, session.payment_intent);
        return false;
      }
      if (!this.db.confirmPurchase(session.id, session.payment_intent)) return false;
      this.db.miracleDelta(purchase.participant_id, 1);
      this.bump(); return true;
    });
    if (!changed && this.db.getPurchase(session.id)?.refund_required) throw new ApiError(409, 'paid after room closed; manual refund required');
    if (changed) this.broadcast();
    return json(200, { status: 'confirmed' });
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
  async comic(req) {
    this.requireSession(req);
    const value = new URL(req.url).searchParams.get('page');
    if (!value || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new ApiError(400, 'invalid comic page');
    const page = Number(value);
    const entry = JSON.parse(this.meta('history')).find(item => item.page === page);
    if (entry?.comicStatus !== 'ready') throw new ApiError(404, 'comic page is not ready');
    const count = await this.state.storage.get(`comic-image:${page}:count`);
    if (!Number.isSafeInteger(count) || count < 1) throw new ApiError(404, 'comic page is not ready');
    const chunks = await Promise.all(Array.from({ length: count }, (_, i) => this.state.storage.get(`comic-image:${page}:${i}`)));
    if (chunks.some(chunk => !chunk)) throw new ApiError(404, 'comic page is not ready');
    const image = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) { image.set(chunk, offset); offset += chunk.byteLength; }
    return new Response(image, { headers: { 'content-type': 'image/png', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  }
  hasPendingComic() {
    return JSON.parse(this.meta('history')).some(entry => entry.comicStatus === 'pending' || entry.comicStatus === 'generating');
  }
  setComicStatus(page, status, message) {
    this.state.storage.transactionSync(() => {
      const history = JSON.parse(this.meta('history'));
      const entry = history.find(item => item.page === page);
      if (!entry) return;
      entry.comicStatus = status;
      if (message) entry.comicMessage = message;
      else delete entry.comicMessage;
      this.db.setMeta('history', JSON.stringify(history));
      this.bump();
    });
    this.broadcast();
  }
  async runComic(entry) {
    const page = entry.page;
    const key = `comic-job:${page}`;
    if (entry.comicStatus === 'pending') this.setComicStatus(page, 'generating');
    try {
      const history = JSON.parse(this.meta('history'));
      const spec = {
        page, plot: this.meta('plot'), artStyle: this.meta('artStyle') ?? DEFAULT_ART_STYLE,
        characters: this.db.listCharacters(),
        actions: entry.actions,
        priorPages: history.filter(item => item.page < page).map(item => ({ page: item.page, actions: item.actions })),
      };
      const referenceCache = await this.state.storage.get('comic-reference-cache') ?? {};
      const { job, image, delay, referenceEntries } = await advanceComic(
        this.env, this.code, spec, await this.state.storage.get(key), referenceCache);
      if (referenceEntries) {
        for (const [character, filenames] of referenceEntries) referenceCache[character] = filenames;
        await this.state.storage.put('comic-reference-cache', referenceCache);
      }
      if (image) {
        const count = Math.ceil(image.byteLength / COMIC_CHUNK_SIZE);
        for (let i = 0; i < count; i++) {
          await this.state.storage.put(`comic-image:${page}:${i}`, image.subarray(i * COMIC_CHUNK_SIZE, (i + 1) * COMIC_CHUNK_SIZE));
        }
        await this.state.storage.put(`comic-image:${page}:count`, count);
        await this.state.storage.delete(key);
        this.setComicStatus(page, 'ready');
      } else await this.state.storage.put(key, job);
      return delay ?? 1000;
    } catch (err) {
      if (err instanceof ComicGenerationError) {
        this.setComicStatus(page, 'error', err.message);
        return 1000;
      }
      console.warn('comic generation temporarily unavailable:', err?.message ?? err);
      return 30000;
    }
  }
  async alarm() {
    if (this.artBusy || this.db.getMeta('code') === null) return;
    this.artBusy = true;
    let nextDelay = 1000;
    try {
      const comic = JSON.parse(this.meta('history')).find(entry => entry.comicStatus === 'pending' || entry.comicStatus === 'generating');
      if (comic) {
        nextDelay = await this.runComic(comic);
        return;
      }
      if (this.meta('phase') === 'closed') return;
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
      if (this.hasPendingComic() || (this.meta('phase') !== 'closed' && this.db.unfinishedDesigns())) {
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
    const self = { id: p.id, nickname: p.nickname, role: p.role, miracles: p.miracles,
      character: p.role === 'host' ? null : this.db.getCharacter(p.id),
      roleAssigned: p.role !== 'host' && imposter !== null,
      imposter: p.role !== 'host' && p.id === imposter,
      design: design ? { status: design.status, ...(design.status === 'ready' ? { url: `/api/rooms/${this.code}/design` } : {}),
        ...(design.message ? { message: design.message } : {}) } : null,
      sabotageAvailable: p.id === imposter && this.db.countSabotage(p.id, from, from + 10) === 0,
      diary: p.role === 'host' ? [] : this.db.diary(p.id).map(a => ({ page: a.page, text: a.text, kind: a.kind })),
      spentThisWindow: p.role === 'host' ? 0 : this.db.countSpending(p.id, from, from + 10),
    };
    return { code: this.code, page, phase: this.meta('phase'), version: Number(this.meta('version')),
      host: p.role === 'host', plot: this.meta('plot'), artStyle: this.meta('artStyle') ?? DEFAULT_ART_STYLE, characterCount: Number(this.meta('characterCount')),
      joined: this.db.seatCount() - 1, characters: this.db.listCharacters(),
      submitted: this.db.countActions(page), actions: this.meta('phase') === 'published' ? JSON.parse(this.meta('history')).at(-1)?.actions ?? [] : [],
      history: JSON.parse(this.meta('history')).map(entry => entry.comicStatus === 'ready'
        ? { ...entry, comicUrl: `/api/rooms/${this.code}/comic?page=${entry.page}` } : entry), self };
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
