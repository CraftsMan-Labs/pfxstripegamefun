import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { Room, Directory } from './worker.js';

const BASE = 'http://localhost:8787';
class MemoryRoom {
  meta = new Map(); participants = []; sessions = new Map(); characters = new Map(); designs = new Map(); actions = []; payments = new Set();
  getMeta(k) { return this.meta.get(k) ?? null; }
  setMeta(k, v) { this.meta.set(k, String(v)); }
  listParticipants() { return this.participants.map(p => ({ ...p })); }
  getParticipant(id) { const p = this.participants.find(x => x.id === id); return p ? { ...p } : null; }
  addParticipant(id, nickname, role) { this.participants.push({ id, nickname, role, credits: 0 }); }
  seatCount() { return this.participants.length; }
  creditDelta(id, n) { this.participants.find(p => p.id === id).credits += n; }
  addSession(hash, id) { this.sessions.set(hash, id); }
  getSession(hash) { const id = this.sessions.get(hash); return id ? { participant_id: id } : null; }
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
  fulfill(session, participant, credits) { if (this.payments.has(session)) return false; this.payments.add(session); return true; }
}
class MemoryDirectory {
  rooms = new Set();
  has(code) { return this.rooms.has(code); }
  create(code, cap) { if (this.rooms.size >= cap || this.rooms.has(code)) return false; this.rooms.add(code); return true; }
  close(code) { this.rooms.delete(code); }
  list() { return [...this.rooms]; }
}
function harness() {
  const rooms = new Map(), dirs = new Map(), instances = new Map(), alarms = new Map();
  const env = { HOST_PASSWORD: 'host-test', DEMO_PASSWORD: 'guest-test' };
  const state = id => ({ id: { toString: () => id }, storage: {
    transactionSync: fn => fn(),
    getAlarm: async () => alarms.get(id) ?? null,
    setAlarm: async time => { alarms.set(id, time); },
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
async function setup(env, artStyle = 'graphic-novel') {
  const created = await api(env, '/api/rooms', { password: 'host-test', characterCount: 2, plot: 'The lighthouse is dark and the island needs a keeper before the tide arrives.', artStyle });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const code = created.data.code;
  const join = (nickname, name) => api(env, `/api/rooms/${code}/join`, { nickname, password: 'guest-test', character: { name, description: `${name} keeps a private map of the coast.` } });
  const a = await join('Alice', 'Mara'), b = await join('Bob', 'Eli');
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const act = (cookie, type, text) => api(env, `/api/rooms/${code}/action`, { type, ...(text === undefined ? {} : { text }) }, cookie);
  return { code, host: created.cookie, a: a.cookie, b: b.cookie, act };
}
async function signedWebhook(env, code, participant, session = 'cs_test_123') {
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: session, mode: 'payment', payment_status: 'paid', metadata: { room: code, participant, credits: '10' } } } });
  const ts = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${body}`)));
  const sig = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
  const req = new Request(`${BASE}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${ts},v1=${sig}` }, body });
  return worker.fetch(req, env, {});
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
  const env = harness();
  const bad = await api(env, '/api/rooms', { password: 'host-test', characterCount: 2, plot: 'The lighthouse needs a keeper before the tide arrives.', artStyle: 'anything' });
  assert.equal(bad.status, 400);
});

test('a browser session cannot silently claim a second character seat', async () => {
  const env = harness(), s = await setup(env);
  const attempted = await api(env, `/api/rooms/${s.code}/join`, {
    nickname: 'Another', password: 'guest-test',
    character: { name: 'Another', description: 'A different explorer searching the coast.' },
  }, s.a);
  assert.equal(attempted.status, 409);
  assert.match(attempted.data.error, /separate browser profile|private window/i);
  const state = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state;
  assert.equal(state.joined, 2);
  assert.equal(state.self.character.name, 'Mara');
  assert.equal((await s.act(s.host, 'start')).status, 200);
});

test('host can recover an existing room from a new browser without recreating it', async () => {
  const env = harness(), s = await setup(env);
  const path = `/api/rooms/${s.code}/host`;
  const wrong = await api(env, path, { password: 'wrong' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.cookie, undefined);
  const player = await api(env, path, { password: 'host-test' }, s.a);
  assert.equal(player.status, 409, 'a player profile must retain its own session');
  const recovered = await api(env, path, { password: 'host-test' });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.data.state.host, true);
  assert.equal(recovered.data.state.joined, 2);
  assert.equal(recovered.data.state.self.diary.length, 0);
  assert.ok(recovered.cookie);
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

test('paid miracles debit once and cap at four credits in every ten-page window', async () => {
  const env = harness(); env.STRIPE_WEBHOOK_SECRET = 'whsec-local-test';
  const s = await setup(env); await s.act(s.host, 'start');
  const playerId = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.id;
  assert.equal((await s.act(s.a, 'miracle', 'A wave parts for me')).status, 402);
  assert.equal((await api(env, `/api/rooms/${s.code}/checkout`, {}, s.a)).status, 503);
  const signed = await signedWebhook(env, s.code, playerId);
  assert.equal(signed.status, 200, await signed.text());
  assert.equal((await signedWebhook(env, s.code, playerId)).status, 200);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.credits, 10, 'replayed payment never credits twice');
  const first = await s.act(s.a, 'miracle', 'A wave parts for me');
  assert.equal(first.status, 200);
  assert.equal(first.data.state.self.credits, 8);
  assert.equal((await s.act(s.a, 'miracle', 'Another miracle')).status, 409, 'one miracle per page');
  for (let page = 1; page <= 10; page++) {
    if (page === 2) assert.equal((await s.act(s.a, 'miracle', 'A second small miracle')).status, 200);
    if (page === 3) assert.equal((await s.act(s.a, 'miracle', 'Attempt to buy the plot')).status, 409);
    await s.act(s.a, 'submit', `Mara action ${page}`);
    await s.act(s.b, 'submit', `Eli action ${page}`);
    await s.act(s.host, 'publish');
    if (page < 10) await s.act(s.host, 'next');
  }
  // Page 10 is still published. The new window begins on page 11.
  await s.act(s.host, 'next');
  assert.equal((await s.act(s.a, 'miracle', 'The weather bends once more')).status, 200);
  const state = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state;
  assert.equal(state.page, 11);
  assert.equal(state.self.spentThisWindow, 2);
  assert.equal(state.self.credits, 4);
});

// Exhaustively enumerate every ordering of two free actions and two paid
// miracles. This is a bounded state check (2 players, one page, 4! schedules),
// not a proof for arbitrary room sizes or external Stripe delivery.
test('bounded interleaving check: every action schedule preserves anonymity and balances', async () => {
  const events = [['a', 'submit'], ['b', 'submit'], ['a', 'miracle'], ['b', 'miracle']];
  function* permutations(items, prefix = []) {
    if (!items.length) { yield prefix; return; }
    for (let i = 0; i < items.length; i++) yield* permutations(items.filter((_, j) => j !== i), [...prefix, items[i]]);
  }
  let checked = 0;
  for (const order of permutations(events)) {
    const env = harness(); env.STRIPE_WEBHOOK_SECRET = 'whsec-local-test';
    const s = await setup(env); await s.act(s.host, 'start');
    const ida = (await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.id;
    const idb = (await api(env, `/api/rooms/${s.code}`, undefined, s.b)).data.state.self.id;
    assert.equal((await signedWebhook(env, s.code, ida, `cs_test_a${checked}`)).status, 200);
    assert.equal((await signedWebhook(env, s.code, idb, `cs_test_b${checked}`)).status, 200);
    for (const [who, type] of order) {
      const response = await s.act(s[who], type, `${who} ${type} ${checked}`);
      assert.equal(response.status, 200, `${checked}: ${who}/${type}`);
    }
    const published = (await s.act(s.host, 'publish')).data.state;
    assert.equal(published.history[0].actions.length, 4);
    assert.equal(published.history[0].actions.filter(x => x.miracle).length, 2);
    assert.ok(!JSON.stringify(published.history).includes('participantId'));
    assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.credits, 8);
    assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.b)).data.state.self.credits, 8);
    checked++;
  }
  assert.equal(checked, 24);
});

test('forged payment event cannot grant credits', async () => {
  const env = harness(); env.STRIPE_WEBHOOK_SECRET = 'whsec-local-test';
  const s = await setup(env);
  const req = new Request(`${BASE}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${Math.floor(Date.now()/1000)},v1=${'0'.repeat(64)}` }, body: '{}' });
  const response = await worker.fetch(req, env, {});
  assert.equal(response.status, 400);
  assert.equal((await api(env, `/api/rooms/${s.code}`, undefined, s.a)).data.state.self.credits, 0);
});
