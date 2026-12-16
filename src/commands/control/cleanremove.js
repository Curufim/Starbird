// src/commands/control/cleanremove.js
const { ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:cleanremove');

module.exports = {
  name: 'cleanremove',
  description: 'Remove a channel from all daily clean schedules (partial or total).',
  requiredPermissions: ['ManageGuild'],
  async execute(message, args) {
    if (args.length === 0) {
      return message.channel.send('Usage: `!cleanremove #channel`');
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

    const guildId = message.guild.id;
    const partialKey = `cleanPartialChannels_${guildId}`;
    const totalKey = `cleanTotalChannels_${guildId}`;

    let partialChannels = config.get(partialKey) || [];
    let totalChannels = config.get(totalKey) || [];

    const partialLength = partialChannels.length;
    const totalLength = totalChannels.length;
    partialChannels = partialChannels.filter(id => id !== channel.id);
    totalChannels = totalChannels.filter(id => id !== channel.id);

    if (partialChannels.length === partialLength && totalChannels.length === totalLength) {
      return message.channel.send(`ℹ️ ${channel} was not scheduled for any daily clean.`);
    }

    config.set(partialKey, partialChannels);
    config.set(totalKey, totalChannels);
    logger.info(`[${message.guild.name}] Removed #${channel.name} from daily clean by ${message.author.tag}`);
    await message.channel.send(`<:Positive:1508838207838486579> ${channel} removed from daily clean schedules.`);
  },
};