// src/commands/control/cleantotal.js
const { PermissionsBitField, ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:cleantotal');

module.exports = {
  name: 'cleantotal',
  description: 'Add a channel to daily total clean (deletes all messages except pinned). Use `!cleantotal list` to view all.',
  requiredPermissions: ['ManageGuild'],
  async execute(message, args) {
    const guildId = message.guild.id;
    const totalKey = `cleanTotalChannels_${guildId}`;
    const partialKey = `cleanPartialChannels_${guildId}`;

    const getTotalChannels = () => config.get(totalKey) || [];
    const getPartialChannels = () => config.get(partialKey) || [];

    if (args.length === 0 || args[0].toLowerCase() === 'list') {
      const channels = getTotalChannels();
      if (channels.length === 0) {
        return message.channel.send('🧹 No channels are set for total daily clean.');
      }
      const mentions = channels.map(id => {
        const ch = message.guild.channels.cache.get(id);
        return ch ? ch.toString() : `deleted (${id})`;
      }).join(', ');
      return message.channel.send(`🧹 **Total clean channels:** ${mentions}`);
    }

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

    if (!channel) return message.channel.send('❌ Channel not found.');
    if (!message.guild.members.me.permissionsIn(channel).has(PermissionsBitField.Flags.ManageMessages)) {
      return message.channel.send('❌ I need **Manage Messages** permission in that channel.');
    }

    const totalChannels = getTotalChannels();
    const partialChannels = getPartialChannels();

    if (totalChannels.includes(channel.id)) {
      return message.channel.send(`ℹ️ ${channel} is already set for total daily clean.`);
    }

    // Swap from partial?
    if (partialChannels.includes(channel.id)) {
      const swapMsg = await message.channel.send(
        `${channel} is currently set for **partial daily clean**. Swap to **total clean**? Reply **yes** or **no** within 30 seconds.`
      );
      const filter = m => m.author.id === message.author.id && ['yes','no'].includes(m.content.toLowerCase().trim());
      const collected = await message.channel.awaitMessages({ filter, max: 1, time: 30000, errors: ['time'] }).catch(() => null);
      await swapMsg.delete().catch(() => {});
      if (!collected || collected.size === 0) return message.channel.send('⏰ Timed out. Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
      const reply = collected.first();
      await reply.delete().catch(() => {});
      if (reply.content.toLowerCase().trim() !== 'yes') return message.channel.send('❌ Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));

      const newPartial = partialChannels.filter(id => id !== channel.id);
      config.set(partialKey, newPartial);
      totalChannels.push(channel.id);
      config.set(totalKey, totalChannels);
      logger.info(`[${message.guild.name}] ${message.author.tag} swapped ${channel.name} from partial to total clean`);
      return message.channel.send(`<:Positive:1508838207838486579> Swapped ${channel} to **total daily clean**.`);
    }

    // Normal confirmation
    const warningMsg = await message.channel.send(
      `⚠️ **Add ${channel} to daily total clean?**\n` +
      `**ALL messages** (except pinned) younger than 14 days will be **permanently deleted every day**.\n` +
      `Reply **yes** to confirm or **no** to cancel within 30 seconds.`
    );
    const filter = m => m.author.id === message.author.id && ['yes','no'].includes(m.content.toLowerCase().trim());
    const collected = await message.channel.awaitMessages({ filter, max: 1, time: 30000, errors: ['time'] }).catch(() => null);
    await warningMsg.delete().catch(() => {});
    if (!collected || collected.size === 0) return message.channel.send('⏰ Timed out. Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
    const reply = collected.first();
    await reply.delete().catch(() => {});

    if (reply.content.toLowerCase().trim() === 'yes') {
      totalChannels.push(channel.id);
      config.set(totalKey, totalChannels);
      logger.info(`[${message.guild.name}] Added #${channel.name} to total clean by ${message.author.tag}`);
      await message.channel.send(`<:Positive:1508838207838486579> ${channel} added to daily **total clean**.`);
    } else {
      await message.channel.send('❌ Cancelled.').then(m => setTimeout(() => m.delete().catch(() => {}), 5000));
    }
  },
};