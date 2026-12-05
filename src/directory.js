// Singleton Directory Durable Object: the single authority for the global cap
// of five open rooms. All admission is serialized through this one object; no
// counters live in Workers memory, KV, or the browser.

import { ApiError, MAX_ROOMS, json, readJsonBody } from './util.js';
import { DurableObjectBase as DurableObject } from './do-base.js';

const CREATE_Q = `INSERT INTO open_rooms (code, opened_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM open_rooms) < ? AND NOT EXISTS (SELECT 1 FROM open_rooms WHERE code = ?) RETURNING code`;

export class Directory extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.state = state;
    this.env = env;
    this.#db = env.__dirRepoFor ? env.__dirRepoFor(String(state.id)) : new SqlDirRepo(state.storage.sql);
  }
  #db;

  async fetch(req) {
    const path = new URL(req.url).pathname;
    try {
      if (req.method === 'POST' && path === '/create') {
        const { code } = await readJsonBody(req);
        if (typeof code !== 'string' || !/^[A-Z2-9]{5}$/.test(code)) throw new ApiError(400, 'bad code');
        const result = this.state.storage.transactionSync(() => {
          if (this.#db.has(code)) return 'duplicate';
          return this.#db.create(code, MAX_ROOMS) ? 'ok' : 'limit';
        });
        if (result === 'ok') return json(200, { ok: true });
        return json(409, result === 'duplicate'
          ? { error: 'code collision', retry: true } // astronomically rare; worker retries with a fresh code
          : { error: roomLimitError() });
      }
      if (req.method === 'POST' && path === '/close') {
        const { code } = await readJsonBody(req);
        this.state.storage.transactionSync(() => this.#db.close(code));
        return json(200, { ok: true });
      }
      if (req.method === 'GET' && path === '/status') return json(200, { open: this.#db.list() });
      throw new ApiError(404, 'not found');
    } catch (err) {
      if (err instanceof ApiError) return json(err.status, { error: err.message });
      throw err;
    }
  }
}

export function roomLimitError() {
  return `all ${MAX_ROOMS} open rooms are in use; ask a host to close one`;
}

class SqlDirRepo {
  constructor(sql) {
    this.sql = sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS open_rooms (code TEXT PRIMARY KEY, opened_at INTEGER NOT NULL)`);
  }
  create(code, max) {
    return Array.from(this.sql.exec(CREATE_Q, code, Date.now(), max, code)).length > 0;
  }
  has(code) {
    return Array.from(this.sql.exec(`SELECT 1 FROM open_rooms WHERE code = ?`, code)).length > 0;
  }
  close(code) {
    this.sql.exec(`DELETE FROM open_rooms WHERE code = ?`, code);
  }
  list() {
    return Array.from(this.sql.exec(`SELECT code FROM open_rooms ORDER BY opened_at`)).map((r) => r.code);
  }
}
