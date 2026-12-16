const { PermissionsBitField } = require('discord.js');
const config = require('../utils/config');
const { createLogger } = require('../utils/logger');
const { deleteAutoRoleSession } = require('../utils/database');
const { logEvent } = require('../utils/analytics');
const logger = createLogger('EVENT:guildMemberRemove');

module.exports = {
  name: 'guildMemberRemove',
  once: false,
  async execute(member) {
    // Ignore bots
    if (member.user.bot) return;

    // In guildMemberRemove.js execute function, add:
    deleteAutoRoleSession(member.id, member.guild.id);
    logEvent('member_leave', { guildId: member.guild.id, userId: member.id,
      meta: { tenure_days: member.joinedTimestamp ? Math.floor((Date.now() - member.joinedTimestamp) / 86400000) : null } });

    const guild = member.guild;
    if (!guild.available || !guild.members.me) return;

    const channelId = config.get(`welcomeChannel_${guild.id}`);
    if (!channelId) return;

    const channel = guild.channels.cache.get(channelId);
    if (!channel) return;

    const botPermissions = channel.permissionsFor(guild.members.me);
    if (!botPermissions.has(PermissionsBitField.Flags.SendMessages)) {
      logger.warn(`[${guild.name}] Cannot send goodbye message – missing permissions.`);
      return;
    }

    try {
      await channel.send(`❌ ${member.user.username} has left the server. ¯\\_(ツ)_/¯`);
    } catch (error) {
      logger.error(`[${guild.name}] Failed to send goodbye message:`, error);
    }
  },
};