// src/slashcommands/control/settings.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:settings');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Show the current server configuration.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guild = interaction.guild;
    const guildId = guild.id;

    function channelListDisplay(ids, guild) {
      if (!ids || ids.length === 0) return '❌ Not set';
      return ids.map(id => {
        const ch = guild.channels.cache.get(id);
        return ch ? ch.toString() : `deleted (${id})`;
      }).join(', ');
    }
    const channelDisplay = (id) => {
      if (!id) return '❌ Not set';
      const channel = guild.channels.cache.get(id);
      return channel ? `${channel.toString()} (${channel.name})` : '❌ Not set (deleted)';
    };
    const roleDisplay = (id) => {
      if (!id) return '❌ Not set';
      const role = guild.roles.cache.get(id);
      return role ? `${role.toString()} (${role.name})` : '❌ Not set (deleted)';
    };

    const embed = {
      color: 0x27cbfe,
      title: '<:gear:1511414475239063592> Server Configuration',
      fields: [
        {
          name: 'Welcome Channel',
          value: channelDisplay(config.get(`welcomeChannel_${guildId}`)),
          inline: false,
        },
        {
          name: 'Voice Log Channel',
          value: channelDisplay(config.get(`voiceLogChannel_${guildId}`)),
          inline: false,
        },
        {
          name: 'Birthday Channel',
          value: channelDisplay(config.get(`birthdayChannel_${guildId}`)),
          inline: false,
        },
        {
          name: 'Backup Channel',
          value: channelDisplay(config.get(`backupChannel_${guildId}`)),
          inline: false,
        },
        {
          name: 'Invite Log Channel',
          value: channelDisplay(config.get(`inviteLogChannel_${guildId}`)),
          inline: false,
        },
        {
          name: 'Partial Clean Channels',
          value: channelListDisplay(config.get(`cleanPartialChannels_${guildId}`) || [], guild),
          inline: false,
        },
        {
          name: 'Total Clean Channels',
          value: channelListDisplay(config.get(`cleanTotalChannels_${guildId}`) || [], guild),
          inline: false,
        },
        {
          name: 'Default Role',
          value: roleDisplay(config.get(`defaultRole_${guildId}`)),
          inline: false,
        },
        {
          name: 'Voice Min Duration',
          value: `${config.get(`voiceMinDuration_${guildId}`) || 30} minutes`,
          inline: false,
        },
        {
          name: 'Statistics Channel',
          value: channelDisplay(config.get(`statsChannel_${guildId}`)),
          inline: false,
        },
      ],
      footer: { text: 'Use /help to see setup commands' },
    };

    logger.info(`Settings displayed in ${guild.name} by ${interaction.user.tag}`);
    await interaction.reply({ embeds: [embed] });
  },
};