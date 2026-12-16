// src/slashcommands/music/seek.js
const { SlashCommandBuilder } = require('discord.js');
const { getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:seek');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('seek')
    .setDescription('Jump to a timestamp in the current song.')
    .addStringOption(option =>
      option.setName('timestamp')
        .setDescription('Example: 1:30 or 90')
        .setRequired(true)
    ),

  async execute(interaction) {
    const state = getGuildState(interaction.guild.id);
    if (!state?.currentlyPlaying) {
      return interaction.reply({ content: '❌ No song is playing.', ephemeral: true });
    }

    const raw = interaction.options.getString('timestamp');
    let seconds = 0;
    // Parse mm:ss or plain seconds
    const match = raw.match(/^(\d+):(\d{2})$/);
    if (match) {
      seconds = parseInt(match[1]) * 60 + parseInt(match[2]);
    } else {
      seconds = parseInt(raw);
    }
    if (isNaN(seconds) || seconds < 0) {
      return interaction.reply({ content: '❌ Invalid timestamp. Use `1:30` or `90`.', ephemeral: true });
    }

    await interaction.deferReply(); // will take a moment

    // Queue the seek operation – it re‑downloads the current song from the desired timestamp
    const stateObj = state;
    return stateObj.taskQueue.queue(async () => {
      const current = stateObj.currentlyPlaying;
      if (!current) return interaction.editReply('❌ No song playing anymore.');

      logger.info(`[${interaction.guild.name}] Seeking "${current.title}" to ${seconds}s`);

      // Stop the current player
      if (stateObj.player) stateObj.player.stop();

      // Download a new file starting at the given timestamp
      // Use yt‑dlp’s --download-sections to get only the desired portion
      // We'll temporarily modify the downloadAudio call – but our existing downloadAudio doesn't support sections.
      // Better: create a new function or add options to downloadAudio. For simplicity, we'll re‑download the whole file
      // and then use ffmpeg to cut it. But that adds complexity. The quickest way: restart the song at the given timestamp
      // by constructing a new audio resource with ffmpeg's seek option.
      //
      // We'll use a new utility: downloadAudioFromTimestamp(videoUrl, startSeconds) that calls yt‑dlp
      // with `--force-keyframes-at-cuts` and `--download-sections "*start-end"`. 
      // I'll provide that in the utils below.

      try {
        const { downloadAudioFromTimestamp } = require('../../utils/youtube');
        const audioFile = await downloadAudioFromTimestamp(current.url, seconds);
        const { createAudioResource } = require('@discordjs/voice');
        const resource = createAudioResource(audioFile);
        stateObj.player.play(resource);
        stateObj.connection.subscribe(stateObj.player);
        interaction.editReply(`⏩ Jumped to **${formatTime(seconds)}** in **${current.title}**`);
      } catch (err) {
        logger.error('Seek failed:', err);
        // Try to restart from original file if seek fails
        const { downloadAudio } = require('../../utils/youtube');
        const audioFile = await downloadAudio(current.url);
        const { createAudioResource } = require('@discordjs/voice');
        const resource = createAudioResource(audioFile);
        stateObj.player.play(resource);
        stateObj.connection.subscribe(stateObj.player);
        interaction.editReply(`⚠️ Could not seek, restarting from the beginning.`);
      }
    });
  },
};

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}