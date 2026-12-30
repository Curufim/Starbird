// Analytics event logging. Design: docs/analytics-design.md.
// Failures are swallowed at collection points: analytics must never break
// a command or handler. Maintenance functions return a success value so
// callers do not prune or report success after a failed rollup.
//
// Source-of-truth rules:
// - Messages/music: baseline_counters + deduplicated events after as_of.
// - Voice: baseline_counters + voice_sessions overlap after as_of. The
//   legacy entries.voice_session record is migration input only and is
//   deleted by voice reconciliation; it never credits time by itself.
// - daily_stats: permanent per-day rollups, backfilled for missed days.
const { db, DB_PATH, decode } = require('./db');
const { createLogger } = require('./logger');
const logger = createLogger('ANALYTICS');

const DAY_MS = 86400000;
const SP_OFFSET_MS = 3 * 3600000; // America/Sao_Paulo, UTC-3, no DST since 2019
const MAX_RECONCILED_VOICE_MS = 7 * DAY_MS;

const iso = value => new Date(value).toISOString();
const parseTime = value => {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};
const spDay = value => new Date(parseTime(value) - SP_OFFSET_MS).toISOString().slice(0, 10);
const dayStartMs = day => Date.parse(`${day}T03:00:00.000Z`);
const addDays = (day, amount) => spDay(dayStartMs(day) + amount * DAY_MS + SP_OFFSET_MS);

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  }
}

// --- Events ---
const insertEvent = db.prepare(
  `INSERT OR IGNORE INTO events
     (ts, guild_id, user_id, channel_id, type, value, target_id, meta, event_key)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

// Returns true when a row was inserted, false for a duplicate eventKey
// (for example the same Discord message delivered to two bot instances)
// or a swallowed storage failure.
function logEvent(type, {
  guildId, userId = null, channelId = null, value = null, targetId = null,
  meta = null, eventKey = null, ts = null,
} = {}) {
  try {
    const result = insertEvent.run(
      ts ? iso(ts) : new Date().toISOString(), String(guildId),
      userId ? String(userId) : null, channelId ? String(channelId) : null,
      type, value, targetId ? String(targetId) : null,
      meta ? JSON.stringify(meta) : null,
      eventKey ? String(eventKey) : null);
    return result.changes > 0;
  } catch (err) {
    logger.error(`logEvent ${type} failed:`, err.message);
    return false;
  }
}

// --- Voice sessions: the sole credited voice record ---
const selectOpenSession = db.prepare(
  `SELECT * FROM voice_sessions
    WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL`);
const insertSession = db.prepare(
  `INSERT OR IGNORE INTO voice_sessions (guild_id, user_id, channel_id, started_at)
   VALUES (?, ?, ?, ?)`);
const updateSessionChannel = db.prepare(
  `UPDATE voice_sessions SET channel_id = ?
    WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL`);

function sessionResult(row, created = false) {
  if (!row) return null;
  const startedMs = parseTime(row.started_at);
  const endedMs = row.ended_at ? parseTime(row.ended_at) : null;
  return {
    id: row.id,
    guildId: row.guild_id,
    userId: row.user_id,
    channelId: row.channel_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: endedMs === null ? null : Math.max(0, endedMs - startedMs),
    streamedMs: row.streamed_ms || 0,
    streamStartedAt: row.stream_started_at || null,
    created,
  };
}

function getOpenVoiceSession(guildId, userId) {
  try {
    return sessionResult(selectOpenSession.get(String(guildId), String(userId)));
  } catch (err) {
    logger.error('getOpenVoiceSession failed:', err.message);
    return null;
  }
}

// Idempotent: a repeated join keeps the original start time. A join seen
// in another channel is treated as a move of the same continuous session.
function voiceJoin(guildId, userId, channelId, { startedAt = Date.now() } = {}) {
  try {
    const gid = String(guildId), uid = String(userId), cid = String(channelId);
    const result = insertSession.run(gid, uid, cid, iso(startedAt));
    if (!result.changes) updateSessionChannel.run(cid, gid, uid);
    return sessionResult(selectOpenSession.get(gid, uid), result.changes > 0);
  } catch (err) {
    logger.error('voiceJoin failed:', err.message);
    return null;
  }
}

function voiceMove(guildId, userId, channelId) {
  const existing = getOpenVoiceSession(guildId, userId);
  if (!existing) return voiceJoin(guildId, userId, channelId);
  try {
    updateSessionChannel.run(String(channelId), String(guildId), String(userId));
    return { ...existing, channelId: String(channelId), created: false };
  } catch (err) {
    logger.error('voiceMove failed:', err.message);
    return existing;
  }
}

function finalizeStream(row, endedMs) {
  if (!row?.stream_started_at) return 0;
  const startedMs = parseTime(row.stream_started_at);
  const sessionStartMs = parseTime(row.started_at);
  const from = Math.max(startedMs ?? endedMs, sessionStartMs ?? endedMs);
  return Math.max(0, Math.min(endedMs, from + MAX_RECONCILED_VOICE_MS) - from);
}

// Returns the closed session, or null when there was no open session to
// credit (duplicate leave, missed join, or already reconciled).
function voiceLeave(guildId, userId, { endedAt = Date.now(), reason = 'leave', capMs = null } = {}) {
  try {
    const gid = String(guildId), uid = String(userId);
    const row = selectOpenSession.get(gid, uid);
    if (!row) return null;
    const startedMs = parseTime(row.started_at);
    let endedMs = Math.max(startedMs, parseTime(endedAt) ?? Date.now());
    if (capMs !== null) endedMs = Math.min(endedMs, startedMs + capMs);
    const streamedMs = (row.streamed_ms || 0) + finalizeStream(row, endedMs);
    const result = db.prepare(
      `UPDATE voice_sessions
          SET ended_at = ?, streamed_ms = ?, stream_started_at = NULL, end_reason = ?
        WHERE id = ? AND ended_at IS NULL`)
      .run(iso(endedMs), streamedMs, reason, row.id);
    if (!result.changes) return null;
    return sessionResult(db.prepare('SELECT * FROM voice_sessions WHERE id = ?').get(row.id));
  } catch (err) {
    logger.error('voiceLeave failed:', err.message);
    return null;
  }
}

function voiceStreamStart(guildId, userId, { startedAt = Date.now() } = {}) {
  try {
    const result = db.prepare(
      `UPDATE voice_sessions SET stream_started_at = COALESCE(stream_started_at, ?)
        WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL`)
      .run(iso(startedAt), String(guildId), String(userId));
    return result.changes > 0 ? getOpenVoiceSession(guildId, userId) : null;
  } catch (err) {
    logger.error('voiceStreamStart failed:', err.message);
    return null;
  }
}

function voiceStreamStop(guildId, userId, { endedAt = Date.now() } = {}) {
  try {
    const gid = String(guildId), uid = String(userId);
    const row = selectOpenSession.get(gid, uid);
    if (!row?.stream_started_at) return 0;
    const endedMs = parseTime(endedAt) ?? Date.now();
    const added = finalizeStream(row, endedMs);
    db.prepare(
      `UPDATE voice_sessions
          SET streamed_ms = streamed_ms + ?, stream_started_at = NULL
        WHERE id = ? AND ended_at IS NULL`).run(added, row.id);
    return added;
  } catch (err) {
    logger.error('voiceStreamStop failed:', err.message);
    return 0;
  }
}

// Compatibility helper retained for older callers. It adds streamed time
// only to the single open session; new code uses stream start/stop so a
// restart does not lose the interval.
function voiceStreamed(guildId, userId, ms) {
  try {
    if (!Number.isFinite(ms) || ms <= 0) return false;
    const result = db.prepare(
      `UPDATE voice_sessions SET streamed_ms = streamed_ms + ?
        WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL`)
      .run(Math.round(ms), String(guildId), String(userId));
    return result.changes > 0;
  } catch (err) {
    logger.error('voiceStreamed failed:', err.message);
    return false;
  }
}

// Close every open session with the reconciliation cap. Startup normally
// uses voiceReconcile instead, which first checks who is actually present.
function closeOrphanSessions(now = Date.now()) {
  try {
    const rows = db.prepare(
      'SELECT guild_id, user_id FROM voice_sessions WHERE ended_at IS NULL').all();
    let closed = 0;
    for (const row of rows) {
      if (voiceLeave(row.guild_id, row.user_id, {
        endedAt: now, reason: 'orphan', capMs: MAX_RECONCILED_VOICE_MS,
      })) closed++;
    }
    if (closed) logger.info(`Closed ${closed} orphan voice session(s)`);
    return closed;
  } catch (err) {
    logger.error('closeOrphanSessions failed:', err.message);
    return 0;
  }
}

function hasOpenVoiceSessions(guildId) {
  try {
    return !!db.prepare(
      `SELECT 1 FROM voice_sessions
        WHERE guild_id = ? AND ended_at IS NULL LIMIT 1`).get(String(guildId));
  } catch {
    return false;
  }
}

// --- Lifetime totals ---
// Baseline rows already include everything up to as_of. Events at or
// before that instant are therefore excluded; voice sessions contribute
// only their overlap after as_of. Open sessions contribute up to now, so
// the statistics page does not freeze during a long voice session.
function getLifetimeStats(guildId, now = Date.now()) {
  const gid = String(guildId);
  const nowMs = parseTime(now) ?? Date.now();
  const users = new Map();
  const ensure = userId => {
    const id = String(userId);
    if (!users.has(id)) users.set(id, { messages: 0, voiceMs: 0 });
    return users.get(id);
  };
  let totalMusicMs = 0;
  const baselines = new Map();

  for (const row of db.prepare(
    'SELECT user_id, metric, value, as_of FROM baseline_counters WHERE guild_id = ?')
    .all(gid)) {
    baselines.set(`${row.user_id}|${row.metric}`, row);
    if (row.metric === 'messages') ensure(row.user_id).messages += row.value;
    else if (row.metric === 'voice_ms') ensure(row.user_id).voiceMs += row.value;
    else if (row.metric === 'music_ms') totalMusicMs += row.value;
  }

  for (const row of db.prepare(
    `SELECT user_id, COUNT(*) AS n FROM events
      WHERE guild_id = ? AND type = 'message' AND user_id IS NOT NULL
      GROUP BY user_id`).all(gid)) {
    const baseline = baselines.get(`${row.user_id}|messages`);
    if (!baseline) {
      ensure(row.user_id).messages += row.n;
    } else {
      const after = db.prepare(
        `SELECT COUNT(*) AS n FROM events
          WHERE guild_id = ? AND user_id = ? AND type = 'message' AND ts > ?`)
        .get(gid, row.user_id, baseline.as_of);
      ensure(row.user_id).messages += after.n;
    }
  }

  for (const row of db.prepare(
    `SELECT user_id, started_at, ended_at FROM voice_sessions WHERE guild_id = ?`)
    .all(gid)) {
    const baseline = baselines.get(`${row.user_id}|voice_ms`);
    const baselineMs = baseline ? parseTime(baseline.as_of) : null;
    const startedMs = parseTime(row.started_at);
    const endedMs = row.ended_at ? parseTime(row.ended_at) : nowMs;
    if (startedMs === null || endedMs === null) continue;
    const from = baselineMs === null ? startedMs : Math.max(startedMs, baselineMs);
    const to = Math.min(endedMs, nowMs);
    if (to > from) ensure(row.user_id).voiceMs += to - from;
  }

  const musicBaseline = baselines.get('server|music_ms');
  const music = musicBaseline
    ? db.prepare(
      `SELECT COALESCE(SUM(value), 0) AS ms FROM events
        WHERE guild_id = ? AND type = 'music_played' AND ts > ?`)
      .get(gid, musicBaseline.as_of)
    : db.prepare(
      `SELECT COALESCE(SUM(value), 0) AS ms FROM events
        WHERE guild_id = ? AND type = 'music_played'`).get(gid);
  totalMusicMs += music.ms || 0;

  // Legacy lifetime counters are a floor, not an additive source. This
  // covers a populated meteion.db whose baseline migration never ran (or
  // ran with the old key format) without double-counting baseline/events
  // that already include the same totals.
  const legacyKeys = new Map([
    ['msg', 'messages'], [`msg_${gid}`, 'messages'],
    ['voice', 'voiceMs'], [`voice_${gid}`, 'voiceMs'],
    ['music', 'musicMs'], [`music_${gid}`, 'musicMs'],
  ]);
  for (const row of db.prepare(
    `SELECT key, user_id, value FROM entries
      WHERE guild_id = ? AND key IN ('msg', 'voice', 'music', ?, ?, ?)`)
    .all(gid, `msg_${gid}`, `voice_${gid}`, `music_${gid}`)) {
    const field = legacyKeys.get(row.key);
    const value = Number(decode(row.value)) || 0;
    if (!field || value <= 0) continue;
    if (field === 'musicMs') totalMusicMs = Math.max(totalMusicMs, value);
    else {
      const stats = ensure(row.user_id);
      stats[field] = Math.max(stats[field], value);
    }
  }

  for (const [userId, stats] of users) {
    if (!stats.messages && !stats.voiceMs) users.delete(userId);
  }
  return { users, totalMusicMs };
}

function getStatsDiagnostics(guildId) {
  const gid = String(guildId);
  const count = (sql, ...args) => db.prepare(sql).get(...args).n;
  return {
    guildId: gid,
    dbPath: DB_PATH,
    baselineRows: count(
      'SELECT COUNT(*) AS n FROM baseline_counters WHERE guild_id = ?', gid),
    messageEvents: count(
      `SELECT COUNT(*) AS n FROM events
        WHERE guild_id = ? AND type = 'message'`, gid),
    voiceSessions: count(
      'SELECT COUNT(*) AS n FROM voice_sessions WHERE guild_id = ?', gid),
    dailyRows: count(
      'SELECT COUNT(*) AS n FROM daily_stats WHERE guild_id = ?', gid),
    legacyCounters: count(
      `SELECT COUNT(*) AS n FROM entries
        WHERE guild_id = ? AND key IN ('msg', 'voice', 'music', ?, ?, ?)`,
      gid, `msg_${gid}`, `voice_${gid}`, `music_${gid}`),
    otherGuildBaselineRows: count(
      'SELECT COUNT(*) AS n FROM baseline_counters WHERE guild_id <> ?', gid),
    otherGuildMessageEvents: count(
      `SELECT COUNT(*) AS n FROM events
        WHERE guild_id <> ? AND type = 'message'`, gid),
  };
}

// --- Daily rollup (America/Sao_Paulo day boundaries) ---
function rollupDay(day, { quiet = false } = {}) {
  const startMs = dayStartMs(day);
  const endMs = startMs + DAY_MS;
  const start = iso(startMs), end = iso(endMs);
  try {
    const count = transaction(() => {
      db.prepare('DELETE FROM daily_stats WHERE day = ?').run(day);
      const map = new Map();
      const ensure = (guildId, userId) => {
        const key = `${guildId}|${userId}`;
        if (!map.has(key)) {
          map.set(key, {
            guild_id: guildId, user_id: userId, messages: 0, voice_ms: 0,
            voice_sessions: 0, reactions_given: 0, reactions_received: 0,
            music_ms: 0,
          });
        }
        return map.get(key);
      };

      for (const row of db.prepare(`
        SELECT guild_id, user_id,
          SUM(type = 'message') AS messages,
          SUM(type = 'reaction_add') AS reactions_given,
          SUM(CASE WHEN type = 'music_played' THEN COALESCE(value, 0) ELSE 0 END) AS music_ms
        FROM events
        WHERE ts >= ? AND ts < ? AND user_id IS NOT NULL
        GROUP BY guild_id, user_id`).all(start, end)) {
        const stats = ensure(row.guild_id, row.user_id);
        stats.messages += row.messages || 0;
        stats.reactions_given += row.reactions_given || 0;
        stats.music_ms += row.music_ms || 0;
      }
      // Guild-level playback with no requester still belongs in the rollup.
      for (const row of db.prepare(`
        SELECT guild_id, COALESCE(SUM(value), 0) AS music_ms FROM events
        WHERE ts >= ? AND ts < ? AND type = 'music_played' AND user_id IS NULL
        GROUP BY guild_id`).all(start, end)) {
        ensure(row.guild_id, 'server').music_ms += row.music_ms || 0;
      }
      for (const row of db.prepare(`
        SELECT guild_id, target_id AS user_id, COUNT(*) AS n FROM events
        WHERE ts >= ? AND ts < ? AND type = 'reaction_add' AND target_id IS NOT NULL
        GROUP BY guild_id, target_id`).all(start, end)) {
        ensure(row.guild_id, row.user_id).reactions_received += row.n;
      }

      // Voice comes from sessions, split at the day boundary. A session
      // still open when a completed day is rolled up contributes through
      // that day's end; rerunning the day after it closes is idempotent.
      for (const row of db.prepare(`
        SELECT guild_id, user_id, started_at, ended_at FROM voice_sessions
        WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?)`).all(end, start)) {
        const startedMs = parseTime(row.started_at);
        const endedMs = row.ended_at ? parseTime(row.ended_at) : endMs;
        if (startedMs === null || endedMs === null) continue;
        const overlap = Math.min(endedMs, endMs) - Math.max(startedMs, startMs);
        if (overlap <= 0 && spDay(startedMs) !== day) continue;
        const stats = ensure(row.guild_id, row.user_id);
        if (overlap > 0) stats.voice_ms += overlap;
        if (spDay(startedMs) === day) stats.voice_sessions += 1;
      }

      const insert = db.prepare(`INSERT INTO daily_stats
        (day, guild_id, user_id, messages, voice_ms, voice_sessions,
         reactions_given, reactions_received, music_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const row of map.values()) {
        insert.run(day, row.guild_id, row.user_id, row.messages, row.voice_ms,
          row.voice_sessions, row.reactions_given, row.reactions_received,
          row.music_ms);
      }
      return map.size;
    });
    if (!quiet) logger.info(`Rollup ${day}: ${count} user rows`);
    return true;
  } catch (err) {
    logger.error(`rollupDay ${day} failed:`, err.message);
    return false;
  }
}

function relevantRollupDays(throughDay) {
  const days = new Set();
  const throughEnd = iso(dayStartMs(throughDay) + DAY_MS);
  for (const row of db.prepare(
    "SELECT DISTINCT date(ts, '-3 hours') AS day FROM events WHERE ts < ?")
    .all(throughEnd)) {
    if (row.day && row.day <= throughDay) days.add(row.day);
  }
  for (const row of db.prepare(
    `SELECT started_at, ended_at FROM voice_sessions WHERE started_at < ?`)
    .all(throughEnd)) {
    const first = spDay(row.started_at);
    const endMs = Math.min(
      row.ended_at ? parseTime(row.ended_at) : dayStartMs(throughDay) + DAY_MS,
      dayStartMs(throughDay) + DAY_MS);
    const last = spDay(Math.max(parseTime(row.started_at), endMs - 1));
    for (let day = first; day <= throughDay && day <= last; day = addDays(day, 1)) {
      days.add(day);
    }
  }
  return [...days].sort();
}

function getMeta(key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}
function setMeta(key, value) {
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

// Backfill every missed completed day that has activity. Days already in
// daily_stats are not rerolled here, because their raw events may already
// have been pruned; yesterday is always refreshed to catch late events and
// sessions that were open at the previous run.
function rollupThroughYesterday(now = Date.now()) {
  const yesterday = addDays(spDay(now), -1);
  try {
    const rolledDays = new Set(db.prepare(
      'SELECT DISTINCT day FROM daily_stats WHERE day <= ?').all(yesterday)
      .map(row => row.day));
    const days = relevantRollupDays(yesterday)
      .filter(day => day === yesterday || !rolledDays.has(day));
    for (const day of days) {
      if (!rollupDay(day, { quiet: days.length > 1 })) return false;
    }
    if (days.length > 1) logger.info(`Rollup backfill: ${days.length} day(s) through ${yesterday}`);
    const previous = getMeta('daily_rollup_through');
    if (!previous || previous < yesterday) setMeta('daily_rollup_through', yesterday);
    return true;
  } catch (err) {
    logger.error('rollupThroughYesterday failed:', err.message);
    return false;
  }
}

function rollupYesterday(now = Date.now()) {
  return rollupThroughYesterday(now);
}

// --- Retention ---
// Raw events are kept 13 months. Before any event is deleted, its day is
// rolled up and message/music totals are folded into baseline_counters,
// advancing as_of to the prune boundary. Lifetime totals therefore do
// not decrease when raw events disappear. Voice sessions are permanent.
function pruneOldEvents(now = new Date()) {
  try {
    const nowMs = parseTime(now) ?? Date.now();
    const cutoffDate = new Date(nowMs);
    cutoffDate.setUTCMonth(cutoffDate.getUTCMonth() - 13);
    const boundaryMs = cutoffDate.getTime();
    const boundary = iso(boundaryMs);

    // Roll every missed complete day up to the boundary while its raw
    // events still exist. Days already in daily_stats are not rerolled
    // on every prune.
    const boundaryDay = spDay(boundaryMs);
    const rolledDays = new Set(db.prepare(
      'SELECT DISTINCT day FROM daily_stats WHERE day <= ?').all(boundaryDay)
      .map(row => row.day));
    const missingDays = relevantRollupDays(boundaryDay)
      .filter(day => !rolledDays.has(day));
    for (const day of missingDays) {
      if (!rollupDay(day, { quiet: missingDays.length > 1 })) {
        logger.error(`Retention prune aborted: rollup ${day} failed`);
        return 0;
      }
    }
    if (missingDays.length > 1) {
      logger.info(`Retention rollup backfill: ${missingDays.length} day(s)`);
    }

    const removed = transaction(() => {
      const upsertBaseline = db.prepare(`
        INSERT INTO baseline_counters (guild_id, user_id, metric, value, as_of)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id, metric) DO UPDATE SET
          value = baseline_counters.value + excluded.value,
          as_of = excluded.as_of`);

      const fold = (metric, rows) => {
        for (const row of rows) {
          const baseline = db.prepare(
            `SELECT as_of FROM baseline_counters
              WHERE guild_id = ? AND user_id = ? AND metric = ?`)
            .get(row.guild_id, row.user_id, metric);
          if (baseline && baseline.as_of >= boundary) continue;
          const after = baseline
            ? db.prepare(
              `SELECT ${metric === 'messages' ? 'COUNT(*) AS amount' : 'COALESCE(SUM(value), 0) AS amount'}
                 FROM events
                WHERE guild_id = ? AND type = ? AND ts > ? AND ts <= ?
                  ${metric === 'messages' ? 'AND user_id = ?' : ''}`)
              .get(...(metric === 'messages'
                ? [row.guild_id, 'message', baseline.as_of, boundary, row.user_id]
                : [row.guild_id, 'music_played', baseline.as_of, boundary]))
            : { amount: row.amount };
          upsertBaseline.run(row.guild_id, row.user_id, metric, after.amount || 0, boundary);
        }
      };

      fold('messages', db.prepare(`
        SELECT guild_id, user_id, COUNT(*) AS amount FROM events
        WHERE type = 'message' AND user_id IS NOT NULL AND ts <= ?
        GROUP BY guild_id, user_id`).all(boundary));
      fold('music_ms', db.prepare(`
        SELECT guild_id, 'server' AS user_id,
               COALESCE(SUM(value), 0) AS amount FROM events
        WHERE type = 'music_played' AND ts <= ?
        GROUP BY guild_id`).all(boundary));

      return db.prepare('DELETE FROM events WHERE ts <= ?').run(boundary).changes;
    });
    logger.info(`Retention prune: removed ${removed} event(s) at or before ${boundary}`);
    return removed;
  } catch (err) {
    logger.error('pruneOldEvents failed:', err.message);
    return 0;
  }
}

function maintainAnalytics(now = Date.now()) {
  const rolled = rollupThroughYesterday(now);
  if (!rolled) return { rolled: false, pruned: 0 };
  return { rolled: true, pruned: pruneOldEvents(new Date(now)) };
}

module.exports = {
  logEvent,
  voiceJoin,
  voiceMove,
  voiceLeave,
  voiceStreamStart,
  voiceStreamStop,
  voiceStreamed,
  getOpenVoiceSession,
  hasOpenVoiceSessions,
  closeOrphanSessions,
  getLifetimeStats,
  getStatsDiagnostics,
  rollupDay,
  rollupYesterday,
  rollupThroughYesterday,
  pruneOldEvents,
  maintainAnalytics,
  MAX_RECONCILED_VOICE_MS,
};
