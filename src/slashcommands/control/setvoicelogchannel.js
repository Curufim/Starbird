// src/slashcommands/control/setvoicelogchannel.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setvoicelogchannel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setvoicelogchannel')
    .setDescription('Set the channel for voice call duration logs.')
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('The text channel for voice logs. Leave empty to view current setting.')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const key = `voiceLogChannel_${guildId}`;
    const channelOption = interaction.options.getChannel('channel');

    // No channel provided – show current setting
    if (!channelOption) {
      const currentId = config.get(key);
      if (currentId) {
        const channel = interaction.guild.channels.cache.get(currentId);
        return interaction.reply(`<:speaker:1508838110530633859> Voice log channel is ${channel ? channel.toString() : 'missing'}.`);
      }
      return interaction.reply({
        content: '<:speaker:1508838110530633859> No voice log channel set.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // Set the new channel
    config.set(key, channelOption.id);
    logger.info(`Voice log channel set to #${channelOption.name} (${channelOption.id}) in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> Voice log channel set to ${channelOption}.`);
  },
};