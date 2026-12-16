// src/slashcommands/control/setinvitelogchannel.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setinvitelogchannel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setinvitelogchannel')
    .setDescription('Set the channel for invite join logs.')
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('The text channel for invite logs. Leave empty to view current setting.')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const key = `inviteLogChannel_${guildId}`;
    const channelOption = interaction.options.getChannel('channel');

    // No channel provided – show current setting
    if (!channelOption) {
      const currentId = config.get(key);
      if (currentId) {
        const channel = interaction.guild.channels.cache.get(currentId);
        return interaction.reply(`📨 Invite log channel is ${channel ? channel.toString() : 'missing'}.`);
      }
      return interaction.reply({ content: '📨 No invite log channel set.', flags: [MessageFlags.Ephemeral] });
    }

    // Set the channel
    config.set(key, channelOption.id);
    logger.info(`Invite log channel set to #${channelOption.name} (${channelOption.id}) in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> Invite log channel set to ${channelOption}.`);
  },
};