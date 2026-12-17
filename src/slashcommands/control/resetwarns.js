// src/slashcommands/control/resetwarns.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { resetAllWarnsAndMutes, logModAction } = require('../../utils/moderation');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:resetwarns');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('resetwarns')
    .setDescription('Reset all warns and clear all active mutes.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    await resetAllWarnsAndMutes(interaction.guild);
    logModAction(interaction.guild.id, interaction.user.id, null, 'reset_warns');
    logger.info(`Warns and mutes cleared in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply('<:Positive:1508838207838486579> All warns cleared and muted users have been restored.');
  },
};