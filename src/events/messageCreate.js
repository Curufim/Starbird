// src/events/messageCreate.js
const { createLogger } = require('../utils/logger');
const { moderateMessage } = require('../utils/moderation');
const { logEvent } = require('../utils/analytics');
const logger = createLogger('EVENT:messageCreate');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (message.author.bot || message.webhookId || !message.guild) return;

    // Moderation first: a message deleted as an offense is not counted
    // as a sent message, reply, or mention in statistics.
    let offense = false;
    try {
      offense = await moderateMessage(message);
    } catch (err) {
      logger.error('Moderation check failed:', err);
    }
    if (offense) return;

    // The Discord message id is the deduplication key, so replay or a
    // duplicate bot instance cannot double-count the message.
    try {
      const inserted = logEvent('message', {
        guildId: message.guild.id,
        userId: message.author.id,
        channelId: message.channel.id,
        eventKey: `message:${message.guild.id}:${message.id}`,
      });
      if (!inserted) return;

      if (message.reference?.messageId) {
        const ref = await message.fetchReference().catch(() => null);
        if (ref && !ref.author.bot) {
          logEvent('reply', {
            guildId: message.guild.id,
            userId: message.author.id,
            channelId: message.channel.id,
            targetId: ref.author.id,
            eventKey: `reply:${message.guild.id}:${message.id}`,
          });
        }
      }
      for (const mentioned of message.mentions.users.values()) {
        if (!mentioned.bot && mentioned.id !== message.author.id) {
          logEvent('mention', {
            guildId: message.guild.id,
            userId: message.author.id,
            channelId: message.channel.id,
            targetId: mentioned.id,
            eventKey: `mention:${message.guild.id}:${message.id}:${mentioned.id}`,
          });
        }
      }
      const { scheduleStatsUpdate } = require('../utils/statsUpdater');
      scheduleStatsUpdate(message.guild);
    } catch (err) {
      logger.error('Failed to track message:', err);
    }
  },
};
