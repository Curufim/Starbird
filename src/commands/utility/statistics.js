const { AttachmentBuilder } = require('discord.js');
const { statisticsGraph, statisticsData } = require('../../utils/charts');

module.exports = {
  name: 'statistics',
  description: 'Server statistics graph: lifetime messages and voice time per member.',
  async execute(message) {
    const { rows, playbackMs } = await statisticsData(message.guild);
    if (rows.length === 0) return message.reply('No statistics recorded yet.');
    const png = statisticsGraph(rows, playbackMs);
    await message.reply({ files: [new AttachmentBuilder(png, { name: 'statistics.png' })] });
  },
};
