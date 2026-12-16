// src/commands/music/resume.js
const { resume, getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:resume');

module.exports = {
  name: 'resume',
  description: 'Resume playback.',
  async execute(message, args) {
    const state = getGuildState(message.guild.id);
    if (!state?.paused) {
      return message.channel.send('❌ The player is not paused.');
    }
    if (resume(message.guild.id)) {
      await message.react('▶️').catch(() => {});
    } else {
      message.channel.send('❌ Could not resume.');
    }
  },
};