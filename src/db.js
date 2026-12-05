// Synchronous SQLite access: all multi-record changes run inside Room's transactionSync.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS participants (id TEXT PRIMARY KEY, nickname TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('host','participant')), account_id TEXT, miracles INTEGER NOT NULL DEFAULT 0 CHECK(miracles >= 0))`,
  `CREATE TABLE IF NOT EXISTS characters (participant_id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS actions (participant_id TEXT NOT NULL, page INTEGER NOT NULL CHECK(page > 0), kind TEXT NOT NULL CHECK(kind IN ('action','miracle','sabotage')), text TEXT NOT NULL, PRIMARY KEY (participant_id,page,kind))`,
  `CREATE TABLE IF NOT EXISTS character_designs (participant_id TEXT PRIMARY KEY, status TEXT NOT NULL, prompt_id TEXT, started_at INTEGER, filename TEXT, subfolder TEXT, type TEXT, message TEXT)`,
  `CREATE TABLE IF NOT EXISTS miracle_purchases (
    session_id TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL,
    price_id TEXT NOT NULL,
    currency TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','canceled','refunded')),
    payment_intent_id TEXT,
    refund_required INTEGER NOT NULL DEFAULT 0 CHECK(refund_required IN (0,1)),
    used INTEGER NOT NULL DEFAULT 0 CHECK(used IN (0,1))
  )`,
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
    if (![...sql.exec('PRAGMA table_info(participants)')].some(column => column.name === 'miracles')) {
      // Legacy credit balances and payment rows remain stored, but do not become Miracles.
      sql.exec('ALTER TABLE participants ADD COLUMN miracles INTEGER NOT NULL DEFAULT 0 CHECK(miracles >= 0)');
    }
    if (![...sql.exec('PRAGMA table_info(miracle_purchases)')].some(column => column.name === 'used')) {
      sql.exec('ALTER TABLE miracle_purchases ADD COLUMN used INTEGER NOT NULL DEFAULT 0 CHECK(used IN (0,1))');
    }
    sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS participants_account_id_unique ON participants(account_id)');
    sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS miracle_purchases_intent_unique ON miracle_purchases(payment_intent_id)');
    sql.exec('DROP TABLE IF EXISTS sessions');
  }
  rows(q, ...args) { return Array.from(this.sql.exec(q, ...args)); }
  getMeta(key) { return this.rows('SELECT value FROM meta WHERE key = ?', key)[0]?.value ?? null; }
  setMeta(key, value) { this.sql.exec('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value)); }
  listParticipants() { return this.rows('SELECT id,nickname,role,miracles,account_id FROM participants ORDER BY rowid'); }
  getParticipant(id) { return this.rows('SELECT id,nickname,role,miracles,account_id FROM participants WHERE id=?', id)[0] ?? null; }
  getParticipantByAccount(accountId) { return this.rows('SELECT id,nickname,role,miracles,account_id FROM participants WHERE account_id=?', accountId)[0] ?? null; }
  addParticipant(id, nickname, role, accountId) { this.sql.exec('INSERT INTO participants (id,nickname,role,account_id) VALUES (?,?,?,?)', id, nickname, role, accountId); }
  seatCount() { return this.rows('SELECT COUNT(*) AS n FROM participants')[0].n; }
  miracleDelta(id, amount) { this.sql.exec('UPDATE participants SET miracles=miracles+? WHERE id=?', amount, id); }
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
  addPurchase(sessionId, participantId, priceId, currency, amount) {
    this.sql.exec('INSERT INTO miracle_purchases (session_id,participant_id,price_id,currency,amount) VALUES (?,?,?,?,?)',
      sessionId, participantId, priceId, currency, amount);
  }
  getPurchase(sessionId) {
    return this.rows('SELECT session_id,participant_id,price_id,currency,amount,status,payment_intent_id,refund_required,used FROM miracle_purchases WHERE session_id=?', sessionId)[0] ?? null;
  }
  spendMiracle(participantId) {
    return this.rows(`UPDATE miracle_purchases SET used=1 WHERE session_id=(
      SELECT session_id FROM miracle_purchases WHERE participant_id=? AND status='confirmed' AND used=0 ORDER BY rowid LIMIT 1
    ) RETURNING session_id`, participantId).length > 0;
  }
  confirmPurchase(sessionId, paymentIntentId) {
    return this.rows("UPDATE miracle_purchases SET status='confirmed',payment_intent_id=? WHERE session_id=? AND status='pending' AND refund_required=0 RETURNING session_id",
      paymentIntentId, sessionId).length > 0;
  }
  cancelPurchase(sessionId) {
    return this.rows("UPDATE miracle_purchases SET status='canceled' WHERE session_id=? AND status='pending' AND refund_required=0 RETURNING session_id", sessionId).length > 0;
  }
  requireRefund(sessionId, paymentIntentId) {
    this.sql.exec("UPDATE miracle_purchases SET refund_required=1,payment_intent_id=? WHERE session_id=? AND status IN ('pending','canceled')", paymentIntentId, sessionId);
  }
  refundPurchase(sessionId) {
    return this.rows("UPDATE miracle_purchases SET status='refunded',refund_required=0 WHERE session_id=? AND status='confirmed' RETURNING participant_id,used", sessionId)[0] ?? null;
  }
  pendingRefund(sessionId) {
    return this.rows("UPDATE miracle_purchases SET status='refunded',refund_required=0 WHERE session_id=? AND status IN ('pending','canceled') RETURNING session_id", sessionId).length > 0;
  }
}
