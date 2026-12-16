// src/commands/music/autoplay.js
const { toggleAutoplay, getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:autoplay');

module.exports = {
  name: 'autoplay',
  description: 'Toggle autoplay – automatically queue related songs.',
  async execute(message, args) {
    const state = getGuildState(message.guild.id);
    if (!state) {
      return message.channel.send('❌ No active music session. Use `!play` first.');
    }

    // Need the voice channel to pass to toggleAutoplay for potential pre‑fetch
    const voiceChannel = message.member.voice.channel;
    const newState = toggleAutoplay(message.guild.id, voiceChannel);
    await message.channel.send(`🔁 Autoplay is now **${newState ? 'ON' : 'OFF'}**.`);
  },
};