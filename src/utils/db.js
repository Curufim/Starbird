// Shared SQLite connection (node:sqlite, no external dependencies).
// Database file lives next to src/ entry point; METEION_DB_PATH overrides (tests).
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.METEION_DB_PATH || path.join(__dirname, '..', 'meteion.db');

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS entries (
    id         INTEGER PRIMARY KEY,
    key        TEXT NOT NULL,
    guild_id   TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (key, guild_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_entries_guild_key ON entries (guild_id, key);
  CREATE TABLE IF NOT EXISTS guild_config (
    guild_id TEXT,
    setting  TEXT NOT NULL,
    value    TEXT NOT NULL,
    PRIMARY KEY (guild_id, setting)
  );
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT
  );
`);

function encode(value) { return JSON.stringify(value === undefined ? null : value); }
function decode(raw) { try { return JSON.parse(raw); } catch { return raw; } }

// Legacy config keys embed the guild id: "welcomeChannel_<guildId>".
// Decompose into (guild_id, setting); keys without a guild suffix are global.
function splitConfigKey(key) {
  const m = /^(.+)_(\d{15,})$/.exec(key);
  if (m) return { guildId: m[2], setting: m[1] };
  return { guildId: '', setting: key }; // '' = global (NULL would defeat the PK uniqueness)
}
function joinConfigKey(guildId, setting) {
  return guildId ? `${setting}_${guildId}` : setting;
}

// JSON exports in the legacy formats, for the backup commands.
function exportDatabaseJson() {
  const rows = db.prepare('SELECT key, guild_id, user_id, value, updated_at FROM entries ORDER BY id').all();
  return rows.map(r => {
    const value = decode(r.value);
    return {
      key: r.key,
      guildId: r.guild_id,
      userid: r.user_id,
      value,
      date: r.updated_at,
      size: (typeof value === 'number')
        ? value.toString().replace(/[^0-9]/g, '').length
        : String(value).length,
    };
  });
}
function exportConfigJson() {
  const rows = db.prepare('SELECT guild_id, setting, value FROM guild_config').all();
  const out = {};
  for (const r of rows) out[joinConfigKey(r.guild_id, r.setting)] = decode(r.value);
  return out;
}

module.exports = { db, encode, decode, splitConfigKey, exportDatabaseJson, exportConfigJson };
