// src/commands/music/play.js
const { play, isPlaying } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:play');

module.exports = {
  name: 'play',
  description: 'Play a YouTube video or playlist.',
  async execute(message, args) {
    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel) {
      return message.channel.send('❌ You must be in a voice channel.');
    }

    const query = args.join(' ');
    if (!query) {
      return message.channel.send('❌ Please provide a search term or URL.');
    }

    const permissions = voiceChannel.permissionsFor(message.guild.members.me);
    if (!permissions.has('Connect') || !permissions.has('Speak')) {
      return message.channel.send('❌ I need the **Connect** and **Speak** permissions in that voice channel.');
    }

    const statusMsg = await message.channel.send({
      embeds: [{
        color: 0x27cbfe,
        title: '🔍 Searching…',
        description: `Looking for: \`${query}\``,
      }],
    });

    try {
      // Record whether something was already playing before adding this track
      const wasPlaying = isPlaying(message.guild.id);

      // Add the track(s)
      const addedCount = await play(message.guild, voiceChannel, message.channel, query, message.member);

      if (!wasPlaying && addedCount === 1) {
        // This track started playback immediately – the manager sends a now‑playing embed
        // Delete the searching message after a short delay
        setTimeout(() => statusMsg.delete().catch(() => {}), 2000);
      } else {
        // Track(s) were added to an existing queue – show a confirmation
        const canReact = message.guild.members.me.permissionsIn(message.channel).has('AddReactions');
        if (canReact) {
          await message.react('☑️').catch(() => {});
          await message.react('⏳').catch(() => {});
        } else {
          // Fallback to a text confirmation
          await message.channel.send('☑️ Added to queue ⏳').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
        }
        // Update the searching message
        await statusMsg.edit({
          embeds: [{
            color: 0x27cbfe,
            title: '✅ Added to Queue',
            description: `${addedCount} track(s) have been added.`,
          }],
        });
      }
    } catch (error) {
      logger.error('Play command error:', error);
      await statusMsg.edit({
        embeds: [{
          color: 0xd3324d,
          title: '❌ Failed to Play',
          description: error.message,
        }],
      });
    }
  },
};