// src/slashcommands/control/autoroles.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:autoroles');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('autoroles')
    .setDescription('Configure auto‑role selection for new members.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub =>
      sub.setName('enable')
        .setDescription('Enable auto‑role selection for new members.')
    )
    .addSubcommand(sub =>
      sub.setName('disable')
        .setDescription('Disable auto‑role selection for new members.')
    )
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add a role to the selectable list.')
        .addRoleOption(option =>
          option.setName('role')
            .setDescription('The role to add')
            .setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub.setName('remove')
        .setDescription('Remove a role from the selectable list.')
        .addRoleOption(option =>
          option.setName('role')
            .setDescription('The role to remove')
            .setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('List the current auto‑role configuration.')
    ),

  async execute(interaction) {
    const guild = interaction.guild;
    const guildId = guild.id;
    const enabledKey = `autoRolesEnabled_${guildId}`;
    const rolesKey = `autoRoles_${guildId}`;

    const subcommand = interaction.options.getSubcommand();

    // ---- enable ----
    if (subcommand === 'enable') {
      config.set(enabledKey, true);
      logger.info(`[${guild.name}] Auto‑role selection enabled by ${interaction.user.tag}`);
      return interaction.reply('✅ Auto‑role selection **enabled**. New members will be able to choose roles in DMs.');
    }

    // ---- disable ----
    if (subcommand === 'disable') {
      config.set(enabledKey, false);
      logger.info(`[${guild.name}] Auto‑role selection disabled by ${interaction.user.tag}`);
      return interaction.reply('✅ Auto‑role selection **disabled**. New members will no longer receive the role prompt.');
    }

    // ---- add ----
    if (subcommand === 'add') {
      const role = interaction.options.getRole('role');
      const roles = config.get(rolesKey) || [];
      if (roles.includes(role.id)) {
        return interaction.reply({ content: `ℹ️ ${role} is already in the list.`, ephemeral: true });
      }
      roles.push(role.id);
      config.set(rolesKey, roles);
      logger.info(`[${guild.name}] ${interaction.user.tag} added role ${role.name} to auto‑roles`);
      return interaction.reply(`✅ Added ${role} to the selectable roles.`);
    }

    // ---- remove ----
    if (subcommand === 'remove') {
      const role = interaction.options.getRole('role');
      const roles = config.get(rolesKey) || [];
      const index = roles.indexOf(role.id);
      if (index === -1) {
        return interaction.reply({ content: `❌ ${role} is not in the list.`, ephemeral: true });
      }
      roles.splice(index, 1);
      config.set(rolesKey, roles);
      logger.info(`[${guild.name}] ${interaction.user.tag} removed role ${role.name} from auto‑roles`);
      return interaction.reply(`✅ Removed ${role} from the selectable roles.`);
    }

    // ---- list ----
    if (subcommand === 'list') {
      const enabled = config.get(enabledKey) || false;
      const roles = config.get(rolesKey) || [];
      if (!enabled) {
        return interaction.reply('ℹ️ Auto‑role selection is **disabled**. Use `/autoroles enable` to turn it on.');
      }
      const roleMentions = roles.map(id => {
        const r = guild.roles.cache.get(id);
        return r ? r.toString() : `unknown role (${id})`;
      }).join(', ');
      return interaction.reply(`✅ Auto‑role selection is **enabled**.\nSelectable roles: ${roleMentions || 'none set'}`);
    }

    // fallback (should never happen)
    return interaction.reply({ content: '❌ Unknown subcommand.', ephemeral: true });
  },
};