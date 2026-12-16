const { logEvent } = require('../utils/analytics');
module.exports = {
  name: 'guildMemberUpdate',
  async execute(oldMember, newMember) {
    if (newMember.user.bot) return;
    const guildId = newMember.guild.id;
    for (const role of newMember.roles.cache.values()) {
      if (!oldMember.roles.cache.has(role.id)) {
        logEvent('role_add', { guildId, userId: newMember.id, meta: { role_id: role.id } });
      }
    }
    for (const role of oldMember.roles.cache.values()) {
      if (!newMember.roles.cache.has(role.id)) {
        logEvent('role_remove', { guildId, userId: newMember.id, meta: { role_id: role.id } });
      }
    }
    if (oldMember.nickname !== newMember.nickname) {
      logEvent('nickname_change', { guildId, userId: newMember.id });
    }
  },
};
