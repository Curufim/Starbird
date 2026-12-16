// src/commands/music/pause.js
const { pause, isPlaying } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:pause');

module.exports = {
  name: 'pause',
  description: 'Pause the current song.',
  async execute(message, args) {
    if (!isPlaying(message.guild.id)) {
      return message.channel.send('❌ Nothing is playing right now.');
    }
    if (pause(message.guild.id)) {
      await message.react('⏸️').catch(() => {});
    } else {
      message.channel.send('❌ Could not pause.');
    }
  },
};