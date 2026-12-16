// Startup reconciliation: Discord reports who is in voice now, not when
// they joined. Sessions open before downtime keep their original start;
// users found in voice with no open session joined while the bot was
// offline and are started at detection time, marked recovered. Their
// true join time is unknowable; downtime portion is not counted.
const { db } = require('./db');
const analytics = require('./analytics');
const { setVoiceSession, getVoiceSession, deleteVoiceSession } = require('./database');
const { createLogger } = require('./logger');
const logger = createLogger('VOICE_RECONCILE');

function reconcileVoice(client) {
  let recovered = 0, continued = 0, closed = 0;
  for (const guild of client.guilds.cache.values()) {
    const present = new Map();
    for (const state of guild.voiceStates.cache.values()) {
      if (!state.channelId || state.member?.user?.bot) continue;
      present.set(state.id, state.channelId);
    }
    const open = db.prepare(
      'SELECT user_id FROM voice_sessions WHERE guild_id = ? AND ended_at IS NULL')
      .all(guild.id).map(r => r.user_id);
    const openSet = new Set(open);

    for (const [userId, channelId] of present) {
      if (openSet.has(userId)) {
        continued++;
        if (!getVoiceSession(guild.id, userId)) {
          // Analytics session survived but legacy entry did not; reseed
          // from the analytics start so duration credit stays whole.
          const row = db.prepare(
            'SELECT started_at FROM voice_sessions WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL')
            .get(guild.id, userId);
          if (row) setVoiceSession(guild.id, userId, Date.parse(row.started_at));
        }
      } else {
        analytics.voiceJoin(guild.id, userId, channelId);
        analytics.logEvent('voice_join', {
          guildId: guild.id, userId, channelId, meta: { recovered: true },
        });
        setVoiceSession(guild.id, userId, Date.now());
        recovered++;
      }
    }
    for (const userId of open) {
      if (!present.has(userId)) {
        analytics.voiceLeave(guild.id, userId);
        deleteVoiceSession(guild.id, userId);
        closed++;
      }
    }
  }
  if (recovered || continued || closed) {
    logger.info(`Reconciled voice: ${recovered} recovered, ${continued} continued, ${closed} closed`);
  }
  return { recovered, continued, closed };
}

module.exports = { reconcileVoice };
