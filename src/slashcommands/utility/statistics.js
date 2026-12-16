const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { statisticsGraph, statisticsData } = require('../../utils/charts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('statistics')
    .setDescription('Server statistics graph: lifetime messages and voice time per member.'),
  async execute(interaction) {
    await interaction.deferReply();
    const { rows, playbackMs } = await statisticsData(interaction.guild);
    if (rows.length === 0) return interaction.editReply('No statistics recorded yet.');
    const png = statisticsGraph(rows, playbackMs);
    await interaction.editReply({ files: [new AttachmentBuilder(png, { name: 'statistics.png' })] });
  },
};
