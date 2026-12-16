const { logEvent } = require('../utils/analytics');
module.exports = {
  name: 'messageReactionRemove',
  async execute(reaction, user) {
    if (user.bot) return;
    try { if (reaction.partial) await reaction.fetch(); } catch { return; }
    const msg = reaction.message;
    if (!msg.guild) return;
    logEvent('reaction_remove', { guildId: msg.guild.id, userId: user.id, channelId: msg.channel.id,
      targetId: msg.author?.bot ? null : msg.author?.id,
      meta: { emoji: reaction.emoji.id || reaction.emoji.name } });
  },
};
