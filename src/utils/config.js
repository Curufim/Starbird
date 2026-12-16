// Guild configuration backed by SQLite (guild_config table).
// Public interface unchanged: get(key) / set(key, value), where key may
// embed a guild id as "<setting>_<guildId>".
const { db, encode, decode, splitConfigKey } = require('./db');

const getStmt = db.prepare('SELECT value FROM guild_config WHERE guild_id = ? AND setting = ?');
const setStmt = db.prepare(`
  INSERT INTO guild_config (guild_id, setting, value) VALUES (?, ?, ?)
  ON CONFLICT (guild_id, setting) DO UPDATE SET value = excluded.value
`);

function get(key) {
  const { guildId, setting } = splitConfigKey(key);
  const row = getStmt.get(guildId, setting);
  return row ? decode(row.value) : undefined;
}

function set(key, value) {
  const { guildId, setting } = splitConfigKey(key);
  setStmt.run(guildId, setting, encode(value));
}

module.exports = { get, set };
