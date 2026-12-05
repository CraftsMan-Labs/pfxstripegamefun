// Synchronous SQLite access: all multi-record changes run inside Room's transactionSync.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS participants (id TEXT PRIMARY KEY, nickname TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('host','participant')), credits INTEGER NOT NULL DEFAULT 0 CHECK(credits >= 0), account_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS characters (participant_id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS actions (participant_id TEXT NOT NULL, page INTEGER NOT NULL CHECK(page > 0), kind TEXT NOT NULL CHECK(kind IN ('action','miracle','sabotage')), text TEXT NOT NULL, PRIMARY KEY (participant_id,page,kind))`,
  `CREATE TABLE IF NOT EXISTS character_designs (participant_id TEXT PRIMARY KEY, status TEXT NOT NULL, prompt_id TEXT, started_at INTEGER, filename TEXT, subfolder TEXT, type TEXT, message TEXT)`,
  `CREATE TABLE IF NOT EXISTS payments (session_id TEXT PRIMARY KEY, participant_id TEXT NOT NULL, credits INTEGER NOT NULL)`,
];

export class SqlRepo {
  constructor(sql) {
    this.sql = sql;
    for (const q of SCHEMA) sql.exec(q);
    if (![...sql.exec('PRAGMA table_info(character_designs)')].some(column => column.name === 'started_at')) {
      sql.exec('ALTER TABLE character_designs ADD COLUMN started_at INTEGER');
    }
    if (![...sql.exec('PRAGMA table_info(participants)')].some(column => column.name === 'account_id')) {
      sql.exec('ALTER TABLE participants ADD COLUMN account_id TEXT');
    }
    sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS participants_account_id_unique ON participants(account_id)');
    sql.exec('DROP TABLE IF EXISTS sessions');
  }
  rows(q, ...args) { return Array.from(this.sql.exec(q, ...args)); }
  getMeta(key) { return this.rows('SELECT value FROM meta WHERE key = ?', key)[0]?.value ?? null; }
  setMeta(key, value) { this.sql.exec('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value)); }
  listParticipants() { return this.rows('SELECT id,nickname,role,credits,account_id FROM participants ORDER BY rowid'); }
  getParticipant(id) { return this.rows('SELECT id,nickname,role,credits,account_id FROM participants WHERE id=?', id)[0] ?? null; }
  getParticipantByAccount(accountId) { return this.rows('SELECT id,nickname,role,credits,account_id FROM participants WHERE account_id=?', accountId)[0] ?? null; }
  addParticipant(id, nickname, role, accountId) { this.sql.exec('INSERT INTO participants (id,nickname,role,credits,account_id) VALUES (?,?,?,0,?)', id, nickname, role, accountId); }
  seatCount() { return this.rows('SELECT COUNT(*) AS n FROM participants')[0].n; }
  creditDelta(id, amount) { this.sql.exec('UPDATE participants SET credits=credits+? WHERE id=?', amount, id); }
  addCharacter(id, name, description) { this.sql.exec('INSERT INTO characters (participant_id,name,description) VALUES (?,?,?)', id, name, description); }
  getCharacter(id) { return this.rows('SELECT name,description FROM characters WHERE participant_id=?', id)[0] ?? null; }
  listCharacters() { return this.rows('SELECT c.name,c.description FROM characters c ORDER BY c.rowid'); }
  seedDesigns() {
    this.sql.exec("INSERT OR IGNORE INTO character_designs (participant_id,status) SELECT participant_id,'pending' FROM characters");
  }
  getDesign(id) { return this.rows('SELECT status,prompt_id,started_at,filename,subfolder,type,message FROM character_designs WHERE participant_id=?', id)[0] ?? null; }
  nextDesign(status) { return this.rows('SELECT d.participant_id,c.name,c.description,d.prompt_id,d.started_at FROM character_designs d JOIN characters c ON c.participant_id=d.participant_id WHERE d.status=? ORDER BY c.rowid LIMIT 1', status)[0] ?? null; }
  unfinishedDesigns() { return this.rows("SELECT COUNT(*) AS n FROM character_designs WHERE status IN ('pending','generating')")[0].n > 0; }
  setDesign(id, status, values = {}) {
    this.sql.exec('UPDATE character_designs SET status=?, prompt_id=?, started_at=?, filename=?, subfolder=?, type=?, message=? WHERE participant_id=?',
      status, values.prompt_id ?? null, values.started_at ?? null, values.filename ?? null, values.subfolder ?? null, values.type ?? null, values.message ?? null, id);
  }
  addAction(id, page, kind, text) {
    return this.rows('INSERT INTO actions (participant_id,page,kind,text) VALUES (?,?,?,?) ON CONFLICT DO NOTHING RETURNING page', id, page, kind, text).length > 0;
  }
  countActions(page, kind = 'action') { return this.rows('SELECT COUNT(*) AS n FROM actions WHERE page=? AND kind=?', page, kind)[0].n; }
  countSpending(id, from, to) { return this.rows("SELECT COUNT(*) AS n FROM actions WHERE participant_id=? AND page>=? AND page<? AND kind='miracle'", id, from, to)[0].n; }
  countSabotage(id, from, to) { return this.rows("SELECT COUNT(*) AS n FROM actions WHERE participant_id=? AND page>=? AND page<? AND kind='sabotage'", id, from, to)[0].n; }
  listPageActions(page) { return this.rows('SELECT text,kind FROM actions WHERE page=? ORDER BY rowid', page); }
  diary(id) { return this.rows('SELECT page,text,kind FROM actions WHERE participant_id=? ORDER BY page,rowid', id); }
  fulfill(sessionId, participantId, credits) {
    return this.rows('INSERT INTO payments (session_id,participant_id,credits) VALUES (?,?,?) ON CONFLICT DO NOTHING RETURNING session_id', sessionId, participantId, credits).length > 0;
  }
}
