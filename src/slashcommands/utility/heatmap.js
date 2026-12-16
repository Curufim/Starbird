const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { heatmapGraph } = require('../../utils/charts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('heatmap')
    .setDescription('Monthly activity heatmap: messages + voice joins by day and hour.')
    .addStringOption(o => o.setName('month')
      .setDescription('Month as YYYY-MM (default: current month)')),
  async execute(interaction) {
    await interaction.deferReply();
    const arg = interaction.options.getString('month');
    const nowSp = new Date(Date.now() - 3 * 3600000);
    let year = nowSp.getUTCFullYear(), month = nowSp.getUTCMonth() + 1;
    if (arg) {
      const m = /^(\d{4})-(\d{2})$/.exec(arg);
      if (!m) return interaction.editReply('Format: YYYY-MM, e.g. 2026-12.');
      year = Number(m[1]); month = Number(m[2]);
    }
    const png = heatmapGraph(interaction.guild.id, year, month);
    if (!png) return interaction.editReply('No activity data recorded for that month. Collection began 2026-12-16.');
    await interaction.editReply({ files: [new AttachmentBuilder(png, { name: 'heatmap.png' })] });
  },
};
