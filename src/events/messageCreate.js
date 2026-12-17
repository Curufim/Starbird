// src/events/messageCreate.js
const { createLogger } = require('../utils/logger');
const { moderateMessage } = require('../utils/moderation');
const { logEvent } = require('../utils/analytics');
const logger = createLogger('EVENT:messageCreate');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (message.author.bot || !message.guild) return;

    // Track message count
    try {
      logEvent('message', { guildId: message.guild.id, userId: message.author.id, channelId: message.channel.id });
      if (message.reference?.messageId) {
        const ref = await message.fetchReference().catch(() => null);
        if (ref && !ref.author.bot) logEvent('reply', { guildId: message.guild.id, userId: message.author.id, channelId: message.channel.id, targetId: ref.author.id });
      }
      for (const mentioned of message.mentions.users.values()) {
        if (!mentioned.bot && mentioned.id !== message.author.id) {
          logEvent('mention', { guildId: message.guild.id, userId: message.author.id, channelId: message.channel.id, targetId: mentioned.id });
        }
      }
      const { addMessage, conditionalUpdate } = require('../utils/statsUpdater');
      if (addMessage(message.guild.id)) {
        conditionalUpdate(message.guild).catch(() => { });
      }
    } catch (err) {
      logger.error('Failed to track message:', err);
    }

    // Moderation check (deletes the message if it's an offense)
    if (await moderateMessage(message)) return;

  },
};