// src/slashcommands/music/stop.js
const { SlashCommandBuilder } = require('discord.js');
const { stopPlayback } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:stop');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Stop playback and clear the queue.'),

  async execute(interaction) {
    stopPlayback(interaction.guild.id);
    logger.info(`[${interaction.guild.name}] Playback stopped by ${interaction.user.tag}`);
    await interaction.reply('⏹️ Stopped');
  },
};