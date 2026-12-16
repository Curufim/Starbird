// src/slashcommands/music/volume.js
const { SlashCommandBuilder } = require('discord.js');
const { getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:volume');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('volume')
    .setDescription('Set playback volume (0‑100).')
    .addIntegerOption(option =>
      option.setName('level')
        .setDescription('Volume level (0 = mute, 100 = normal)')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(100)
    ),

  async execute(interaction) {
    const state = getGuildState(interaction.guild.id);
    if (!state?.player) {
      return interaction.reply({ content: '❌ No active playback.', ephemeral: true });
    }

    const level = interaction.options.getInteger('level');
    state.volume = level / 100; // store as 0‑1

    // If a song is currently playing, recreate the resource with the new volume
    await interaction.deferReply();
    return state.taskQueue.queue(async () => {
      if (state.currentlyPlaying && state.player) {
        const audioFile = state.currentlyPlaying.audioFile; // may be null if already consumed
        if (audioFile) {
          const resource = require('@discordjs/voice').createAudioResource(audioFile, {
            inlineVolume: true,
          });
          resource.volume.setVolume(state.volume);
          state.player.stop();
          state.player.play(resource);
          state.connection.subscribe(state.player);
        }
      }
      logger.info(`[${interaction.guild.name}] Volume set to ${level}%`);
      interaction.editReply(`🔊 Volume set to **${level}%**`);
    });
  },
};