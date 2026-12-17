const { SlashCommandBuilder, AttachmentBuilder, MessageFlags } = require('discord.js');
const { wrappedData, wrappedCard, currentYearSP, presentBoxes, MIN_BOXES } = require('../../utils/wrapped');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('wrapped')
    .setDescription('Annual summary card: activity curve, voice streak, reactions and more.')
    .addIntegerOption(o => o.setName('year').setDescription('Year (default: current)').setMinValue(2020).setMaxValue(2100))
    .addUserOption(o => o.setName('user').setDescription('Member (default: you)'))
    .addBooleanOption(o => o.setName('public').setDescription('Post publicly instead of only to you')),
  async execute(interaction) {
    const isPublic = interaction.options.getBoolean('public') || false;
    await interaction.deferReply(isPublic ? {} : { flags: MessageFlags.Ephemeral });
    const year = interaction.options.getInteger('year') || currentYearSP();
    const user = interaction.options.getUser('user') || interaction.user;
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    const data = wrappedData(interaction.guild.id, user.id, year);
    if (presentBoxes(data).length < MIN_BOXES) {
      await interaction.editReply(
        `Insufficient data to generate a wrapped for ${member?.displayName || user.username} in ${year}.`);
      return;
    }
    const channel = data.topChannelId
      ? interaction.guild.channels.cache.get(data.topChannelId) : null;
    const png = await wrappedCard({
      data,
      displayName: member?.displayName || user.username,
      guildName: interaction.guild.name,
      year,
      avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
      channelName: channel ? `#${channel.name}` : null,
    });
    await interaction.editReply({ files: [new AttachmentBuilder(png, { name: `wrapped-${year}.png` })] });
  },
};
