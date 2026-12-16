// src/slashcommands/music/skip.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { skip, isPlaying } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:skip');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Skip the current track.'),

  async execute(interaction) {
    if (!isPlaying(interaction.guild.id)) {
      return interaction.reply({
        content: '❌ Nothing is playing.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    skip(interaction.guild);
    logger.info(`[${interaction.guild.name}] Skipped by ${interaction.user.tag}`);
    await interaction.reply('⏭️ Skipped');
  },
};