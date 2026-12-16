// src/slashcommands/control/setbirthdaychannel.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setbirthdaychannel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setbirthdaychannel')
    .setDescription('Set the channel for birthday congratulations.')
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('The text channel for birthday messages. Leave empty to view current setting.')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const key = `birthdayChannel_${guildId}`;
    const channelOption = interaction.options.getChannel('channel');

    // If no channel provided, show current setting
    if (!channelOption) {
      const currentId = config.get(key);
      if (currentId) {
        const channel = interaction.guild.channels.cache.get(currentId);
        return interaction.reply(`<:cake:1508838162401857718> Birthday channel is ${channel ? channel.toString() : 'missing'}.`);
      }
      return interaction.reply({ content: '<:cake:1508838162401857718> No birthday channel set.', flags: [MessageFlags.Ephemeral] });
    }

    // Set the new channel
    config.set(key, channelOption.id);
    logger.info(`Birthday channel set to #${channelOption.name} (${channelOption.id}) in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> Birthday channel set to ${channelOption}.`);
  },
};