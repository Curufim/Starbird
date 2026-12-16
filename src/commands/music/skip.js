// src/commands/music/skip.js
const { skip, isPlaying } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:skip');

module.exports = {
  name: 'skip',
  description: 'Skip the current track.',
  async execute(message, args) {
    if (!isPlaying(message.guild.id)) {
      return message.channel.send('❌ Nothing is playing.');
    }
    skip(message.guild);
    await message.react('☑️').catch(() => {});
    await message.react('⏭️').catch(() => {});
  },
};