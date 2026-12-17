// src/slashcommands/control/silence.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { muteUser } = require('../../utils/moderation');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:silence');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('silence')
    .setDescription('Immediately mute a user for 1 hour, even without prior warns.')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to mute')
        .setRequired(true)
    )
    .addStringOption(option =>
      option.setName('reason')
        .setDescription('Reason for the mute')
        .setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guild = interaction.guild;

    // Check bot permissions
    if (!guild.members.me.permissions.has('ManageRoles')) {
      return interaction.reply({
        content: '❌ I need **Manage Roles** permission to mute users.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Get target member (returns GuildMember if in the guild)
    const targetMember = interaction.options.getMember('user');
    if (!targetMember) {
      return interaction.reply({
        content: '❌ That user is not in this server.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Prevent muting admins
    if (targetMember.permissions.has('ManageGuild')) {
      return interaction.reply({
        content: '❌ You cannot mute an admin.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Check if already muted
    const silencedRoleId = config.get(`silencedRole_${guild.id}`);
    if (silencedRoleId && targetMember.roles.cache.has(silencedRoleId)) {
      return interaction.reply({
        content: `❌ ${targetMember.user.tag} is already muted.`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const reason = interaction.options.getString('reason') || 'Manual silence by admin';

    try {
      // Apply mute (this function removes default role, adds Silenced role, schedules unmute)
      await muteUser(guild, targetMember, interaction.channel.id, interaction.user.id);
      logger.info(`[${guild.name}] ${interaction.user.tag} manually muted ${targetMember.user.tag}`);

      // Public confirmation embed
      const embed = {
        color: 0xd3324d,
        title: '🔇 User Silenced',
        description: `${targetMember} has been muted by ${interaction.user}.`,
        fields: [
          { name: 'Duration', value: '1 hour', inline: true },
          { name: 'Reason', value: reason, inline: true },
        ],
        timestamp: new Date().toISOString(),
      };
      await interaction.reply({ embeds: [embed] });

      // Notify other admins via DM
      const admins = guild.members.cache.filter(
        m => m.permissions.has('ManageGuild') && !m.user.bot && m.id !== interaction.user.id
      );
      for (const admin of admins.values()) {
        try {
          await admin.send({
            embeds: [{
              color: 0xd3324d,
              title: '🔇 Manual Silence',
              description: `${targetMember.user.tag} was muted by ${interaction.user.tag} in ${guild.name}.`,
              fields: [{ name: 'Reason', value: reason }],
            }],
          });
        } catch (err) { /* DM may be closed */ }
      }
    } catch (error) {
      logger.error('Silence command failed:', error);
      if (!interaction.replied) {
        await interaction.reply({
          content: '❌ Failed to mute the user. Check the console for details.',
          flags: [MessageFlags.Ephemeral],
        });
      } else {
        await interaction.followUp({
          content: '❌ Failed to mute the user. Check the console for details.',
          flags: [MessageFlags.Ephemeral],
        });
      }
    }
  },
};