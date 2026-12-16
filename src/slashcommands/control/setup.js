const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const config = require('../../utils/config');

const FEATURES = [
  ['Welcome channel', 'welcomeChannel', 'channel', '/setwelcomechannel'],
  ['Birthday channel', 'birthdayChannel', 'channel', '/setbirthdaychannel'],
  ['Invite log channel', 'inviteLogChannel', 'channel', '/setinvitelogchannel'],
  ['Voice log channel', 'voiceLogChannel', 'channel', '/setvoicelogchannel'],
  ['Statistics channel', 'statsChannel', 'channel', '/setupstats'],
  ['Default role', 'defaultRole', 'role', '/setdefaultrole'],
];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Server setup health: what is configured, what is broken.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const guild = interaction.guild;
    const lines = ['**Setup status**'];
    for (const [label, key, kind, fix] of FEATURES) {
      const id = config.get(`${key}_${guild.id}`);
      if (!id) {
        lines.push(`⏭️ **${label}**: not set (${fix})`);
        continue;
      }
      if (kind === 'channel') {
        const channel = guild.channels.cache.get(id);
        if (!channel) {
          lines.push(`❌ **${label}**: configured channel deleted (${fix})`);
          continue;
        }
        const perms = channel.permissionsFor(guild.members.me);
        const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter(p => !perms?.has(p));
        lines.push(missing.length
          ? `⚠️ **${label}**: ${channel}, missing ${missing.join(', ')}`
          : `✅ **${label}**: ${channel}`);
      } else {
        const role = guild.roles.cache.get(id);
        lines.push(role ? `✅ **${label}**: ${role}` : `❌ **${label}**: configured role deleted (${fix})`);
      }
    }
    const meteionRole = guild.roles.cache.find(r => r.name === 'Meteion');
    lines.push(meteionRole ? '✅ **Meteion role**: exists' : '⏭️ **Meteion role**: not created (/initialize)');
    lines.push(config.get(`lockdownActive_${guild.id}`)
      ? '🔒 **Lockdown**: active (/unlock restores)'
      : '🔓 **Lockdown**: inactive');
    const lastRun = config.get(`setupLastRun_${guild.id}`);
    lines.push(`🕐 **Last setup run**: ${lastRun || 'never'}`);
    await interaction.reply({ content: lines.join('\n'), flags: [MessageFlags.Ephemeral] });
  },
};
