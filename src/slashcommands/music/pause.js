// src/slashcommands/music/pause.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { pause, isPlaying } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:pause');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('pause')
    .setDescription('Pause the current song.'),

  async execute(interaction) {
    if (!isPlaying(interaction.guild.id)) {
      return interaction.reply({
        content: '❌ Nothing is playing right now.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (pause(interaction.guild.id)) {
      logger.info(`[${interaction.guild.name}] Playback paused by ${interaction.user.tag}`);
      await interaction.reply('⏸️ Paused');
    } else {
      await interaction.reply({
        content: '❌ Could not pause.',
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};