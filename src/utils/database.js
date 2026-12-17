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


function deleteEntry(key, guildId, userId) {
  const res = userId !== undefined
    ? db.prepare('DELETE FROM entries WHERE key = ? AND guild_id = ? AND user_id = ?')
        .run(key, String(guildId), String(userId))
    : db.prepare('DELETE FROM entries WHERE key = ? AND guild_id = ?')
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


function setVoiceSession(guildId, userId, startTime) {
  upsertEntry('voice_session', guildId, userId, String(startTime));
}

function getVoiceSession(guildId, userId) {
  const entry = getEntriesByKey('voice_session', guildId).find(e => e.userid === String(userId));
  if (!entry) return null;
  const startTime = Number(entry.value);
  return isNaN(startTime) ? null : startTime;
}

function deleteVoiceSession(guildId, userId) {
  deleteEntry('voice_session', guildId, userId);
}

function setAutoRoleSession(userId, guildId, data) {
  upsertEntry('autorole_session', guildId, userId, JSON.stringify(data));
}

function getAutoRoleSession(userId, guildId) {
  const entry = getEntriesByKey('autorole_session', guildId).find(e => e.userid === String(userId));
  if (!entry) return null;
  try {
    const data = JSON.parse(entry.value);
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
  deleteEntry('autorole_session', guildId, userId);
}

function getNextNoteId(guildId) {
  const rows = db.prepare("SELECT value FROM entries WHERE key = 'note' AND guild_id = ?")
    .all(String(guildId));
  const usedIds = rows
    .map(r => { try { return JSON.parse(decode(r.value)).id; } catch { return NaN; } })
    .filter(n => typeof n === 'number' && n > 0);
  if (usedIds.length === 0) return 1;
  const maxUsed = Math.max(...usedIds);
  for (let i = 1; i <= maxUsed + 1; i++) {
    if (!usedIds.includes(i)) return i;
  }
  return 1;
}

module.exports = {
  getEntriesByKey,
  deleteEntry,
  deleteEntryByUser,
  upsertEntry,
  setVoiceSession,
  getVoiceSession,
  deleteVoiceSession,
  setAutoRoleSession,
  getAutoRoleSession,
  deleteAutoRoleSession,
  getNextNoteId,
};
