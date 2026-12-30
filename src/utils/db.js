// Shared SQLite connection (node:sqlite, no external dependencies).
// Database file lives next to src/ entry point; METEION_DB_PATH overrides (tests).
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.METEION_DB_PATH || path.join(__dirname, '..', 'meteion.db');

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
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

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, ts TEXT NOT NULL, guild_id TEXT NOT NULL,
    user_id TEXT, channel_id TEXT, type TEXT NOT NULL,
    value INTEGER, target_id TEXT, meta TEXT, event_key TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_events_guild_ts ON events (guild_id, ts);
  CREATE INDEX IF NOT EXISTS idx_events_guild_type ON events (guild_id, type, ts);
  CREATE INDEX IF NOT EXISTS idx_events_user ON events (guild_id, user_id, ts);
  CREATE TABLE IF NOT EXISTS voice_sessions (
    id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
    streamed_ms INTEGER NOT NULL DEFAULT 0, stream_started_at TEXT,
    end_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_voice_guild_time ON voice_sessions (guild_id, started_at);
  CREATE TABLE IF NOT EXISTS daily_stats (
    day TEXT NOT NULL, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
    messages INTEGER NOT NULL DEFAULT 0, voice_ms INTEGER NOT NULL DEFAULT 0,
    voice_sessions INTEGER NOT NULL DEFAULT 0,
    reactions_given INTEGER NOT NULL DEFAULT 0,
    reactions_received INTEGER NOT NULL DEFAULT 0,
    music_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, guild_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS birthday_announcements (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, year INTEGER NOT NULL,
    announced_at TEXT, status TEXT NOT NULL DEFAULT 'announced',
    PRIMARY KEY (guild_id, user_id, year)
  );

  CREATE TABLE IF NOT EXISTS polls (
    id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
    message_id TEXT, creator_id TEXT NOT NULL, question TEXT NOT NULL,
    options TEXT NOT NULL, anonymous INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, closes_at TEXT NOT NULL,
    closed_at TEXT, status TEXT NOT NULL DEFAULT 'open'
  );
  CREATE INDEX IF NOT EXISTS idx_polls_open ON polls (status, closes_at);
  CREATE TABLE IF NOT EXISTS poll_votes (
    poll_id INTEGER NOT NULL, user_id TEXT NOT NULL,
    option_index INTEGER NOT NULL, voted_at TEXT NOT NULL,
    PRIMARY KEY (poll_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS baseline_counters (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, metric TEXT NOT NULL,
    value INTEGER NOT NULL, as_of TEXT NOT NULL,
    PRIMARY KEY (guild_id, user_id, metric)
  );
`);

// --- Idempotent migrations for databases created before these columns /
// invariants existed. meteion.db remains the default database file.
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('events', 'event_key', 'TEXT');
ensureColumn('voice_sessions', 'stream_started_at', 'TEXT');
ensureColumn('voice_sessions', 'end_reason', 'TEXT');
ensureColumn('daily_stats', 'music_ms', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_events_event_key
    ON events (event_key) WHERE event_key IS NOT NULL;
  -- If duplicate open sessions were recorded by competing handlers, keep
  -- the earliest as the real session and zero-close the duplicates so
  -- their time is not counted twice.
  UPDATE voice_sessions
     SET ended_at = started_at, end_reason = 'duplicate_open'
   WHERE ended_at IS NULL
     AND id NOT IN (
       SELECT MIN(id) FROM voice_sessions
        WHERE ended_at IS NULL GROUP BY guild_id, user_id
     );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_voice_one_open
    ON voice_sessions (guild_id, user_id) WHERE ended_at IS NULL;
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

module.exports = { db, DB_PATH, encode, decode, splitConfigKey, exportDatabaseJson, exportConfigJson };
