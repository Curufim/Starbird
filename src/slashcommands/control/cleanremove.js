// src/slashcommands/control/cleanremove.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:cleanremove');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('cleanremove')
    .setDescription('Remove a channel from all daily clean schedules (partial or total).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('The channel to remove from daily clean schedules')
        .setRequired(true)
        .addChannelTypes(ChannelType.GuildText)
    ),

  async execute(interaction) {
    const channel = interaction.options.getChannel('channel');
    const guildId = interaction.guild.id;
    const partialKey = `cleanPartialChannels_${guildId}`;
    const totalKey = `cleanTotalChannels_${guildId}`;

    let partialChannels = config.get(partialKey) || [];
    let totalChannels = config.get(totalKey) || [];

    const partialLength = partialChannels.length;
    const totalLength = totalChannels.length;
    partialChannels = partialChannels.filter(id => id !== channel.id);
    totalChannels = totalChannels.filter(id => id !== channel.id);

    if (partialChannels.length === partialLength && totalChannels.length === totalLength) {
      return interaction.reply({ content: `ℹ️ ${channel} was not scheduled for any daily clean.`, ephemeral: true });
    }

    config.set(partialKey, partialChannels);
    config.set(totalKey, totalChannels);
    logger.info(`[${interaction.guild.name}] Removed #${channel.name} from daily clean by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> ${channel} removed from daily clean schedules.`);
  },
};