// src/slashcommands/control/cleanpartial.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:cleanpartial');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('cleanpartial')
    .setDescription('Manage channels that are partially cleaned daily (keeps media/embeds/replies).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('Show all channels configured for partial daily clean.')
    )
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add a channel to the partial daily clean schedule.')
        .addChannelOption(option =>
          option.setName('channel')
            .setDescription('The channel to add')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText)
        )
    ),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const partialKey = `cleanPartialChannels_${guildId}`;
    const totalKey = `cleanTotalChannels_${guildId}`;

    const getPartialChannels = () => config.get(partialKey) || [];
    const getTotalChannels = () => config.get(totalKey) || [];

    const subcommand = interaction.options.getSubcommand();

    // ---- list ----
    if (subcommand === 'list') {
      const channels = getPartialChannels();
      if (channels.length === 0) {
        return interaction.reply({ content: '🧹 No channels are set for partial daily clean.', ephemeral: true });
      }
      const mentions = channels.map(id => {
        const ch = interaction.guild.channels.cache.get(id);
        return ch ? ch.toString() : `deleted (${id})`;
      }).join(', ');
      return interaction.reply(`🧹 **Partial clean channels:** ${mentions}`);
    }

    // ---- add ----
    if (subcommand === 'add') {
      const channel = interaction.options.getChannel('channel');

      // Bot permission check in that channel
      if (!channel.permissionsFor(interaction.guild.members.me).has('ManageMessages')) {
        return interaction.reply({ content: '❌ I need **Manage Messages** permission in that channel.', ephemeral: true });
      }

      const partialChannels = getPartialChannels();
      const totalChannels = getTotalChannels();

      // Already in partial?
      if (partialChannels.includes(channel.id)) {
        return interaction.reply({ content: `ℹ️ ${channel} is already set for partial daily clean.`, ephemeral: true });
      }

      // In total? Swap it over immediately (no extra confirmation – the slash command itself acts as the confirmation)
      if (totalChannels.includes(channel.id)) {
        const newTotal = totalChannels.filter(id => id !== channel.id);
        config.set(totalKey, newTotal);
        partialChannels.push(channel.id);
        config.set(partialKey, partialChannels);
        logger.info(`[${interaction.guild.name}] ${interaction.user.tag} swapped ${channel.name} from total to partial clean`);
        return interaction.reply(`<:Positive:1508838207838486579> Swapped ${channel} to **partial daily clean** (it was previously set for total clean).`);
      }

      // Not in any list – add it directly
      partialChannels.push(channel.id);
      config.set(partialKey, partialChannels);
      logger.info(`[${interaction.guild.name}] Added #${channel.name} to partial clean by ${interaction.user.tag}`);
      return interaction.reply(`<:Positive:1508838207838486579> ${channel} added to daily **partial clean**.`);
    }
  },
};