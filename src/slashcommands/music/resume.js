// src/slashcommands/music/resume.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { resume, getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:resume');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('resume')
    .setDescription('Resume playback.'),

  async execute(interaction) {
    const state = getGuildState(interaction.guild.id);
    if (!state?.paused) {
      return interaction.reply({
        content: '❌ The player is not paused.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (resume(interaction.guild.id)) {
      logger.info(`[${interaction.guild.name}] Playback resumed by ${interaction.user.tag}`);
      await interaction.reply('▶️ Resumed');
    } else {
      await interaction.reply({
        content: '❌ Could not resume.',
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};