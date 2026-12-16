// Entry store backed by SQLite (entries table).
// Public interface and return shapes unchanged from the JSON implementation:
// entries are { key, guildId, userid, value, date, size }.
const { db, encode, decode } = require('./db');
const { createLogger } = require('./logger');
const logger = createLogger('DB');

function sizeOf(value) {
  return (typeof value === 'number')
    ? value.toString().replace(/[^0-9]/g, '').length
    : String(value).length;
}
function toEntry(row) {
  const value = decode(row.value);
  return {
    key: row.key,
    guildId: row.guild_id,
    userid: row.user_id,
    value,
    date: row.updated_at,
    size: sizeOf(value),
  };
}

const COLS = 'key, guild_id, user_id, value, updated_at';
const upsertStmt = db.prepare(`
  INSERT INTO entries (key, guild_id, user_id, value, updated_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (key, guild_id, user_id)
  DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);
const selectOneStmt = db.prepare(`SELECT ${COLS} FROM entries WHERE key = ? AND guild_id = ? AND user_id = ?`);


function getEntriesByKey(key, guildId) {
  return db.prepare(`SELECT ${COLS} FROM entries WHERE key = ? AND guild_id = ? ORDER BY id`)
    .all(key, String(guildId)).map(toEntry);
}


function getAllEntries() {
  return db.prepare(`SELECT ${COLS} FROM entries ORDER BY id`).all().map(toEntry);
}

function incrementEntry(key, guildId, userId, amount) {
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    const row = selectOneStmt.get(key, String(guildId), String(userId));
    const newValue = (row ? Number(decode(row.value)) || 0 : 0) + amount;
    upsertStmt.run(key, String(guildId), String(userId), encode(newValue), now);
    db.exec('COMMIT');
    return { key, guildId, userid: userId, value: newValue, date: now, size: sizeOf(newValue) };
  } catch (err) {
    db.exec('ROLLBACK');
    logger.error('incrementEntry failed:', err);
    throw err;
  }
}

function deleteEntry(key, guildId) {
  const res = db.prepare('DELETE FROM entries WHERE key = ? AND guild_id = ?')
    .run(key, String(guildId));
  return res.changes > 0;
}

function deleteEntryByUser(key, guildId, userId) {
  const res = db.prepare('DELETE FROM entries WHERE key = ? AND guild_id = ? AND user_id = ?')
    .run(key, String(guildId), String(userId));
  return res.changes > 0;
}

function upsertEntry(key, guildId, userId, value) {
  const existing = selectOneStmt.get(key, String(guildId), String(userId));
  const now = new Date().toISOString();
  upsertStmt.run(key, String(guildId), String(userId), encode(value), now);
  return {
    entry: { key, guildId, userid: userId, value, date: now, size: sizeOf(value) },
    created: !existing,
  };
}


function getEntriesByKeyPrefix(prefix, guildId) {
  return db.prepare(`SELECT ${COLS} FROM entries WHERE guild_id = ? AND substr(key, 1, ?) = ? ORDER BY id`)
    .all(String(guildId), prefix.length, prefix).map(toEntry);
}

function setVoiceSession(guildId, userId, startTime) {
  upsertEntry(`voice_session_${guildId}_${userId}`, guildId, userId, String(startTime));
}

function getVoiceSession(guildId, userId) {
  const entries = getEntriesByKey(`voice_session_${guildId}_${userId}`, guildId);
  if (entries.length === 0) return null;
  const startTime = Number(entries[0].value);
  return isNaN(startTime) ? null : startTime;
}

function deleteVoiceSession(guildId, userId) {
  deleteEntry(`voice_session_${guildId}_${userId}`, guildId);
}

function setAutoRoleSession(userId, guildId, data) {
  upsertEntry(`autorole_session_${guildId}_${userId}`, guildId, userId, JSON.stringify(data));
}

function getAutoRoleSession(userId, guildId) {
  const entries = getEntriesByKey(`autorole_session_${guildId}_${userId}`, guildId);
  if (entries.length === 0) return null;
  try {
    const data = JSON.parse(entries[0].value);
    if (new Date(data.expiresAt) < new Date()) {
      deleteAutoRoleSession(userId, guildId);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function deleteAutoRoleSession(userId, guildId) {
  deleteEntry(`autorole_session_${guildId}_${userId}`, guildId);
}

function getNextNoteId(guildId) {
  const prefix = `note_${guildId}_`;
  const rows = db.prepare('SELECT key FROM entries WHERE substr(key, 1, ?) = ?')
    .all(prefix.length, prefix);
  const usedIds = rows
    .map(r => parseInt(r.key.slice(prefix.length), 10))
    .filter(n => !isNaN(n));
  if (usedIds.length === 0) return 1;
  const maxUsed = Math.max(...usedIds);
  for (let i = 1; i <= maxUsed + 1; i++) {
    if (!usedIds.includes(i)) return i;
  }
  return 1;
}

module.exports = {
  getEntriesByKey,
  getAllEntries,
  incrementEntry,
  deleteEntry,
  deleteEntryByUser,
  upsertEntry,
  getEntriesByKeyPrefix,
  setVoiceSession,
  getVoiceSession,
  deleteVoiceSession,
  setAutoRoleSession,
  getAutoRoleSession,
  deleteAutoRoleSession,
  getNextNoteId,
};
