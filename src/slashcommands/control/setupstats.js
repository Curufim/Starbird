// src/slashcommands/control/setupstats.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setupstats');

/**
 * Delete all messages in a text channel (handles bulk delete limits).
 */
async function clearChannel(channel) {
  if (!channel.manageable) return;
  let messages;
  do {
    messages = await channel.messages.fetch({ limit: 100 });
    if (messages.size > 0) {
      await channel.bulkDelete(messages, true).catch(() => { });
    }
  } while (messages.size >= 100);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setupstats')
    .setDescription('Create or reset the server statistics channel and embed.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guild = interaction.guild;
    const botMember = guild.members.me;
    if (!botMember.permissions.has('ManageChannels')) {
      return interaction.reply({
        content: '❌ I need **Manage Channels** permission.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      // Find existing stats channel (by config or by name)
      const channelId = config.get(`statsChannel_${guild.id}`);
      let statsChannel = channelId ? guild.channels.cache.get(channelId) : null;
      if (!statsChannel) {
        statsChannel = guild.channels.cache.find(c => c.name === '📊-statistics' && c.type === ChannelType.GuildText);
      }

      if (statsChannel) {
        // Channel exists – clear it
        await clearChannel(statsChannel);
        logger.info(`Cleared messages in existing stats channel in ${guild.name}`);
      } else {
        // Create new channel
        statsChannel = await guild.channels.create({
          name: '📊-statistics',
          type: ChannelType.GuildText,
          permissionOverwrites: [
            { id: guild.id, deny: [PermissionFlagsBits.SendMessages] },
          ],
          reason: 'Server statistics',
        });
        logger.info(`Created new stats channel in ${guild.name}`);
      }

      // Post new embed
      const embed = {
        color: 0x1abc9c, // note: main bot color is 0x27cbfe, but preserving original
        title: '📊 Server Statistics',
        description: 'No data yet.',
        footer: { text: `Last updated: ${new Date().toLocaleString()}` },
      };
      const msg = await statsChannel.send({ embeds: [embed] });

      config.set(`statsChannel_${guild.id}`, statsChannel.id);
      config.set(`statsMessage_${guild.id}`, msg.id);

      await interaction.editReply(`<:Positive:1508838207838486579> Statistics channel ready: ${statsChannel}`);
    } catch (error) {
      logger.error('Setupstats failed:', error);
      await interaction.editReply('❌ Something went wrong.');
    }
  },
};