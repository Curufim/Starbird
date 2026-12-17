// src/slashcommands/control/purge.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:purge');
const { logModAction } = require('../../utils/moderation');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Delete a number of recent messages (max 1000).')
    .addIntegerOption(option =>
      option.setName('amount')
        .setDescription('Number of messages to delete (1‑1000)')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(1000)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

  async execute(interaction) {
    const botMember = interaction.guild.members.me;
    if (!botMember.permissions.has('ManageMessages')) {
      return interaction.reply({
        content: '❌ I need the **Manage Messages** permission.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const amount = interaction.options.getInteger('amount');
    const channel = interaction.channel;

    // Defer to gain time for bulk deletion (the reply will be edited later)
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    let deletedTotal = 0;
    let remaining = amount;

    try {
      while (remaining > 0) {
        const batchSize = Math.min(remaining, 100);
        const messages = await channel.messages.fetch({ limit: batchSize });
        if (messages.size === 0) break;

        // Keep only messages younger than 14 days (bulk delete limitation)
        const twoWeeksAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
        const deletable = messages.filter(m => m.createdTimestamp > twoWeeksAgo);

        if (deletable.size > 0) {
          const deleted = await channel.bulkDelete(deletable, true);
          deletedTotal += deleted.size;
          remaining -= deleted.size;
        } else {
          // No deletable messages left in this batch
          break;
        }

        if (messages.size < 100) break; // reached end of channel history

        // Short delay to respect rate limits
        await new Promise(resolve => setTimeout(resolve, 1500));
      }

      // Send a public confirmation message in the channel (as the original did)
      await channel.send(`<:broom:1508838152406696006> Purged **${deletedTotal}** messages.`);

      // Edit the ephemeral reply to let the admin know the operation completed
      await interaction.editReply(`✅ Deleted ${deletedTotal} messages.`);
      logModAction(interaction.guild.id, interaction.user.id, null, 'purge', null, deletedTotal);
      logger.info(`Purged ${deletedTotal} messages in ${interaction.guild.name} by ${interaction.user.tag}`);
    } catch (error) {
      logger.error('Purge command error:', error);
      await interaction.editReply('❌ An error occurred during the purge.');
    }
  },
};