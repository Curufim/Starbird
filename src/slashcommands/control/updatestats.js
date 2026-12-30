// src/slashcommands/control/updatestats.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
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
    await interaction.deferReply();
    const result = await updateStatsEmbed(interaction.guild);
    if (result.ok) {
      await interaction.editReply('<:Positive:1508838207838486579> Statistics embed updated!');
    } else {
      logger.error('Failed to update stats:', result.reason);
      await interaction.editReply(`❌ Failed to update the statistics embed: ${result.reason}`);
    }
  },
};
