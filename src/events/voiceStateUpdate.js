// src/events/voiceStateUpdate.js
const { createLogger } = require('../utils/logger');
const config = require('../utils/config');
const { scheduleStatsUpdate } = require('../utils/statsUpdater');
const analytics = require('../utils/analytics');
const logger = createLogger('EVENT:voiceStateUpdate');

async function ensureFalanteRole(guild) {
  const botMember = guild.members.me;
  if (!botMember || !botMember.permissions.has('ManageRoles')) return null;
  let role = guild.roles.cache.find(r => r.name === 'Falante');
  if (!role) {
    try {
      role = await guild.roles.create({
        name: 'Falante',
        color: 'e6f0f5',
        hoist: true,
        permissions: [],
        reason: 'Voice activity role',
      });
      try {
        const botHighest = botMember.roles.highest;
        if (botHighest) await role.setPosition(Math.max(1, botHighest.position - 1));
      } catch { }
    } catch (error) {
      logger.error(`[${guild.name}] Failed to create Falante role:`, error);
      return null;
    }
  }
  return role;
}

async function sendDurationMessage(guild, member, durationMs) {
  const channelId = config.get(`voiceLogChannel_${guild.id}`);
  if (!channelId) return;
  const channel = guild.channels.cache.get(channelId);
  if (!channel) return;
  const minutes = Math.floor(durationMs / 60000);
  const minMinutes = config.get(`voiceMinDuration_${guild.id}`) || 30;

  if (minutes < minMinutes) {
    logger.info(`${member.displayName}: vc session was shorter than ${minMinutes} min --ignored`);
    return;
  }

  const message = await channel.send(`<:telephone:1508838089416511558> **${member.displayName}** was in vc for ${minutes} minutes`);
  setTimeout(() => {
    message.delete().catch(console.error);
  }, 60000);

  logger.info(`${member.displayName}: had a vc session of ${minutes} min`);
}

module.exports = {
  name: 'voiceStateUpdate',
  once: false,
  async execute(oldState, newState) {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;
    const guild = member.guild;
    if (!guild.available || !guild.members.me) return;
    const userId = member.id;
    const guildId = guild.id;

    const role = await ensureFalanteRole(guild);
    if (role) {
      try {
        if (!oldState.channelId && newState.channelId) {
          if (!member.roles.cache.has(role.id)) await member.roles.add(role, 'Entered voice');
        } else if (oldState.channelId && !newState.channelId) {
          if (member.roles.cache.has(role.id)) await member.roles.remove(role, 'Left voice');
        }
      } catch (err) { logger.error(`Falante error: ${err}`); }
    }

    // voice_sessions is the sole credited record. Join is idempotent,
    // a channel move keeps the same continuous session, and leave
    // credits exactly that session's duration. Event keys make a
    // duplicate bot instance harmless.
    if (!oldState.channelId && newState.channelId) {
      const session = analytics.voiceJoin(guildId, userId, newState.channelId);
      if (session?.created) {
        analytics.logEvent('voice_join', {
          guildId, userId, channelId: newState.channelId,
          eventKey: `voice_join:${session.id}`,
        });
      }
      scheduleStatsUpdate(guild);
    } else if (oldState.channelId && newState.channelId &&
               oldState.channelId !== newState.channelId) {
      const session = analytics.voiceMove(guildId, userId, newState.channelId);
      if (session?.created) {
        analytics.logEvent('voice_join', {
          guildId, userId, channelId: newState.channelId,
          meta: { recovered: true },
          eventKey: `voice_join:${session.id}`,
        });
      } else if (session) {
        analytics.logEvent('voice_move', {
          guildId, userId, channelId: newState.channelId,
          meta: { from: oldState.channelId },
          // A duplicate delivery of the same move lands in the same
          // minute bucket; the session channel update itself is exact.
          eventKey: `voice_move:${session.id}:${oldState.channelId}:${newState.channelId}:${Math.floor(Date.now() / 60000)}`,
        });
      }
    }

    if (!oldState.streaming && newState.streaming && newState.channelId) {
      const session = analytics.voiceStreamStart(guildId, userId);
      if (session) {
        analytics.logEvent('stream_start', {
          guildId, userId, channelId: newState.channelId,
          eventKey: `stream_start:${session.id}:${session.streamStartedAt}`,
        });
      }
    } else if (oldState.streaming && !newState.streaming) {
      const before = analytics.getOpenVoiceSession(guildId, userId);
      const streamedMs = analytics.voiceStreamStop(guildId, userId);
      if (before?.streamStartedAt) {
        analytics.logEvent('stream_stop', {
          guildId, userId, channelId: oldState.channelId, value: streamedMs,
          eventKey: `stream_stop:${before.id}:${before.streamStartedAt}`,
        });
      }
    }

    if (oldState.channelId && !newState.channelId) {
      const session = analytics.voiceLeave(guildId, userId);
      if (session) {
        analytics.logEvent('voice_leave', {
          guildId, userId, channelId: oldState.channelId,
          value: session.durationMs,
          eventKey: `voice_leave:${session.id}`,
        });
        scheduleStatsUpdate(guild);
        await sendDurationMessage(guild, member, session.durationMs);
      }
    }
  },
};
