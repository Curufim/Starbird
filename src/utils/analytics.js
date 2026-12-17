// Analytics event logging. Design: docs/analytics-design.md.
// Failures are swallowed: analytics must never break a command or handler.
const { db } = require('./db');
const { createLogger } = require('./logger');
const logger = createLogger('ANALYTICS');

const insertEvent = db.prepare(
  'INSERT INTO events (ts, guild_id, user_id, channel_id, type, value, target_id, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

function logEvent(type, { guildId, userId = null, channelId = null, value = null, targetId = null, meta = null } = {}) {
  try {
    insertEvent.run(new Date().toISOString(), String(guildId),
      userId ? String(userId) : null, channelId ? String(channelId) : null,
      type, value, targetId ? String(targetId) : null,
      meta ? JSON.stringify(meta) : null);
  } catch (err) {
    logger.error(`logEvent ${type} failed:`, err.message);
  }
}

// --- Voice sessions ---
const openSession = db.prepare(
  'INSERT INTO voice_sessions (guild_id, user_id, channel_id, started_at) VALUES (?, ?, ?, ?)');
const closeSession = db.prepare(
  'UPDATE voice_sessions SET ended_at = ? WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL');
const addStreamed = db.prepare(
  'UPDATE voice_sessions SET streamed_ms = streamed_ms + ? WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL');

function voiceJoin(guildId, userId, channelId) {
  try { openSession.run(String(guildId), String(userId), String(channelId), new Date().toISOString()); }
  catch (err) { logger.error('voiceJoin failed:', err.message); }
}
function voiceLeave(guildId, userId) {
  try { closeSession.run(new Date().toISOString(), String(guildId), String(userId)); }
  catch (err) { logger.error('voiceLeave failed:', err.message); }
}
function voiceStreamed(guildId, userId, ms) {
  try { addStreamed.run(ms, String(guildId), String(userId)); }
  catch (err) { logger.error('voiceStreamed failed:', err.message); }
}
// Close sessions left open by a crash/restart; duration unknown, end = now.
function closeOrphanSessions() {
  try {
    const res = db.prepare('UPDATE voice_sessions SET ended_at = ? WHERE ended_at IS NULL')
      .run(new Date().toISOString());
    if (res.changes) logger.info(`Closed ${res.changes} orphan voice session(s)`);
  } catch (err) { logger.error('closeOrphanSessions failed:', err.message); }
}

// --- Daily rollup (America/Sao_Paulo day boundaries) ---
function rollupDay(day) {
  // day: 'YYYY-MM-DD' in America/Sao_Paulo (UTC-3, no DST since 2019)
  const start = `${day}T03:00:00.000Z`;
  const endDate = new Date(Date.parse(start) + 86400000);
  const end = endDate.toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM daily_stats WHERE day = ?').run(day);
    const rows = db.prepare(`
      SELECT guild_id, user_id,
        SUM(type = 'message') AS messages,
        SUM(CASE WHEN type = 'voice_leave' THEN COALESCE(value,0) ELSE 0 END) AS voice_ms,
        SUM(type = 'voice_join') AS voice_sessions,
        SUM(type = 'reaction_add') AS reactions_given
      FROM events WHERE ts >= ? AND ts < ? AND user_id IS NOT NULL
      GROUP BY guild_id, user_id`).all(start, end);
    const received = db.prepare(`
      SELECT guild_id, target_id AS user_id, COUNT(*) AS n FROM events
      WHERE ts >= ? AND ts < ? AND type = 'reaction_add' AND target_id IS NOT NULL
      GROUP BY guild_id, target_id`).all(start, end);
    const map = new Map();
    for (const r of rows) map.set(`${r.guild_id}|${r.user_id}`, { ...r, reactions_received: 0 });
    for (const r of received) {
      const k = `${r.guild_id}|${r.user_id}`;
      if (!map.has(k)) map.set(k, { guild_id: r.guild_id, user_id: r.user_id, messages: 0, voice_ms: 0, voice_sessions: 0, reactions_given: 0, reactions_received: 0 });
      map.get(k).reactions_received = r.n;
    }
    const ins = db.prepare(`INSERT INTO daily_stats
      (day, guild_id, user_id, messages, voice_ms, voice_sessions, reactions_given, reactions_received)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of map.values()) {
      ins.run(day, r.guild_id, r.user_id, r.messages, r.voice_ms, r.voice_sessions, r.reactions_given, r.reactions_received);
    }
    db.exec('COMMIT');
    logger.info(`Rollup ${day}: ${map.size} user rows`);
  } catch (err) {
    db.exec('ROLLBACK');
    logger.error(`rollupDay ${day} failed:`, err.message);
  }
}
// --- Retention: raw events kept 13 months, then pruned (design doc).
// daily_stats rollups and voice_sessions are permanent. Idempotent.
function pruneOldEvents(now = new Date()) {
  try {
    const cutoff = new Date(now);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 13);
    const res = db.prepare('DELETE FROM events WHERE ts < ?').run(cutoff.toISOString());
    logger.info(`Retention prune: removed ${res.changes} event(s) older than ${cutoff.toISOString()}`);
    return res.changes;
  } catch (err) {
    logger.error('pruneOldEvents failed:', err.message);
    return 0;
  }
}
function rollupYesterday() {
  const nowSp = new Date(Date.now() - 3 * 3600000);
  const y = new Date(nowSp.getTime() - 86400000);
  rollupDay(y.toISOString().slice(0, 10));
}

module.exports = { logEvent, voiceJoin, voiceLeave, voiceStreamed, closeOrphanSessions, rollupDay, rollupYesterday, pruneOldEvents };
