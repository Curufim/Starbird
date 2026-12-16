// src/slashcommands/control/updatestats.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { updateStatsEmbed } = require('../../utils/statsUpdater');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:updatestats');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('updatestats')
    .setDescription('Manually updates the server statistics embed.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    logger.info(`Executed by ${interaction.user.tag} in ${interaction.guild.name}`);
    try {
      await updateStatsEmbed(interaction.guild);
      await interaction.reply('<:Positive:1508838207838486579> Statistics embed updated!');
    } catch (error) {
      logger.error('Failed to update stats:', error);
      await interaction.reply({
        content: '❌ Failed to update the statistics embed.',
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};