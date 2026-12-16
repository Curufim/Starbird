// src/commands/control/cleanpartial.js
const { PermissionsBitField, ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:cleanpartial');

module.exports = {
  name: 'cleanpartial',
  description: 'Add a channel to daily partial clean (keeps media/embeds/replies). Use `!cleanpartial list` to view all.',
  requiredPermissions: ['ManageGuild'],
  async execute(message, args) {
    const guildId = message.guild.id;
    const partialKey = `cleanPartialChannels_${guildId}`;
    const totalKey = `cleanTotalChannels_${guildId}`;

    // Helper: get current arrays
    const getPartialChannels = () => config.get(partialKey) || [];
    const getTotalChannels = () => config.get(totalKey) || [];

    if (args.length === 0 || args[0].toLowerCase() === 'list') {
      const channels = getPartialChannels();
      if (channels.length === 0) {
        return message.channel.send('🧹 No channels are set for partial daily clean.');
      }
      const mentions = channels.map(id => {
        const ch = message.guild.channels.cache.get(id);
        return ch ? ch.toString() : `deleted (${id})`;
      }).join(', ');
      return message.channel.send(`🧹 **Partial clean channels:** ${mentions}`);
    }

    // Resolve channel from argument
    const input = args[0];
    let channel;
    if (input.startsWith('<#') && input.endsWith('>')) {
      const id = input.replace(/[<#>]/g, '');
      channel = message.guild.channels.cache.get(id);
    } else if (/^\d+$/.test(input)) {
      channel = message.guild.channels.cache.get(input);
    } else {
      channel = message.guild.channels.cache.find(c => c.name === input && c.type === ChannelType.GuildText);
    }

    if (!channel) {
      return message.channel.send('❌ Channel not found.');
    }

    // Bot must have Manage Messages in that channel
    if (!message.guild.members.me.permissionsIn(channel).has(PermissionsBitField.Flags.ManageMessages)) {
      return message.channel.send('❌ I need **Manage Messages** permission in that channel.');
    }

    const partialChannels = getPartialChannels();
    const totalChannels = getTotalChannels();

    // Already in partial?
    if (partialChannels.includes(channel.id)) {
      return message.channel.send(`ℹ️ ${channel} is already set for partial daily clean.`);
    }

    // In total? Offer swap
    if (totalChannels.includes(channel.id)) {
      const swapMsg = await message.channel.send(
        `${channel} is currently set for **total daily clean**. Swap to **partial clean**? Reply **yes** or **no** within 30 seconds.`
      );
      const filter = m => m.author.id === message.author.id && ['yes','no'].includes(m.content.toLowerCase().trim());
      const collected = await message.channel.awaitMessages({ filter, max: 1, time: 30000, errors: ['time'] }).catch(() => null);
      await swapMsg.delete().catch(() => {});
      if (!collected || collected.size === 0) return message.channel.send('⏰ Timed out. Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
      const reply = collected.first();
      await reply.delete().catch(() => {});
      if (reply.content.toLowerCase().trim() !== 'yes') return message.channel.send('❌ Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));

      // Remove from total, add to partial
      const newTotal = totalChannels.filter(id => id !== channel.id);
      config.set(totalKey, newTotal);
      partialChannels.push(channel.id);
      config.set(partialKey, partialChannels);
      logger.info(`[${message.guild.name}] ${message.author.tag} swapped ${channel.name} from total to partial clean`);
      return message.channel.send(`<:Positive:1508838207838486579> Swapped ${channel} to **partial daily clean**.`);
    }

    // Not in any list – normal confirmation
    const warningMsg = await message.channel.send(
      `⚠️ **Add ${channel} to daily partial clean?**\n` +
      `Non-media/embed/reply messages younger than 14 days will be **permanently deleted every day**.\n` +
      `Reply **yes** to confirm or **no** to cancel within 30 seconds.`
    );

    const filter = m => m.author.id === message.author.id && ['yes','no'].includes(m.content.toLowerCase().trim());
    const collected = await message.channel.awaitMessages({ filter, max: 1, time: 30000, errors: ['time'] }).catch(() => null);
    await warningMsg.delete().catch(() => {});

    if (!collected || collected.size === 0) return message.channel.send('⏰ Timed out. Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
    const reply = collected.first();
    await reply.delete().catch(() => {});

    if (reply.content.toLowerCase().trim() === 'yes') {
      partialChannels.push(channel.id);
      config.set(partialKey, partialChannels);
      logger.info(`[${message.guild.name}] Added #${channel.name} to partial clean by ${message.author.tag}`);
      await message.channel.send(`<:Positive:1508838207838486579> ${channel} added to daily **partial clean**.`);
    } else {
      await message.channel.send('❌ Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
    }
  },
};