// src/slashcommands/music/loop.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getGuildState, loop, unloop } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:loop');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('loop')
    .setDescription('Toggle loop for the current song.'),

  async execute(interaction) {
    const state = getGuildState(interaction.guild.id);
    if (!state?.player) {
      return interaction.reply({
        content: '❌ Nothing is playing. Use `/play` first.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Toggle loop
    let newState;
    if (state.loop) {
      unloop(interaction.guild.id);
      newState = false;
    } else {
      loop(interaction.guild.id);
      newState = true;
    }

    logger.info(`[${interaction.guild.name}] Loop toggled ${newState ? 'ON' : 'OFF'} by ${interaction.user.tag}`);
    await interaction.reply(`🔁 Loop is now **${newState ? 'ON' : 'OFF'}**.`);
  },
};