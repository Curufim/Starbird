const { logEvent } = require('../utils/analytics');
module.exports = {
  name: 'messageDelete',
  async execute(message) {
    if (!message.guild || message.author?.bot) return;
    logEvent('message_delete', {
      guildId: message.guild.id,
      userId: message.author?.id,
      channelId: message.channel.id,
      eventKey: `message_delete:${message.guild.id}:${message.id}`,
    });
  },
};
