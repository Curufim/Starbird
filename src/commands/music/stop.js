// src/commands/music/stop.js
const { stopPlayback } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:stop');

module.exports = {
  name: 'stop',
  description: 'Stop playback and clear the queue.',
  async execute(message, args) {
    stopPlayback(message.guild.id);
    await message.react('⏹️').catch(() => {});
  },
};