const { AttachmentBuilder } = require('discord.js');
const { heatmapGraph } = require('../../utils/charts');

module.exports = {
  name: 'heatmap',
  description: 'Monthly activity heatmap: messages + voice joins by day and hour. Usage: heatmap [YYYY-MM]',
  async execute(message, args) {
    const nowSp = new Date(Date.now() - 3 * 3600000);
    let year = nowSp.getUTCFullYear(), month = nowSp.getUTCMonth() + 1;
    if (args[0]) {
      const m = /^(\d{4})-(\d{2})$/.exec(args[0]);
      if (!m) return message.reply('Format: YYYY-MM, e.g. 2026-12.');
      year = Number(m[1]); month = Number(m[2]);
    }
    const png = heatmapGraph(message.guild.id, year, month);
    if (!png) return message.reply('No activity data recorded for that month. Collection began 2026-12-16.');
    await message.reply({ files: [new AttachmentBuilder(png, { name: 'heatmap.png' })] });
  },
};
