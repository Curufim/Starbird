const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { musicProfileGraph, renderMusicProfile } = require('../../utils/charts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('musicprofile')
    .setDescription('Music profile: top artists, skip rates, playback totals.')
    .addIntegerOption(o => o.setName('days')
      .setDescription('Period in days (default 30)').setMinValue(1).setMaxValue(365)),
  async execute(interaction) {
    await interaction.deferReply();
    const days = interaction.options.getInteger('days') || 30;
    const data = musicProfileGraph(interaction.guild.id, days);
    if (!data.top) {
      return interaction.editReply(`Only ${data.count} music requests recorded in the last ${days} days; 10 required for a profile.`);
    }
    const member = data.topRequesterId
      ? await interaction.guild.members.fetch(data.topRequesterId).catch(() => null) : null;
    const png = renderMusicProfile(data, member?.displayName);
    await interaction.editReply({ files: [new AttachmentBuilder(png, { name: 'music-profile.png' })] });
  },
};
