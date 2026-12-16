const { AttachmentBuilder } = require('discord.js');
const { musicProfileGraph, renderMusicProfile } = require('../../utils/charts');

module.exports = {
  name: 'musicprofile',
  description: 'Music profile: top artists, skip rates, playback totals. Usage: musicprofile [days]',
  async execute(message, args) {
    const days = Math.min(365, Math.max(1, parseInt(args[0], 10) || 30));
    const data = musicProfileGraph(message.guild.id, days);
    if (!data.top) {
      return message.reply(`Only ${data.count} music requests recorded in the last ${days} days; 10 required for a profile.`);
    }
    const member = data.topRequesterId
      ? await message.guild.members.fetch(data.topRequesterId).catch(() => null) : null;
    const png = renderMusicProfile(data, member?.displayName);
    await message.reply({ files: [new AttachmentBuilder(png, { name: 'music-profile.png' })] });
  },
};
