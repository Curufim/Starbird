const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { performServerSetup, lockTargets, formatReport } = require('../../utils/serverSetup');
const config = require('../../utils/config');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('initialize')
    .setDescription('Run server setup: Meteion role, statistics, default role, welcome channel.')
    .addBooleanOption(o => o.setName('lockdown')
      .setDescription('Also lock all channels to the default role (snapshot saved, /unlock restores)'))
    .addBooleanOption(o => o.setName('reset_stats')
      .setDescription('Clear the statistics channel before posting a fresh embed'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const guild = interaction.guild;
    const lockdown = interaction.options.getBoolean('lockdown') || false;
    if (lockdown) {
      const count = lockTargets(guild, config.get(`welcomeChannel_${guild.id}`)).size;
      await interaction.reply({
        content: `⚠️ Lockdown will rewrite permissions on **${count} channels**: @everyone loses view/send/connect/speak, the default role gains them. A snapshot is saved and \`/unlock\` restores it exactly. Run \`/initialize lockdown:true\` again within 60 seconds to confirm.`,
        flags: [MessageFlags.Ephemeral],
      });
      const key = `lockdownConfirm_${guild.id}`;
      const armed = config.get(key);
      if (!armed || Date.now() - armed > 60000) {
        config.set(key, Date.now());
        return;
      }
      config.set(key, 0);
      await interaction.followUp({ content: 'Confirmed. Running setup with lockdown…', flags: [MessageFlags.Ephemeral] });
    } else {
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    }
    const report = await performServerSetup(guild, {
      lockdown,
      resetStats: interaction.options.getBoolean('reset_stats') || false,
    });
    const text = `**Server setup**\n${formatReport(report)}`;
    if (lockdown) await interaction.followUp({ content: text, flags: [MessageFlags.Ephemeral] });
    else await interaction.editReply(text);
  },
};
