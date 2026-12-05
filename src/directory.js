// Singleton Directory Durable Object: the single authority for the global cap
// of five open rooms. All admission is serialized through this one object; no
// counters live in Workers memory, KV, or the browser.

import { ACCOUNT_COOKIE, ApiError, MAX_ROOMS, accountCookie, clearAccountCookie, clientIp, json, makeThrottle, parseCookies, randomToken, readJsonBody, sha256Hex } from './util.js';
import { newSalt, passwordHash, passwordMatches } from './auth.js';
import { DurableObjectBase as DurableObject } from './do-base.js';

const CREATE_Q = `INSERT INTO open_rooms (code, opened_at, owner_account_id) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM open_rooms WHERE owner_account_id IS NOT NULL) < ? AND NOT EXISTS (SELECT 1 FROM open_rooms WHERE code = ?) RETURNING code`;

export class Directory extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.state = state;
    this.env = env;
    this.#db = env.__dirRepoFor ? env.__dirRepoFor(String(state.id)) : new SqlDirRepo(state.storage.sql);
    this.loginThrottle = makeThrottle();
  }
  #db;

  async fetch(req) {
    const path = new URL(req.url).pathname;
    try {
      if (path.startsWith('/auth/')) return await this.auth(req, path);
      if (req.method === 'POST' && path === '/create') {
        const { code, accountId } = await readJsonBody(req);
        if (typeof code !== 'string' || !/^[A-Z2-9]{5}$/.test(code)) throw new ApiError(400, 'bad code');
        if (typeof accountId !== 'string' || !this.#db.getUserById(accountId)) throw new ApiError(401, 'sign in first');
        const result = this.state.storage.transactionSync(() => {
          if (this.#db.has(code)) return 'duplicate';
          return this.#db.create(code, MAX_ROOMS, accountId) ? 'ok' : 'limit';
        });
        if (result === 'ok') return json(200, { ok: true });
        return json(409, result === 'duplicate'
          ? { error: 'code collision', retry: true } // astronomically rare; worker retries with a fresh code
          : { error: roomLimitError() });
      }
      if (req.method === 'POST' && path === '/close') {
        const { code, accountId } = await readJsonBody(req);
        if (typeof accountId !== 'string') throw new ApiError(401, 'sign in first');
        this.state.storage.transactionSync(() => this.#db.close(code, accountId));
        return json(200, { ok: true });
      }
      if (req.method === 'GET' && path === '/status') return json(200, { open: this.#db.list() });
      throw new ApiError(404, 'not found');
    } catch (err) {
      if (err instanceof ApiError) return json(err.status, { error: err.message });
      throw err;
    }
  }
  async auth(req, path) {
    if (req.method === 'POST' && path === '/auth/register') {
      const { username, password } = await readJsonBody(req);
      if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,32}$/.test(username)) throw new ApiError(400, 'username must be 3-32 letters, numbers, or underscores');
      if (typeof password !== 'string' || password.length < 12) throw new ApiError(400, 'password must be at least 12 characters');
      const salt = newSalt();
      const hash = await passwordHash(password, salt);
      const user = { id: crypto.randomUUID(), username };
      if (!this.#db.addUser(user.id, username, salt, hash)) throw new ApiError(409, 'username already taken');
      return this.issueSession(user, req, 201);
    }
    if (req.method === 'POST' && path === '/auth/login') {
      const { username, password } = await readJsonBody(req);
      if (typeof username !== 'string' || typeof password !== 'string') throw new ApiError(400, 'username and password required');
      const key = clientIp(req);
      const ipLimit = this.loginThrottle(`ip:${key}`);
      const userLimit = this.loginThrottle(`user:${username.toLowerCase()}`);
      if (ipLimit.blocked || userLimit.blocked) throw new ApiError(429, 'too many incorrect attempts; try again later');
      const user = this.#db.getUser(username);
      if (!user || !(await passwordMatches(password, user.salt, user.password_hash))) {
        ipLimit.fail(); userLimit.fail();
        throw new ApiError(401, 'invalid username or password');
      }
      ipLimit.clear(); userLimit.clear();
      return this.issueSession(user, req);
    }
    const token = parseCookies(req)[ACCOUNT_COOKIE];
    const user = token ? this.#db.getAccountSession(await sha256Hex(token)) : null;
    if (req.method === 'POST' && path === '/auth/logout') {
      if (token) this.#db.deleteAccountSession(await sha256Hex(token));
      return json(200, { ok: true }, { 'set-cookie': clearAccountCookie(req.url) });
    }
    if (req.method === 'GET' && (path === '/auth/me' || path === '/auth/session')) {
      if (!user) throw new ApiError(401, 'sign in first');
      return json(200, { user: { id: user.id, username: user.username } });
    }
    throw new ApiError(404, 'not found');
  }
  async issueSession(user, req, status = 200) {
    const token = randomToken();
    this.#db.addAccountSession(await sha256Hex(token), user.id, Date.now() + 30 * 86400000);
    return json(status, { user: { id: user.id, username: user.username } }, { 'set-cookie': accountCookie(token, req.url) });
  }
}

export function roomLimitError() {
  return `all ${MAX_ROOMS} open rooms are in use; ask a host to close one`;
}

class SqlDirRepo {
  constructor(sql) {
    this.sql = sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS open_rooms (code TEXT PRIMARY KEY, opened_at INTEGER NOT NULL, owner_account_id TEXT)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, salt TEXT NOT NULL, password_hash TEXT NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS account_sessions (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`);
    if (![...sql.exec('PRAGMA table_info(open_rooms)')].some(column => column.name === 'owner_account_id')) {
      sql.exec('ALTER TABLE open_rooms ADD COLUMN owner_account_id TEXT');
    }
  }
  create(code, max, accountId) {
    return Array.from(this.sql.exec(CREATE_Q, code, Date.now(), accountId, max, code)).length > 0;
  }
  has(code) {
    return Array.from(this.sql.exec(`SELECT 1 FROM open_rooms WHERE code = ?`, code)).length > 0;
  }
  close(code, accountId) {
    this.sql.exec(`DELETE FROM open_rooms WHERE code = ? AND owner_account_id = ?`, code, accountId);
  }
  list() {
    return Array.from(this.sql.exec(`SELECT code FROM open_rooms WHERE owner_account_id IS NOT NULL ORDER BY opened_at`)).map((r) => r.code);
  }
  addUser(id, username, salt, hash) {
    return Array.from(this.sql.exec('INSERT INTO accounts (id,username,salt,password_hash) VALUES (?,?,?,?) ON CONFLICT DO NOTHING RETURNING id', id, username, salt, hash)).length > 0;
  }
  getUser(username) {
    return Array.from(this.sql.exec('SELECT id,username,salt,password_hash FROM accounts WHERE username=?', username))[0] ?? null;
  }
  getUserById(id) {
    return Array.from(this.sql.exec('SELECT id FROM accounts WHERE id=?', id))[0] ?? null;
  }
  addAccountSession(hash, id, expiresAt) {
    this.sql.exec('INSERT INTO account_sessions (token_hash,account_id,expires_at) VALUES (?,?,?)', hash, id, expiresAt);
  }
  getAccountSession(hash) {
    return Array.from(this.sql.exec('SELECT a.id,a.username FROM account_sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?', hash, Date.now()))[0] ?? null;
  }
  deleteAccountSession(hash) {
    this.sql.exec('DELETE FROM account_sessions WHERE token_hash=?', hash);
  }
}
