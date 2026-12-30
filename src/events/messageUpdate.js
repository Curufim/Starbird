const { logEvent } = require('../utils/analytics');
module.exports = {
  name: 'messageUpdate',
  async execute(oldMessage, newMessage) {
    if (!newMessage.guild || newMessage.author?.bot) return;
    if (oldMessage.content === newMessage.content) return; // embed unfurl etc.
    logEvent('message_edit', {
      guildId: newMessage.guild.id,
      userId: newMessage.author?.id,
      channelId: newMessage.channel.id,
      eventKey: `message_edit:${newMessage.guild.id}:${newMessage.id}:${newMessage.editedTimestamp || ''}`,
    });
  },
};
