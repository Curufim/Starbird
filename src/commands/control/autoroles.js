// src/commands/control/autoroles.js
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:autoroles');

module.exports = {
  name: 'autoroles',
  description: 'Configure auto‑role selection for new members.',
  requiredPermissions: ['ManageGuild'],
  async execute(message, args) {
    const guild = message.guild;
    const guildId = guild.id;
    const enabledKey = `autoRolesEnabled_${guildId}`;
    const rolesKey = `autoRoles_${guildId}`;

    /*
        !autoroles enable
        !autoroles disable
        !autoroles add 'role'
        !autoroles remove 'role'
        !autoroles list
    */

    if (args.length === 0) {
      const enabled = config.get(enabledKey) || false;
      const roles = config.get(rolesKey) || [];
      if (!enabled) return message.channel.send('ℹ️ Auto‑role selection is currently **disabled**. Use `!autoroles enable` to turn it on.');
      const roleMentions = roles.map(id => {
        const role = guild.roles.cache.get(id);
        return role ? role.toString() : `unknown role (${id})`;
      }).join(', ');
      return message.channel.send(`✅ Auto‑role selection is **enabled**.\nSelectable roles: ${roleMentions || 'none set'}`);
    }

    const sub = args[0].toLowerCase();

    if (sub === 'enable') {
      config.set(enabledKey, true);
      logger.info(`[${guild.name}] Auto‑role selection enabled by ${message.author.tag}`);
      return message.channel.send('✅ Auto‑role selection **enabled**. New members will be able to choose roles in DMs.');
    }

    if (sub === 'disable') {
      config.set(enabledKey, false);
      logger.info(`[${guild.name}] Auto‑role selection disabled by ${message.author.tag}`);
      return message.channel.send('✅ Auto‑role selection **disabled**. New members will no longer receive the role prompt.');
    }

    if (sub === 'add') {
      if (args.length < 2) return message.channel.send('Usage: `!autoroles add @role`');
      const role = message.mentions.roles.first();
      if (!role) return message.channel.send('❌ Please mention a role to add.');
      const roles = config.get(rolesKey) || [];
      if (roles.includes(role.id)) return message.channel.send(`ℹ️ ${role} is already in the list.`);
      roles.push(role.id);
      config.set(rolesKey, roles);
      logger.info(`[${guild.name}] ${message.author.tag} added role ${role.name} to auto‑roles`);
      return message.channel.send(`✅ Added ${role} to the selectable roles.`);
    }

    if (sub === 'remove') {
      if (args.length < 2) return message.channel.send('Usage: `!autoroles remove @role`');
      const role = message.mentions.roles.first();
      if (!role) return message.channel.send('❌ Please mention a role to remove.');
      const roles = config.get(rolesKey) || [];
      const index = roles.indexOf(role.id);
      if (index === -1) return message.channel.send(`❌ ${role} is not in the list.`);
      roles.splice(index, 1);
      config.set(rolesKey, roles);
      logger.info(`[${guild.name}] ${message.author.tag} removed role ${role.name} from auto‑roles`);
      return message.channel.send(`✅ Removed ${role} from the selectable roles.`);
    }

    if (sub === 'list') {
      const enabled = config.get(enabledKey) || false;
      const roles = config.get(rolesKey) || [];
      if (!enabled) return message.channel.send('ℹ️ Auto‑role selection is **disabled**.');
      const roleMentions = roles.map(id => {
        const role = guild.roles.cache.get(id);
        return role ? role.toString() : `unknown role (${id})`;
      }).join(', ');
      return message.channel.send(`✅ Auto‑role selection is **enabled**.\nSelectable roles: ${roleMentions || 'none set'}`);
    }

    return message.channel.send('❌ Unknown subcommand. Use `enable`, `disable`, `add @role`, `remove @role`, or `list`.');
  },
};