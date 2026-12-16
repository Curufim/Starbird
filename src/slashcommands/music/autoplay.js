// src/slashcommands/music/autoplay.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { toggleAutoplay, getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:autoplay');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('autoplay')
    .setDescription('Toggle autoplay – automatically queue related songs from YouTube Mix.'),

  async execute(interaction) {
    const state = getGuildState(interaction.guild.id);
    if (!state) {
      return interaction.reply({
        content: '❌ No active music session. Use `/play` first.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Need the voice channel to pass to toggleAutoplay for potential pre‑fetch
    const voiceChannel = interaction.member.voice.channel;
    if (!voiceChannel) {
      return interaction.reply({
        content: '❌ You must be in a voice channel to toggle autoplay.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const newState = toggleAutoplay(interaction.guild.id, voiceChannel);
    logger.info(`[${interaction.guild.name}] Autoplay toggled ${newState ? 'ON' : 'OFF'} by ${interaction.user.tag}`);
    await interaction.reply(`🔁 Autoplay is now **${newState ? 'ON' : 'OFF'}**.`);
  },
};