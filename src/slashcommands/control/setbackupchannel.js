// src/slashcommands/control/setbackupchannel.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setbackupchannel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setbackupchannel')
    .setDescription('Set the channel for daily database backups.')
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('The text channel for backups. Leave empty to view current setting.')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const key = `backupChannel_${guildId}`;
    const channelOption = interaction.options.getChannel('channel');

    // If no channel provided, show current setting
    if (!channelOption) {
      const currentId = config.get(key);
      if (currentId) {
        const channel = interaction.guild.channels.cache.get(currentId);
        return interaction.reply(`<:package:1508838121482096670> Backup channel is ${channel ? channel.toString() : 'missing'}.`);
      }
      return interaction.reply('<:package:1508838121482096670> No backup channel set.');
    }

    // Set the new channel
    config.set(key, channelOption.id);
    logger.info(`Backup channel set to #${channelOption.name} (${channelOption.id}) in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> Backup channel set to ${channelOption}. Daily backups will be sent there.`);
  },
};