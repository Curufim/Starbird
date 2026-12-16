// src/slashcommands/control/cleantotal.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:cleantotal');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('cleantotal')
    .setDescription('Manage channels that are fully cleaned daily (deletes all messages except pinned).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('Show all channels configured for total daily clean.')
    )
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add a channel to the total daily clean schedule.')
        .addChannelOption(option =>
          option.setName('channel')
            .setDescription('The channel to add')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText)
        )
    ),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const totalKey = `cleanTotalChannels_${guildId}`;
    const partialKey = `cleanPartialChannels_${guildId}`;

    const getTotalChannels = () => config.get(totalKey) || [];
    const getPartialChannels = () => config.get(partialKey) || [];

    const subcommand = interaction.options.getSubcommand();

    // ---- list ----
    if (subcommand === 'list') {
      const channels = getTotalChannels();
      if (channels.length === 0) {
        return interaction.reply({ content: '🧹 No channels are set for total daily clean.', ephemeral: true });
      }
      const mentions = channels.map(id => {
        const ch = interaction.guild.channels.cache.get(id);
        return ch ? ch.toString() : `deleted (${id})`;
      }).join(', ');
      return interaction.reply(`🧹 **Total clean channels:** ${mentions}`);
    }

    // ---- add ----
    if (subcommand === 'add') {
      const channel = interaction.options.getChannel('channel');

      if (!channel.permissionsFor(interaction.guild.members.me).has('ManageMessages')) {
        return interaction.reply({ content: '❌ I need **Manage Messages** permission in that channel.', ephemeral: true });
      }

      const totalChannels = getTotalChannels();
      const partialChannels = getPartialChannels();

      if (totalChannels.includes(channel.id)) {
        return interaction.reply({ content: `ℹ️ ${channel} is already set for total daily clean.`, ephemeral: true });
      }

      // Swap from partial?
      if (partialChannels.includes(channel.id)) {
        const newPartial = partialChannels.filter(id => id !== channel.id);
        config.set(partialKey, newPartial);
        totalChannels.push(channel.id);
        config.set(totalKey, totalChannels);
        logger.info(`[${interaction.guild.name}] ${interaction.user.tag} swapped ${channel.name} from partial to total clean`);
        return interaction.reply(`<:Positive:1508838207838486579> Swapped ${channel} to **total daily clean** (it was previously set for partial clean).`);
      }

      // Not in any list – add directly
      totalChannels.push(channel.id);
      config.set(totalKey, totalChannels);
      logger.info(`[${interaction.guild.name}] Added #${channel.name} to total clean by ${interaction.user.tag}`);
      return interaction.reply(`<:Positive:1508838207838486579> ${channel} added to daily **total clean**.`);
    }
  },
};