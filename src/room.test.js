import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { Room, Directory } from './worker.js';

const BASE = 'http://localhost:8787';
class MemoryRoom {
  meta = new Map(); participants = []; characters = new Map(); designs = new Map(); actions = []; purchases = new Map();
  getMeta(k) { return this.meta.get(k) ?? null; }
  setMeta(k, v) { this.meta.set(k, String(v)); }
  listParticipants() { return this.participants.map(p => ({ ...p })); }
  getParticipant(id) { const p = this.participants.find(x => x.id === id); return p ? { ...p } : null; }
  getParticipantByAccount(accountId) { const p = this.participants.find(x => x.account_id === accountId); return p ? { ...p } : null; }
  addParticipant(id, nickname, role, account_id) { this.participants.push({ id, nickname, role, account_id, miracles: 0 }); }
  seatCount() { return this.participants.length; }
  miracleDelta(id, n) { this.participants.find(p => p.id === id).miracles += n; }
  addCharacter(id, name, description) { this.characters.set(id, { name, description }); }
  getCharacter(id) { return this.characters.get(id) ?? null; }
  listCharacters() { return [...this.characters.values()]; }
  seedDesigns() { for (const id of this.characters.keys()) if (!this.designs.has(id)) this.designs.set(id, { status: 'pending' }); }
  getDesign(id) { return this.designs.get(id) ?? null; }
  nextDesign(status) {
    for (const [participant_id, c] of this.characters) {
      const d = this.designs.get(participant_id);
      if (d?.status === status) return { participant_id, ...c, ...d };
    }
    return null;
  }
  unfinishedDesigns() { return [...this.designs.values()].some(d => d.status === 'pending' || d.status === 'generating'); }
  setDesign(id, status, values = {}) { this.designs.set(id, { status, ...values }); }
  addAction(id, page, kind, text) {
    if (this.actions.some(a => a.id === id && a.page === page && a.kind === kind)) return false;
    this.actions.push({ id, page, kind, text }); return true;
  }
  countActions(page, kind = 'action') { return this.actions.filter(a => a.page === page && a.kind === kind).length; }
  countSpending(id, from, to) { return this.actions.filter(a => a.id === id && a.page >= from && a.page < to && a.kind === 'miracle').length; }
  countSabotage(id, from, to) { return this.actions.filter(a => a.id === id && a.page >= from && a.page < to && a.kind === 'sabotage').length; }
  listPageActions(page) { return this.actions.filter(a => a.page === page); }
  diary(id) { return this.actions.filter(a => a.id === id).map(({ page, text, kind }) => ({ page, text, kind })); }
  addPurchase(sessionId, participantId, priceId, currency, amount) {
    this.purchases.set(sessionId, { session_id: sessionId, participant_id: participantId, price_id: priceId,
      currency, amount, status: 'pending', payment_intent_id: null, refund_required: 0, used: 0 });
  }
  getPurchase(sessionId) { return this.purchases.get(sessionId) ?? null; }
  spendMiracle(participantId) {
    const purchase = [...this.purchases.values()].find(p => p.participant_id === participantId && p.status === 'confirmed' && !p.used);
    if (!purchase) return false;
    purchase.used = 1; return true;
  }
  confirmPurchase(sessionId, paymentIntentId) {
    const purchase = this.getPurchase(sessionId);
    if (!purchase || purchase.status !== 'pending' || purchase.refund_required) return false;
    purchase.status = 'confirmed'; purchase.payment_intent_id = paymentIntentId; return true;
  }
  cancelPurchase(sessionId) {
    const purchase = this.getPurchase(sessionId);
    if (!purchase || purchase.status !== 'pending' || purchase.refund_required) return false;
    purchase.status = 'canceled'; return true;
  }
  requireRefund(sessionId, paymentIntentId) {
    const purchase = this.getPurchase(sessionId);
    if (purchase && ['pending', 'canceled'].includes(purchase.status)) {
      purchase.refund_required = 1; purchase.payment_intent_id = paymentIntentId;
    }
  }
  refundPurchase(sessionId) {
    const purchase = this.getPurchase(sessionId);
    if (!purchase || purchase.status !== 'confirmed') return null;
    purchase.status = 'refunded'; purchase.refund_required = 0;
    return { participant_id: purchase.participant_id, used: purchase.used };
  }
  pendingRefund(sessionId) {
    const purchase = this.getPurchase(sessionId);
    if (!purchase || !['pending', 'canceled'].includes(purchase.status)) return false;
    purchase.status = 'refunded'; purchase.refund_required = 0; return true;
  }
}
class MemoryDirectory {
  rooms = new Map();
  accounts = new Map(); accountSessions = new Map();
  addUser(id, username, salt, password_hash) {
    const key = username.toLowerCase();
    if (this.accounts.has(key)) return false;
    this.accounts.set(key, { id, username, salt, password_hash }); return true;
  }
  getUser(username) { return this.accounts.get(username.toLowerCase()) ?? null; }
  getUserById(id) { return [...this.accounts.values()].find(a => a.id === id) ?? null; }
  addAccountSession(hash, id, expiresAt) { this.accountSessions.set(hash, { id, expiresAt }); }
  getAccountSession(hash) {
    const session = this.accountSessions.get(hash);
    return session?.expiresAt > Date.now() ? [...this.accounts.values()].find(a => a.id === session.id) ?? null : null;
  }
  deleteAccountSession(hash) { this.accountSessions.delete(hash); }
  has(code) { return this.rooms.has(code); }
  create(code, cap, accountId) {
    if (this.list().length >= cap || this.rooms.has(code)) return false;
    this.rooms.set(code, accountId); return true;
  }
  close(code, accountId) { if (this.rooms.get(code) === accountId) this.rooms.delete(code); }
  list() { return [...this.rooms].filter(([, owner]) => owner !== null).map(([code]) => code); }
}
function harness() {
  const rooms = new Map(), dirs = new Map(), instances = new Map(), alarms = new Map(), stored = new Map();
  const env = {};
  const state = id => ({ id: { toString: () => id }, storage: {
    transactionSync: fn => fn(),
    getAlarm: async () => alarms.get(id) ?? null,
    setAlarm: async time => { alarms.set(id, time); },
    get: async key => stored.get(`${id}:${key}`),
    put: async (key, value) => { stored.set(`${id}:${key}`, structuredClone(value)); },
    delete: async key => stored.delete(`${id}:${key}`),
  }, getWebSockets: () => [] });
  env.__roomRepoFor = id => { if (!rooms.has(id)) rooms.set(id, new MemoryRoom()); return rooms.get(id); };
  env.__dirRepoFor = id => { if (!dirs.has(id)) dirs.set(id, new MemoryDirectory()); return dirs.get(id); };
  const instance = (key, make) => { if (!instances.has(key)) instances.set(key, make()); return instances.get(key); };
  env.ROOM = { idFromName: id => id, get: id => ({ fetch: request => instance(`room:${id}`, () => new Room(state(id), env)).fetch(request) }) };
  env.DIRECTORY = { idFromName: id => id, get: id => ({ fetch: request => instance(`dir:${id}`, () => new Directory(state(id), env)).fetch(request) }) };
  env.restart = () => instances.clear();
  env.tick = async code => { alarms.delete(code); await instance(`room:${code}`, () => new Room(state(code), env)).alarm(); };
  env.designRow = (code, id) => rooms.get(code)?.getDesign(id);
  env.roomRepo = code => rooms.get(code);
  return env;
}
async function api(env, path, body, cookie, headers = {}) {
  const h = { origin: BASE, ...headers };
  if (cookie) h.cookie = cookie;
  const req = new Request(BASE + path, body === undefined ? { headers: h } : { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await worker.fetch(req, env, {});
  return { status: r.status, data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const PASSWORD = 'correct horse battery staple';
async function register(env, username) {
  const result = await api(env, '/api/auth/register', { username, password: PASSWORD });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.cookie;
}
async function setup(env, artStyle = 'graphic-novel', characterCount = 2) {
  const host = await register(env, 'host'), alice = await register(env, 'alice'), bob = await register(env, 'bob');
  const created = await api(env, '/api/rooms', { characterCount, plot: 'The lighthouse is dark and the island needs a keeper before the tide arrives.', artStyle }, host);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.cookie, undefined, 'rooms do not mint sessions');
  const code = created.data.code;
  const join = (nickname, name, cookie) => api(env, `/api/rooms/${code}/join`, { nickname, character: { name, description: `${name} keeps a private map of the coast.` } }, cookie);
  const a = await join('Alice', 'Mara', alice), b = await join('Bob', 'Eli', bob);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(a.cookie, undefined, 'seats do not mint sessions');
  const extras = [];
  for (const name of ['Zara', 'Niko'].slice(0, characterCount - 2)) {
    const cookie = await register(env, name.toLowerCase());
    assert.equal((await join(name, name, cookie)).status, 200);
    extras.push(cookie);
  }
  const act = (cookie, type, text) => api(env, `/api/rooms/${code}/action`, { type, ...(text === undefined ? {} : { text }) }, cookie);
  return { code, host, a: alice, b: bob, extras, act };
}
function fakeStripe(env) {
  env.STRIPE_SECRET_KEY = 'sk_test_local_fixture';
  env.STRIPE_WEBHOOK_SECRET = 'whsec_local_fixture';
  const price = { id: 'price_test_miracle', product: 'prod_Vkj2wAcl2Ep796', active: true,
    type: 'one_time', recurring: null, livemode: false, currency: 'usd', unit_amount: 149,
    currency_options: { jpy: { unit_amount: 150 } } };
  const sessions = new Map();
  let count = 0;
  env.__stripeFetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === '/v1/prices') return Response.json({ data: [price], has_more: false });
    if (path === `/v1/prices/${price.id}`) return Response.json(price);
    if (path === '/v1/checkout/sessions' && options.method === 'POST') {
      const form = new URLSearchParams(options.body);
      const currency = form.get('currency');
      const amount = currency === 'jpy' ? 150 : 149;
      const id = `cs_test_miracle${++count}`;
      const session = { id, url: `https://checkout.stripe.com/c/pay/${id}`, livemode: false,
        mode: form.get('mode'), currency, amount_total: amount, payment_status: 'unpaid', payment_intent: null,
        client_reference_id: form.get('client_reference_id'),
        metadata: { room: form.get('metadata[room]'), participant: form.get('metadata[participant]') },
        line_items: { has_more: false, data: [{ quantity: 1, amount_total: amount, price }] } };
      sessions.set(id, session);
      return Response.json(session);
    }
    if (path === '/v1/checkout/sessions') {
      const intent = new URL(url).searchParams.get('payment_intent');
      return Response.json({ data: [...sessions.values()].filter(s => s.payment_intent === intent), has_more: false });
    }
    const id = path.match(/^\/v1\/checkout\/sessions\/(cs_test_[a-zA-Z0-9]+)$/)?.[1];
    if (id && sessions.has(id)) return Response.json(sessions.get(id));
    throw new Error(`unexpected Stripe request ${url}`);
  };
  return { sessions, price, pay: id => {
    const session = sessions.get(id);
    session.payment_status = 'paid'; session.payment_intent = `pi_${id}`;
    return session;
  } };
}
async function signedWebhook(env, type, object) {
  const body = JSON.stringify({ type, livemode: false, data: { object: { ...object, livemode: false } } });
  const ts = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${body}`)));
  const sig = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
  return worker.fetch(new Request(`${BASE}/api/stripe/webhook`, {
    method: 'POST', headers: { 'stripe-signature': `t=${ts},v1=${sig}` }, body,
  }), env, {});
}
async function purchaseMiracle(env, code, cookie, currency = 'usd') {
  const result = await api(env, `/api/rooms/${code}/checkout`, { currency }, cookie);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.sessionId;
}

test('room art style persists and changes the actual Comfy character prompt', async () => {
  const expected = {
    'graphic-novel': /graphic-novel.*muted charcoal/i,
    manga: /Japanese manga.*monochrome/i,
    manhwa: /Korean manhwa webtoon.*color palette/i,
  };
  for (const [style, promptPattern] of Object.entries(expected)) {
    const env = harness(), submitted = [];
    env.__comfyFetch = async (url, init) => {
      assert.equal(new URL(url).pathname, '/prompt');
      submitted.push(JSON.parse(init.body).prompt);
      return Response.json({ prompt_id: 'style-test-design' });
    };
    const s = await setup(env, style);
    env.restart();
    const state = (await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state;
    assert.equal(state.artStyle, style);
    await env.tick(s.code);
    assert.equal(submitted.length, 1);
    assert.match(submitted[0].input_style.inputs.value, promptPattern);
    assert.match(submitted[0].input_identity.inputs.value, /Mara/);
  }
  const env = harness(), host = await register(env, 'stylehost');
  const bad = await api(env, '/api/rooms', { characterCount: 2, plot: 'The lighthouse needs a keeper before the tide arrives.', artStyle: 'anything' }, host);
  assert.equal(bad.status, 400);
});

test('account validation, case-insensitive uniqueness, session expiry and logout', async () => {
  const env = harness();
  assert.equal((await api(env, '/api/auth/register', { username: 'ab', password: PASSWORD })).status, 400);
  assert.equal((await api(env, '/api/auth/register', { username: 'alice', password: 'short' })).status, 400);
  const cookie = await register(env, 'Alice');
  const fresh = await worker.fetch(new Request(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'carlos', password: PASSWORD }),
  }), env, {});
  assert.match(fresh.headers.get('set-cookie'), /^pt_account=[^;]+; Path=\/api; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
  const secure = await worker.fetch(new Request('https://example.com/api/auth/register', {
    method: 'POST', headers: { origin: 'https://example.com', 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'secure', password: PASSWORD }),
  }), env, {});
  assert.match(secure.headers.get('set-cookie'), /; Secure; Max-Age=2592000$/);
  assert.equal((await api(env, '/api/auth/register', { username: 'ALICE', password: PASSWORD })).status, 409);
  assert.equal((await api(env, '/api/auth/login', { username: 'alice', password: 'incorrect password' })).status, 401);
  assert.equal((await api(env, '/api/auth/me', undefined, cookie)).data.user.username, 'Alice');
  assert.equal((await api(env, '/api/auth/me', undefined, 'pt_account=forged')).status, 401);
  const loggedOut = await api(env, '/api/auth/logout', {}, cookie);
  assert.equal(loggedOut.status, 200);
  assert.equal(loggedOut.cookie, 'pt_account=');
  assert.equal((await api(env, '/api/auth/me', undefined, cookie)).status, 401);
  const renewed = await api(env, '/api/auth/login', { username: 'ALICE', password: PASSWORD });
  assert.equal(renewed.status, 200);
  assert.equal(renewed.data.user.username, 'Alice');
  const token = renewed.cookie.slice('pt_account='.length);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  env.__dirRepoFor('directory').accountSessions.get(hex).expiresAt = Date.now() - 1;
  assert.equal((await api(env, '/api/auth/me', undefined, renewed.cookie)).status, 401);
});

test('repeated incorrect account logins are throttled', async () => {
  const env = harness();
  await register(env, 'target');
  for (let attempt = 0; attempt < 8; attempt++) {
    assert.equal((await api(env, '/api/auth/login', { username: 'target', password: 'incorrect credential' })).status, 401);
  }
  assert.equal((await api(env, '/api/auth/login', { username: 'target', password: PASSWORD })).status, 429);
});

test('only authenticated account owner sees private state and performs room actions', async () => {
  const env = harness(), s = await setup(env);
  const stranger = await register(env, 'stranger');
  assert.equal((await api(env, `/api/rooms/${s.code}`)).status, 401);
  assert.equal((await api(env, `/api/rooms/${s.code}/action`, { type: 'start' })).status, 401);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, stranger)).status, 403);
  assert.equal((await api(env, `/api/rooms/${s.code}/action`, { type: 'start' }, stranger)).status, 403);
  assert.equal((await api(env, `/api/rooms/${s.code}/qr`, undefined, s.a)).status, 403);
  const a = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state;
  const b = (await api(env, `/api/rooms/${s.code}`, undefined, s.b)).data.state;
  assert.notEqual(a.self.id, b.self.id);
  assert.equal(a.self.character.name, 'Mara');
  assert.equal(b.self.character.name, 'Eli');
  const bobAccount = (await api(env, '/api/auth/me', undefined, s.b)).data.user.id;
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a, { 'x-plot-tax-account-id': bobAccount })).data.state.self.id, a.self.id);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, undefined, { 'x-plot-tax-account-id': bobAccount })).status, 401);
  assert.equal((await api(env, '/api/rooms', { characterCount: 2, plot: 'A very long plot for this unauthenticated room.' })).status, 401);
  assert.equal((await api(env, `/api/rooms/${s.code}/join`, { nickname: 'Bad', character: { name: 'Bad', description: 'An anonymous character description.' } })).status, 401);
});

test('pre-account anonymous participants cannot be claimed with account login', async () => {
  const env = harness(), s = await setup(env);
  const repo = env.roomRepo(s.code);
  const oldSeat = repo.participants.find(p => p.nickname === 'Alice');
  oldSeat.account_id = null;
  repo.participants.find(p => p.role === 'host').account_id = null;
  const other = await register(env, 'someone');
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.host)).status, 403);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).status, 403);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, other)).status, 403);
  assert.equal((await api(env, `/api/rooms/${s.code}/join`, { nickname: 'New', character: { name: 'New', description: 'Another valid character description.' } }, other)).status, 409);
});

test('legacy directory entries stay persisted but do not reserve new room slots', async () => {
  const env = harness();
  const dir = env.__dirRepoFor('directory');
  for (const code of ['ABCDE', 'ABCDF', 'ABCDG', 'ABCDH', 'ABCDJ']) dir.rooms.set(code, null);
  const host = await register(env, 'host');
  const created = await api(env, '/api/rooms', { characterCount: 2, plot: 'A lighthouse emerges after decades of storms and uncertainty.', artStyle: 'graphic-novel' }, host);
  assert.equal(created.status, 200);
  assert.equal(dir.rooms.size, 6, 'old rows are not deleted');
  assert.deepEqual(dir.list(), [created.data.code]);
  const other = await register(env, 'other');
  const otherId = (await api(env, '/api/auth/me', undefined, other)).data.user.id;
  const close = accountId => env.DIRECTORY.get('directory').fetch(new Request('https://directory/close', {
    method: 'POST', body: JSON.stringify({ code: created.data.code, accountId }),
  }));
  await close(otherId);
  assert.deepEqual(dir.list(), [created.data.code], 'another account cannot release the room');
  assert.equal((await api(env, `/api/rooms/${created.data.code}/action`, { type: 'close' }, other)).status, 403);
  assert.equal((await api(env, `/api/rooms/${created.data.code}/action`, { type: 'close' }, host)).status, 200);
  assert.deepEqual(dir.list(), []);
  assert.equal(dir.rooms.size, 5, 'legacy rows remain preserved');
});

test('an account owns at most one character seat per room and login recovers that seat', async () => {
  const env = harness(), s = await setup(env);
  const attempted = await api(env, `/api/rooms/${s.code}/join`, {
    nickname: 'Another', character: { name: 'Another', description: 'A different explorer searching the coast.' },
  }, s.a);
  assert.equal(attempted.status, 409);
  assert.match(attempted.data.error, /account already has a seat/);
  const relogin = await api(env, '/api/auth/login', { username: 'ALICE', password: PASSWORD });
  assert.equal(relogin.status, 200);
  const state = (await api(env, `/api/rooms/${s.code}`, undefined, relogin.cookie)).data.state;
  assert.equal(state.joined, 2);
  assert.equal(state.self.character.name, 'Mara');
  assert.equal(state.self.id, (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.id);
  assert.equal((await s.act(s.host, 'start')).status, 200);
});

test('host recovers by account login, never through another account', async () => {
  const env = harness(), s = await setup(env);
  assert.equal((await api(env, `/api/rooms/${s.code}/host`, {})).status, 404);
  assert.equal((await s.act(s.a, 'start')).status, 403);
  const recovered = await api(env, '/api/auth/login', { username: 'HOST', password: PASSWORD });
  assert.equal(recovered.status, 200);
  const state = (await api(env, `/api/rooms/${s.code}`, undefined, recovered.cookie)).data.state;
  assert.equal(state.host, true);
  assert.equal(state.joined, 2);
  assert.equal(state.self.diary.length, 0);
  assert.equal((await s.act(recovered.cookie, 'start')).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.role, 'participant');
});

test('full lobby privately assigns one imposter before Start, including old full rooms', async () => {
  const env = harness(), s = await setup(env);
  const state = cookie => api(env, `/api/rooms/${s.code}`, undefined, cookie).then(r => r.data.state);
  const a = await state(s.a), b = await state(s.b), host = await state(s.host);
  assert.equal(a.phase, 'lobby');
  assert.equal(a.self.roleAssigned, true);
  assert.equal(b.self.roleAssigned, true);
  assert.equal(Number(a.self.imposter) + Number(b.self.imposter), 1);
  assert.equal(host.self.imposter, false);
  assert.equal(host.self.roleAssigned, false);
  const repo = env.roomRepo(s.code);
  repo.meta.delete('imposter'); repo.designs.clear(); // Mimic a full room created before the feature.
  env.restart();
  const restoredA = await state(s.a), restoredB = await state(s.b);
  assert.equal(Number(restoredA.self.imposter) + Number(restoredB.self.imposter), 1);
  assert.equal(restoredA.self.roleAssigned && restoredB.self.roleAssigned, true);
  assert.equal(restoredA.self.design.status, 'pending');
  assert.equal(restoredB.self.design.status, 'pending');
  assert.equal((await s.act(s.host, 'start')).status, 200);
  const after = await state(s.a);
  assert.equal(after.self.imposter, restoredA.self.imposter);
});

test('filled room submits distinct live Comfy designs and proxies only the owner sheet', async () => {
  const env = harness(), submitted = [], finished = new Set(), viewed = [];
  env.__comfyFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/prompt') {
      const body = JSON.parse(init.body);
      submitted.push(body);
      return Response.json({ prompt_id: `prompt-${submitted.length}-design` });
    }
    if (path.startsWith('/history/')) {
      const id = path.slice('/history/'.length);
      if (!finished.has(id)) return Response.json({});
      return Response.json({ [id]: { status: { completed: true, status_str: 'success' },
        outputs: { save_sheet: { images: [{ filename: `sheet-${id}.png`, subfolder: '', type: 'output' }] } } } });
    }
    if (path === '/view') {
      const filename = new URL(url).searchParams.get('filename');
      viewed.push(filename);
      return new Response(new TextEncoder().encode(filename), { headers: { 'content-type': 'image/png' } });
    }
    throw Error(`Unexpected Comfy request ${path}`);
  };
  const s = await setup(env), route = `/api/rooms/${s.code}/design`;
  const initial = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state;
  assert.equal(initial.phase, 'lobby');
  assert.equal(initial.self.design.status, 'pending');
  assert.equal((await api(env, route, undefined, s.a)).status, 404);
  await env.tick(s.code);
  assert.equal(submitted.length, 1);
  assert.match(submitted[0].prompt.input_identity.inputs.value, /Mara keeps a private map/);
  assert.equal(submitted[0].prompt.save_sheet.class_type, 'SaveImage');
  env.restart();
  await env.tick(s.code); // Still processing; restarting must not submit a duplicate.
  assert.equal(submitted.length, 1);
  finished.add('prompt-1-design');
  await env.tick(s.code);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.design.status, 'ready');
  await env.tick(s.code);
  assert.equal(submitted.length, 2);
  assert.match(submitted[1].prompt.input_identity.inputs.value, /Eli keeps a private map/);
  assert.notEqual(submitted[0].prompt.draft_sample_04.inputs.seed, submitted[1].prompt.draft_sample_04.inputs.seed);
  finished.add('prompt-2-design');
  await env.tick(s.code);
  const image = async (cookie, suffix = '') => worker.fetch(new Request(BASE + route + suffix, { headers: cookie ? { cookie } : {} }), env, {});
  const a = await image(s.a, '?filename=sheet-prompt-2-design.png'), b = await image(s.b), host = await image(s.host), guest = await image();
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.headers.get('content-type'), 'image/png');
  assert.notEqual(await a.text(), await b.text());
  assert.deepEqual(viewed, ['sheet-prompt-1-design.png', 'sheet-prompt-2-design.png']);
  assert.equal(host.status, 403);
  assert.equal(guest.status, 401);
});

test('ComfyUI outage keeps the design pending and retries automatically', async () => {
  const env = harness(), s = await setup(env);
  env.__comfyFetch = async () => { throw new Error('art server offline'); };
  await env.tick(s.code);
  const state = async () => (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.design;
  assert.equal((await state()).status, 'pending');
  let submitted = 0;
  env.__comfyFetch = async () => { submitted++; return Response.json({ prompt_id: 'recovered-design-123' }); };
  env.restart();
  await env.tick(s.code);
  assert.equal(submitted, 1);
  assert.equal((await state()).status, 'generating');
});

test('private diaries and secret imposter, anonymous published actions', async () => {
  const env = harness(), s = await setup(env);
  assert.equal((await s.act(s.a, 'start')).status, 403);
  assert.equal((await s.act(s.host, 'start')).status, 200);
  const a = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state;
  const b = (await api(env, `/api/rooms/${s.code}`, undefined, s.b)).data.state;
  assert.equal(Number(a.self.imposter) + Number(b.self.imposter), 1);
  const imposter = a.self.imposter ? s.a : s.b;
  assert.equal((await s.act(a.self.imposter ? s.b : s.a, 'sabotage', 'Shift the road signs')).status, 403);
  assert.equal((await s.act(imposter, 'sabotage', 'Shift the road signs')).status, 200);
  assert.equal((await s.act(imposter, 'sabotage', 'Shift them again')).status, 409);
  assert.equal((await s.act(s.host, 'publish')).status, 409, 'all free actions required');
  assert.equal((await s.act(s.a, 'submit', 'Mara maps the tide')).status, 200);
  assert.equal((await s.act(s.a, 'submit', 'Mara changes her mind')).status, 409);
  assert.equal((await s.act(s.b, 'submit', 'Eli watches the pier')).status, 200);
  const published = (await s.act(s.host, 'publish')).data.state;
  assert.equal(published.history[0].actions.length, 3);
  assert.ok(!JSON.stringify(published.history).includes('p_'));
  assert.ok(!JSON.stringify(published).includes('Shift them again'));
  assert.deepEqual((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.diary.map(x => x.text).includes('Eli watches the pier'), false);
  env.restart();
  const reloaded = (await api(env, `/api/rooms/${s.code}`, undefined, s.b)).data.state;
  assert.deepEqual(reloaded.history, published.history);
  assert.equal(reloaded.self.imposter, b.self.imposter);
});

test('published comic backfills old pages, resumes after restart, and serves only room members', async () => {
  const env = harness(), s = await setup(env), submissions = [], uploads = [], stories = [];
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  env.UNSLOTH_MODEL = 'Qwen4';
  env.UNSLOTH_API_KEY = 'test-key';
  env.UNSLOTH_BASE_URL = 'https://qwen.example';
  env.__qwenFetch = async (_url, init) => {
    const story = JSON.parse(JSON.parse(init.body).messages[1].content);
    stories.push(story);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ panels:
      Array.from({ length: 4 }, (_, i) => ({ actor: i % 2 ? 'Eli' : 'Mara', caption: `Event ${i}`, scene: `Mara opens the door ${i}` })) }) } }] });
  };
  env.__comfyFetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/prompt') {
      const prompt = JSON.parse(init.body).prompt;
      submissions.push(prompt);
      return Response.json({ prompt_id: `comic-prompt-${submissions.length}` });
    }
    if (path.startsWith('/history/')) {
      const id = path.slice('/history/'.length);
      const graph = submissions[Number(id.split('-').at(-1)) - 1];
      const outputs = graph['9'] ? { '9': { images: [{ filename: 'four-panels.png', type: 'output', subfolder: '' }] } } :
        Object.fromEntries(['save_01', 'save_04', 'save_09'].map((node, i) =>
          [node, { images: [{ filename: `character-${id}-${i}.png`, type: 'output', subfolder: '' }] }]));
      return Response.json({ [id]: { status: { completed: true, status_str: 'success' }, outputs } });
    }
    if (path === '/view') return new Response(png, { headers: { 'content-type': 'image/png' } });
    if (path === '/upload/image') {
      const name = init.body.get('image').name;
      uploads.push(name);
      return Response.json({ name });
    }
    throw new Error(`unexpected Comfy request: ${path}`);
  };
  await s.act(s.host, 'start');
  await s.act(s.a, 'submit', 'Mara maps the tide');
  await s.act(s.b, 'submit', 'Eli watches the pier');
  await s.act(s.host, 'publish');
  const old = JSON.parse(env.roomRepo(s.code).getMeta('history'));
  delete old[0].comicStatus;
  env.roomRepo(s.code).setMeta('history', JSON.stringify(old));
  await s.act(s.host, 'next');
  const backfilled = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state;
  assert.equal(backfilled.phase, 'collecting');
  assert.equal(backfilled.history[0].comicStatus, 'pending');
  const url = `/api/rooms/${s.code}/comic?page=1`;
  assert.equal((await api(env, url, undefined, s.a)).status, 404);
  assert.equal((await worker.fetch(new Request(BASE + url), env, {})).status, 401);
  const outsider = await register(env, 'outsider');
  assert.equal((await api(env, url, undefined, outsider)).status, 403);
  await env.tick(s.code);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].actions.some(action => action.text === 'Mara maps the tide'), true);
  assert.equal(JSON.stringify(stories[0]).includes('participant_id'), false);
  env.restart();
  for (let i = 0; i < 20; i++) {
    await env.tick(s.code);
    if ((await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state.history[0].comicStatus === 'ready') break;
  }
  assert.equal(uploads.length, 9);
  assert.equal(new Set(uploads).size, 9);
  assert.equal(submissions.length, 4, 'three character graphs and one assembled page graph');
  const finished = (await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state;
  assert.equal(finished.history[0].comicStatus, 'ready');
  assert.equal(finished.history[0].comicUrl, url);
  assert.deepEqual(finished.history[0].actions, backfilled.history[0].actions);
  const image = await worker.fetch(new Request(BASE + url, { headers: { cookie: s.b } }), env, {});
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), png);
  env.restart();
  assert.equal((await worker.fetch(new Request(BASE + url, { headers: { cookie: s.host } }), env, {})).status, 200);
  await s.act(s.a, 'submit', 'Mara steers toward shore');
  await s.act(s.b, 'submit', 'Eli signals the keeper');
  await s.act(s.host, 'publish');
  for (let i = 0; i < 8; i++) {
    await env.tick(s.code);
    if ((await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state.history[1].comicStatus === 'ready') break;
  }
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state.history[1].comicStatus, 'ready');
  assert.equal(uploads.length, 9, 'later pages reuse completed room references');
  assert.equal(submissions.length, 5, 'later page submits only its page graph');
});

test('invalid storyboard produces an error and host can retry without losing the published text', async () => {
  const env = harness(), s = await setup(env);
  env.UNSLOTH_MODEL = 'Qwen4';
  env.UNSLOTH_API_KEY = 'test-key';
  env.UNSLOTH_BASE_URL = 'https://qwen.example';
  env.__qwenFetch = async () => Response.json({ choices: [{ message: { content: '{\"panels\":[]}' } }] });
  await s.act(s.host, 'start');
  await s.act(s.a, 'submit', 'Mara checks the tide');
  await s.act(s.b, 'submit', 'Eli lights the lamp');
  const original = (await s.act(s.host, 'publish')).data.state.history[0].actions;
  await env.tick(s.code);
  const before = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.history[0];
  assert.equal(before.comicStatus, 'error');
  assert.deepEqual(before.actions, original);
  assert.equal((await s.act(s.a, 'retryComic', undefined)).status, 403);
  const retry = await api(env, `/api/rooms/${s.code}/action`, { type: 'retryComic', page: 1 }, s.host);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.state.history[0].comicStatus, 'pending');
  assert.deepEqual(retry.data.state.history[0].actions, original);
});

test('four-player storyboard receives the full cast but references only its three actors', async () => {
  const env = harness(), s = await setup(env, 'graphic-novel', 4), seen = [];
  env.UNSLOTH_MODEL = 'Qwen4';
  env.UNSLOTH_API_KEY = 'test-key';
  env.UNSLOTH_BASE_URL = 'https://qwen.example';
  env.__qwenFetch = async (_url, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    seen.push(payload);
    const names = seen.length === 1 ? ['Mara', 'Eli', 'Zara', 'Niko'] : ['Niko', 'Mara', 'Zara', 'Niko'];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ panels: names.map((actor, i) =>
      ({ actor, caption: `Panel ${i}`, scene: `${actor} moves the lantern ${i}` })) }) } }] });
  };
  const prompts = [];
  env.__comfyFetch = async (url, init) => {
    assert.equal(new URL(url).pathname, '/prompt');
    prompts.push(JSON.parse(init.body).prompt);
    return Response.json({ prompt_id: 'four-player-reference-1' });
  };
  await s.act(s.host, 'start');
  for (const [cookie, text] of [[s.a, 'Mara maps the tide'], [s.b, 'Eli watches the pier'],
    [s.extras[0], 'Zara raises the signal'], [s.extras[1], 'Niko turns the wheel']]) {
    await s.act(cookie, 'submit', text);
  }
  await s.act(s.host, 'publish');
  await env.tick(s.code);
  assert.deepEqual(seen[0].characters.map(c => c.name), ['Mara', 'Eli', 'Zara', 'Niko']);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state.history[0].comicStatus, 'error');
  await api(env, `/api/rooms/${s.code}/action`, { type: 'retryComic', page: 1 }, s.host);
  await env.tick(s.code);
  await env.tick(s.code);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].input_identity.inputs.value, /^Niko\./, 'first reference belongs to the storyboard actor, not the first room seat');
});
test('transient Qwen outage retries from durable pending comic state', async () => {
  const env = harness(), s = await setup(env);
  env.UNSLOTH_MODEL = 'Qwen4';
  env.UNSLOTH_API_KEY = 'test-key';
  env.UNSLOTH_BASE_URL = 'https://qwen.example';
  let calls = 0;
  env.__qwenFetch = async () => { calls++; throw new Error('offline'); };
  await s.act(s.host, 'start');
  await s.act(s.a, 'submit', 'Mara maps the tide');
  await s.act(s.b, 'submit', 'Eli watches the pier');
  await s.act(s.host, 'publish');
  await env.tick(s.code);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.host)).data.state.history[0].comicStatus, 'generating');
  env.restart();
  await env.tick(s.code);
  assert.equal(calls, 2);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.history[0].comicStatus, 'generating');
});


test('one paid Miracle is granted once, spent once, and capped at two per ten pages', async () => {
  const env = harness();
  const s = await setup(env); await s.act(s.host, 'start');
  assert.equal((await s.act(s.a, 'miracle', 'A wave parts for me')).status, 402);
  assert.equal((await api(env, `/api/rooms/${s.code}/offer`, undefined, s.a)).status, 503);
  const stripe = fakeStripe(env);
  const offer = await api(env, `/api/rooms/${s.code}/offer`, undefined, s.a);
  assert.deepEqual(offer.data.offer.prices, [{ currency: 'usd', amount: 149 }, { currency: 'jpy', amount: 150 }]);
  assert.equal((await api(env, `/api/rooms/${s.code}/checkout`, { currency: 'eur' }, s.a)).status, 400);
  const id = await purchaseMiracle(env, s.code, s.a, 'jpy');
  assert.equal(stripe.sessions.get(id).amount_total, 150);
  assert.equal((await api(env, `/api/rooms/${s.code}/purchase?session_id=${id}`, undefined, s.b)).status, 404);
  assert.equal((await api(env, `/api/rooms/${s.code}/purchase?session_id=${id}`, undefined, s.a)).data.status, 'pending');
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 0);
  const paid = stripe.pay(id);
  assert.equal((await signedWebhook(env, 'checkout.session.completed', paid)).status, 200);
  assert.equal((await signedWebhook(env, 'checkout.session.completed', paid)).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}/purchase?session_id=${id}`, undefined, s.a)).data.status, 'confirmed');
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 1);
  const first = await s.act(s.a, 'miracle', 'A wave parts for me');
  assert.equal(first.status, 200);
  assert.equal(first.data.state.self.miracles, 0);
  assert.equal((await s.act(s.a, 'miracle', 'Another miracle')).status, 402);
  const secondId = await purchaseMiracle(env, s.code, s.a);
  assert.equal((await signedWebhook(env, 'checkout.session.completed', stripe.pay(secondId))).status, 200);
  for (let page = 1; page <= 10; page++) {
    if (page === 2) assert.equal((await s.act(s.a, 'miracle', 'A second small miracle')).status, 200);
    if (page === 3) {
      const thirdId = await purchaseMiracle(env, s.code, s.a);
      assert.equal((await signedWebhook(env, 'checkout.session.completed', stripe.pay(thirdId))).status, 200);
      assert.equal((await s.act(s.a, 'miracle', 'Attempt to buy the plot')).status, 409);
    }
    await s.act(s.a, 'submit', `Mara action ${page}`);
    await s.act(s.b, 'submit', `Eli action ${page}`);
    await s.act(s.host, 'publish');
    if (page < 10) await s.act(s.host, 'next');
  }
  await s.act(s.host, 'next');
  const next = await s.act(s.a, 'miracle', 'The weather bends once more');
  assert.equal(next.status, 200);
  assert.equal(next.data.state.self.spentThisWindow, 1);
  assert.equal(next.data.state.self.miracles, 0);
});

// The two free actions and two paid suggestions can arrive in any order;
// publication remains anonymous and neither player's token leaks.
test('every action ordering preserves free-player parity and private Miracle balances', async () => {
  const events = [['a', 'submit'], ['b', 'submit'], ['a', 'miracle'], ['b', 'miracle']];
  function* permutations(items, prefix = []) {
    if (!items.length) { yield prefix; return; }
    for (let i = 0; i < items.length; i++) yield* permutations(items.filter((_, j) => j !== i), [...prefix, items[i]]);
  }
  let checked = 0;
  for (const order of permutations(events)) {
    const env = harness(); const stripe = fakeStripe(env);
    const s = await setup(env); await s.act(s.host, 'start');
    const idA = await purchaseMiracle(env, s.code, s.a);
    const idB = await purchaseMiracle(env, s.code, s.b);
    assert.equal((await signedWebhook(env, 'checkout.session.completed', stripe.pay(idA))).status, 200);
    assert.equal((await signedWebhook(env, 'checkout.session.completed', stripe.pay(idB))).status, 200);
    for (const [who, type] of order) {
      const response = await s.act(s[who], type, `${who} ${type} ${checked}`);
      assert.equal(response.status, 200, `${checked}: ${who}/${type}`);
    }
    const published = (await s.act(s.host, 'publish')).data.state;
    assert.equal(published.history[0].actions.length, 4);
    assert.equal(published.history[0].actions.filter(x => x.miracle).length, 2);
    assert.ok(!JSON.stringify(published.history).includes('participantId'));
    assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 0);
    assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.b)).data.state.self.miracles, 0);
    checked++;
  }
  assert.equal(checked, 24);
});

test('forged, unknown, and mismatched paid events grant no Miracle', async () => {
  const env = harness(); const stripe = fakeStripe(env);
  const s = await setup(env);
  const id = await purchaseMiracle(env, s.code, s.a);
  const badSignature = new Request(`${BASE}/api/stripe/webhook`, {
    method: 'POST', headers: { 'stripe-signature': `t=${Math.floor(Date.now()/1000)},v1=${'0'.repeat(64)}` }, body: '{}' });
  assert.equal((await worker.fetch(badSignature, env, {})).status, 400);
  assert.equal((await signedWebhook(env, 'checkout.session.completed',
    { id: 'cs_test_unknown', metadata: stripe.sessions.get(id).metadata })).status, 502);
  const session = stripe.pay(id);
  session.line_items.data[0].price = { ...stripe.price, id: 'price_wrong' };
  assert.equal((await signedWebhook(env, 'checkout.session.completed', session)).status, 400);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 0);
  session.line_items.data[0].price = stripe.price;
  assert.equal((await signedWebhook(env, 'checkout.session.completed', session)).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 1);
});

test('delayed failure, full refund, and closed-room late payment never grant unusable tokens', async () => {
  const env = harness(); const stripe = fakeStripe(env);
  const s = await setup(env); await s.act(s.host, 'start');
  const failedId = await purchaseMiracle(env, s.code, s.a);
  assert.equal((await signedWebhook(env, 'checkout.session.async_payment_failed', stripe.sessions.get(failedId))).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}/purchase?session_id=${failedId}`, undefined, s.a)).data.status, 'canceled');
  const spentId = await purchaseMiracle(env, s.code, s.a);
  const unusedId = await purchaseMiracle(env, s.code, s.a);
  for (const id of [spentId, unusedId]) {
    assert.equal((await signedWebhook(env, 'checkout.session.completed', stripe.pay(id))).status, 200);
  }
  assert.equal((await s.act(s.a, 'miracle', 'I suggest the light returns')).status, 200);
  const spent = stripe.sessions.get(spentId);
  const refund = session => ({ id: 'ch_test_refund', payment_intent: session.payment_intent,
    refunded: true, amount: session.amount_total, amount_refunded: session.amount_total, currency: session.currency });
  assert.equal((await signedWebhook(env, 'charge.refunded', refund(spent))).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 1,
    'refunding a used Miracle does not take a different purchase');
  assert.equal((await signedWebhook(env, 'charge.refunded', refund(stripe.sessions.get(unusedId)))).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 0);
  const lateId = await purchaseMiracle(env, s.code, s.a);
  assert.equal((await s.act(s.host, 'close')).status, 200);
  assert.equal((await signedWebhook(env, 'checkout.session.completed', stripe.pay(lateId))).status, 409);
  const status = (await api(env, `/api/rooms/${s.code}/purchase?session_id=${lateId}`, undefined, s.a)).data;
  assert.equal(status.status, 'pending');
  assert.equal(status.refundRequired, true);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.miracles, 0);
});
