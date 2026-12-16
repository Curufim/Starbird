// src/slashcommands/music/play.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { play, isPlaying } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:play');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a YouTube video or playlist.')
    .addStringOption(option =>
      option.setName('query')
        .setDescription('YouTube URL, search term, or playlist link')
        .setRequired(true)
    ),

  async execute(interaction) {
    const voiceChannel = interaction.member.voice.channel;
    if (!voiceChannel) {
      return interaction.reply({
        content: '❌ You must be in a voice channel.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const query = interaction.options.getString('query');
    if (!query) {
      return interaction.reply({
        content: '❌ Please provide a search term or URL.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const permissions = voiceChannel.permissionsFor(interaction.guild.members.me);
    if (!permissions.has('Connect') || !permissions.has('Speak')) {
      return interaction.reply({
        content: '❌ I need the **Connect** and **Speak** permissions in that voice channel.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Defer the reply to gain time for searching/downloading
    await interaction.deferReply();

    try {
      const wasPlaying = isPlaying(interaction.guild.id);

      // Add the track(s)
      const addedCount = await play(
        interaction.guild,
        voiceChannel,
        interaction.channel,
        query,
        interaction.member
      );

      if (!wasPlaying && addedCount === 1) {
        // Playback started immediately – the manager already sends a now‑playing embed.
        // Edit our deferred reply with a brief confirmation that will auto‑delete after a few seconds.
        await interaction.editReply({
          content: '🎶 Now playing – The playback feature is currently in development and has many bugs/missing features, if you encounter any please report to @Curufim.',
        });
        // Optionally delete the reply after 10 seconds to keep chat clean
        setTimeout(() => interaction.deleteReply().catch(() => {}), 10_000);
      } else {
        // Tracks were added to an existing queue – show a clear confirmation
        const embed = {
          color: 0x27cbfe,
          title: '✅ Added to Queue',
          description: `${addedCount} track(s) have been added.`,
        };
        await interaction.editReply({ embeds: [embed] });
      }
    } catch (error) {
      logger.error('Play command error:', error);
      await interaction.editReply({
        embeds: [{
          color: 0xd3324d,
          title: '❌ Failed to Play',
          description: error.message,
        }],
      });
    }
  },
};