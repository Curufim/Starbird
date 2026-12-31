// Startup reconciliation against Discord's current voice states.
// voice_sessions is the only credited record. Legacy entries.voice_session
// rows are consumed once here (seeded when sane, purged when stale) and
// then deleted, so they can never credit a second, divergent duration.
const { db } = require('./db');
const { decode } = require('./db');
const analytics = require('./analytics');
const { logVoiceSessionStart } = require('./voiceSessionLog');
const { createLogger } = require('./logger');
const logger = createLogger('VOICE_RECONCILE');

const DAY_MS = 86400000;
const LEGACY_PRESENT_MAX_AGE_MS = 7 * DAY_MS;
const LEGACY_ABSENT_MAX_AGE_MS = DAY_MS;

function legacyStartMs(row) {
  const value = decode(row.value);
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function deleteLegacy(row) {
  db.prepare('DELETE FROM entries WHERE id = ?').run(row.id);
}

function logJoin(session, recovered) {
  if (!session?.created) return;
  analytics.logEvent('voice_join', {
    guildId: session.guildId,
    userId: session.userId,
    channelId: session.channelId,
    meta: recovered ? { recovered: true } : null,
    eventKey: `voice_join:${session.id}`,
  });
}

function logLeave(session, recovered) {
  if (!session) return;
  analytics.logEvent('voice_leave', {
    guildId: session.guildId,
    userId: session.userId,
    channelId: session.channelId,
    value: session.durationMs,
    meta: recovered ? { recovered: true } : null,
    eventKey: `voice_leave:${session.id}`,
  });
}

function reconcileVoice(client, now = Date.now(), { startup = false } = {}) {
  let recovered = 0, continued = 0, closed = 0, legacyPurged = 0;
  const knownGuildIds = new Set();
  const loggedSessionIds = new Set();
  const logStartOnce = (session, details) => {
    if (!session || loggedSessionIds.has(session.id)) return;
    loggedSessionIds.add(session.id);
    logVoiceSessionStart(session, details);
  };

  for (const guild of client.guilds.cache.values()) {
    knownGuildIds.add(String(guild.id));
    // An unavailable guild has an empty/stale voice-state cache; treating
    // that as "everyone left" closed live sessions at startup and the
    // later real leave then credited nothing. Skip until it is available
    // (periodic reconciliation picks it up).
    if (guild.available === false) continue;
    const present = new Map();
    for (const state of guild.voiceStates.cache.values()) {
      if (!state.channelId || state.member?.user?.bot ||
          String(state.id) === String(client.user?.id)) continue;
      present.set(String(state.id), {
        channelId: String(state.channelId),
        streaming: !!state.streaming,
        userName: state.member?.displayName || state.member?.user?.tag ||
          state.member?.user?.username || null,
        channelName: state.channel?.name ||
          guild.channels?.cache?.get(state.channelId)?.name || null,
      });
    }

    // Consume the legacy record first. A sane legacy start seeds the
    // authoritative session; a stale one is discarded rather than
    // crediting days or weeks from an abandoned entry.
    const legacyRows = db.prepare(
      `SELECT id, user_id, value FROM entries
        WHERE key = 'voice_session' AND guild_id = ?`).all(String(guild.id));
    for (const row of legacyRows) {
      const userId = String(row.user_id);
      const startedMs = legacyStartMs(row);
      const ageMs = startedMs === null ? Infinity : now - startedMs;
      const current = present.get(userId);
      const open = analytics.getOpenVoiceSession(guild.id, userId);
      if (!open && startedMs !== null && ageMs >= 0) {
        if (current && ageMs <= LEGACY_PRESENT_MAX_AGE_MS) {
          const session = analytics.voiceJoin(guild.id, userId, current.channelId, {
            startedAt: startedMs,
          });
          logJoin(session, true);
          if (session?.created) {
            logStartOnce(session, {
              source: startup ? 'startup-ongoing' : 'reconcile-ongoing',
              userName: current.userName,
              guildName: guild.name || null,
              channelName: current.channelName,
            });
          }
          recovered++;
        } else if (!current && ageMs <= LEGACY_ABSENT_MAX_AGE_MS) {
          const session = analytics.voiceJoin(guild.id, userId, 'unknown', {
            startedAt: startedMs,
          });
          logJoin(session, true);
          logLeave(analytics.voiceLeave(guild.id, userId, {
            endedAt: now, reason: 'legacy_reconcile',
            capMs: analytics.MAX_RECONCILED_VOICE_MS,
          }), true);
          closed++;
        } else {
          legacyPurged++;
        }
      } else if (!open) {
        legacyPurged++;
      }
      deleteLegacy(row);
    }

    const openRows = db.prepare(
      `SELECT user_id FROM voice_sessions
        WHERE guild_id = ? AND ended_at IS NULL`).all(String(guild.id));
    const openSet = new Set(openRows.map(row => String(row.user_id)));

    for (const [userId, state] of present) {
      if (openSet.has(userId)) {
        continued++;
        const session = analytics.voiceMove(guild.id, userId, state.channelId);
        // At startup, announce every ongoing session picked up from
        // Discord. Periodic reconciliation stays quiet for sessions it
        // has already seen so the console is not spammed every 5 minutes.
        if (startup) {
          logStartOnce(session, {
            source: 'startup-ongoing',
            userName: state.userName,
            guildName: guild.name || null,
            channelName: state.channelName,
          });
        }
      } else {
        // Joined while the bot was offline. The true join time is
        // unknowable, so the session starts at detection time.
        const session = analytics.voiceJoin(guild.id, userId, state.channelId, {
          startedAt: now,
        });
        logJoin(session, true);
        if (session?.created) {
          logStartOnce(session, {
            source: startup ? 'startup-ongoing' : 'reconcile-recovered',
            userName: state.userName,
            guildName: guild.name || null,
            channelName: state.channelName,
          });
        }
        recovered++;
      }
      // Stream intervals are persisted on the session, so they survive
      // restarts instead of living in a process-local map.
      if (state.streaming) analytics.voiceStreamStart(guild.id, userId, { startedAt: now });
      else analytics.voiceStreamStop(guild.id, userId, { endedAt: now });
    }

    for (const userId of openSet) {
      if (present.has(userId)) continue;
      // Left while the bot was offline: credit the recorded session up
      // to detection, capped so an abandoned session cannot credit
      // unbounded time.
      const session = analytics.voiceLeave(guild.id, userId, {
        endedAt: now, reason: 'reconcile_absent',
        capMs: analytics.MAX_RECONCILED_VOICE_MS,
      });
      if (session) {
        logLeave(session, true);
        closed++;
      }
    }
  }

  // Legacy rows for guilds the bot can no longer see cannot be verified
  // against presence. Purge stale ones; recent ones get one more startup
  // chance if the guild becomes visible again.
  const orphanLegacy = db.prepare(
    `SELECT id, guild_id, value FROM entries WHERE key = 'voice_session'`).all();
  for (const row of orphanLegacy) {
    if (knownGuildIds.has(String(row.guild_id))) continue;
    const startedMs = legacyStartMs(row);
    if (startedMs === null || now - startedMs > LEGACY_ABSENT_MAX_AGE_MS) {
      deleteLegacy(row);
      legacyPurged++;
    }
  }

  // Continued sessions are the steady state, not an event: stay silent
  // unless reconciliation actually changed something.
  if (recovered || closed || legacyPurged) {
    logger.info(
      `Reconciled voice: ${recovered} recovered, ` +
      `${closed} closed, ${legacyPurged} stale legacy purged`);
  }
  return { recovered, continued, closed, legacyPurged };
}

module.exports = { reconcileVoice };
