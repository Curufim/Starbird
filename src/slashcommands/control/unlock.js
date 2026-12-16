const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { unlockChannels, formatReport } = require('../../utils/serverSetup');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Restore channel permissions from the pre-lockdown snapshot.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      const result = await unlockChannels(interaction.guild);
      await interaction.editReply(formatReport([result]));
    } catch (err) {
      await interaction.editReply(`❌ ${err.message}`);
    }
  },
};
