// src/slashcommands/control/setvoicemin.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setvoicemin');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setvoicemin')
    .setDescription('Set the minimum voice call duration (minutes) for logs.')
    .addIntegerOption(option =>
      option.setName('minutes')
        .setDescription('Minimum duration in minutes (leave empty to view current setting).')
        .setRequired(false)
        .setMinValue(1)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const key = `voiceMinDuration_${guildId}`;
    const minutesOption = interaction.options.getInteger('minutes');

    // No option → show current value
    if (minutesOption === null) {
      const current = config.get(key) || 30;
      return interaction.reply(`📏 Current minimum voice log duration: **${current} minutes**.`);
    }

    // Set the new value
    config.set(key, minutesOption);
    logger.info(`Voice min duration set to ${minutesOption} min in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> Voice log threshold set to **${minutesOption} minutes**.`);
  },
};