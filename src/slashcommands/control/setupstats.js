const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { ensureStatsChannel, formatReport } = require('../../utils/serverSetup');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setupstats')
    .setDescription('Create or repair the server statistics channel and embed.')
    .addBooleanOption(o => o.setName('reset')
      .setDescription('Clear the channel before posting a fresh embed'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    if (!interaction.guild.members.me.permissions.has('ManageChannels')) {
      return interaction.reply({ content: '❌ I need **Manage Channels** permission.', flags: [MessageFlags.Ephemeral] });
    }
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    try {
      const result = await ensureStatsChannel(interaction.guild, {
        reset: interaction.options.getBoolean('reset') || false,
      });
      await interaction.editReply(formatReport([result]));
    } catch (err) {
      await interaction.editReply(`❌ Statistics setup failed: ${err.message}`);
    }
  },
};
