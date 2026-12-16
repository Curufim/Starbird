// src/utils/channelCleaner.js
const { PermissionsBitField } = require('discord.js');
const { createLogger } = require('./logger');
const logger = createLogger('CHANNEL_CLEANER');

/**
 * Determine if a message is protected from partial deletion.
 * Protected: has stickers, polls, embeds, media attachments (image/video/audio),
 *            or is a reply to a protected message within the same batch.
 */
function isProtected(message, protectedIds = new Set()) {
  if (message.stickers.size > 0) return true;
  if (message.poll) return true;
  if (message.embeds.length > 0) return true;

  const mediaAttachments = message.attachments.filter(a =>
    a.contentType?.startsWith('image/') ||
    a.contentType?.startsWith('video/') ||
    a.contentType?.startsWith('audio/')
  );
  if (mediaAttachments.size > 0) return true;

  // If it's a reply and the referenced message is in the protected set, protect this too
  if (message.reference?.messageId) {
    if (protectedIds.has(message.reference.messageId)) return true;
  }
  return false;
}

/**
 * Delete all messages (except pinned) younger than 14 days from a channel.
 */
async function cleanChannelTotal(channel) {
  if (!channel || !channel.guild) return;
  const botMember = channel.guild.members.me;
  if (!botMember.permissionsIn(channel).has(PermissionsBitField.Flags.ManageMessages)) {
    logger.warn(`[${channel.guild.name}] Missing Manage Messages in #${channel.name} – cannot total clean.`);
    return;
  }
  logger.info(`[${channel.guild.name}] Starting total clean of #${channel.name}`);
  let deletedTotal = 0;
  let before = null;
  const twoWeeksAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;

  while (true) {
    const options = { limit: 100 };
    if (before) options.before = before;
    const batch = await channel.messages.fetch(options).catch(err => { logger.error(`Fetch error: ${err.message}`); return null; });
    if (!batch || batch.size === 0) break;

    const messagesArray = [...batch.values()];
    const oldest = messagesArray.reduce((a, b) => (a.createdTimestamp < b.createdTimestamp ? a : b));
    before = oldest.id;

    // Delete all messages younger than 14 days and not pinned
    const deletable = messagesArray.filter(msg => msg.createdTimestamp > twoWeeksAgo && !msg.pinned);
    if (deletable.length > 0) {
      try {
        const deleted = await channel.bulkDelete(deletable, true);
        deletedTotal += deleted.size;
        logger.info(`[${channel.guild.name}] Total clean: deleted ${deleted.size} in #${channel.name}`);
      } catch (err) { logger.error(`Bulk delete error: ${err.message}`); }
    }
    if (batch.size < 100) break;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  logger.info(`[${channel.guild.name}] Total clean finished: removed ${deletedTotal} messages total from #${channel.name}`);
}

/**
 * Delete only unprotected messages (keeping media/embeds/replies) younger than 14 days.
 */
async function cleanChannelPartial(channel) {
  if (!channel || !channel.guild) return;
  const botMember = channel.guild.members.me;
  if (!botMember.permissionsIn(channel).has(PermissionsBitField.Flags.ManageMessages)) {
    logger.warn(`[${channel.guild.name}] Missing Manage Messages in #${channel.name} – cannot partial clean.`);
    return;
  }
  logger.info(`[${channel.guild.name}] Starting partial clean of #${channel.name}`);
  let deletedTotal = 0;
  let before = null;
  const twoWeeksAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;

  while (true) {
    const options = { limit: 100 };
    if (before) options.before = before;
    const batch = await channel.messages.fetch(options).catch(err => { logger.error(`Fetch error: ${err.message}`); return null; });
    if (!batch || batch.size === 0) break;

    const messagesArray = [...batch.values()];
    const oldest = messagesArray.reduce((a, b) => (a.createdTimestamp < b.createdTimestamp ? a : b));
    before = oldest.id;

    // First pass: mark protected messages
    const protectedIds = new Set();
    for (const msg of messagesArray) {
      if (isProtected(msg)) protectedIds.add(msg.id);
    }
    // Second pass: messages that reply to a protected message become protected as well
    for (const msg of messagesArray) {
      if (msg.reference?.messageId && protectedIds.has(msg.reference.messageId)) {
        protectedIds.add(msg.id);
      }
    }

    // Collect deletable: not protected, not pinned, younger than 14 days
    const deletable = messagesArray.filter(
      msg => !protectedIds.has(msg.id) && msg.createdTimestamp > twoWeeksAgo && !msg.pinned
    );

    if (deletable.length > 0) {
      try {
        const deleted = await channel.bulkDelete(deletable, true);
        deletedTotal += deleted.size;
        logger.info(`[${channel.guild.name}] Partial clean: deleted ${deleted.size} in #${channel.name}`);
      } catch (err) { logger.error(`Bulk delete error: ${err.message}`); }
    }
    if (batch.size < 100) break;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  logger.info(`[${channel.guild.name}] Partial clean finished: removed ${deletedTotal} messages total from #${channel.name}`);
}

module.exports = { cleanChannelPartial, cleanChannelTotal };