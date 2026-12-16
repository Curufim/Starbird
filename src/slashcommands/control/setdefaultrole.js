// src/slashcommands/control/setdefaultrole.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setdefaultrole');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setdefaultrole')
    .setDescription('Set a role to be automatically assigned to new members.')
    .addRoleOption(option =>
      option.setName('role')
        .setDescription('The role to set as default (leave empty to view current).')
        .setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guild = interaction.guild;
    const botMember = guild.members.me;

    // Bot needs ManageRoles to edit role assignments
    if (!botMember.permissions.has('ManageRoles')) {
      return interaction.reply({
        content: '❌ I need **Manage Roles** permission to manage the default role.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const roleOption = interaction.options.getRole('role');

    // No role provided – show current default role
    if (!roleOption) {
      const currentId = config.get(`defaultRole_${guild.id}`);
      if (currentId) {
        const role = guild.roles.cache.get(currentId);
        return interaction.reply(`📌 Default role is ${role ? role.toString() : 'deleted'}.`);
      }
      return interaction.reply('📌 No default role set. Use this command with a role to set one.');
    }

    // A role was provided – set it as default (it already exists)
    config.set(`defaultRole_${guild.id}`, roleOption.id);
    logger.info(`Default role set to existing ${roleOption.name} (${roleOption.id}) in ${guild.name} by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> Default role set to ${roleOption.toString()}.`);
  },
};