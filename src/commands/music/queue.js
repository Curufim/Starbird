// src/commands/music/queue.js
const { getQueue, getCurrent, getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:queue');

module.exports = {
  name: 'queue',
  description: 'Show the current music queue.',
  async execute(message, args) {
    const state = getGuildState(message.guild.id);

    // Safety: getQueue should always return an array, but fallback just in case
    const queue = getQueue(message.guild.id) || [];
    const current = getCurrent(message.guild.id);

    if (!current && queue.length === 0) {
      const warning = await message.channel.send('📭 The queue is empty.');
      setTimeout(() => warning.delete().catch(() => {}), 10_000);
      return;
    }else if(current && queue.length === 0) {
      const warning = await message.channel.send('📭 The queue is empty.');
      setTimeout(() => warning.delete().catch(() => {}), 10_000);
      return;
    }

    const MAX_SONGS = 20;
    const MAX_FIELD_VALUE_LENGTH = 1024;
    const MAX_EMBED_TOTAL = 5500;

    const songsToShow = queue.slice(0, MAX_SONGS);
    const totalInQueue = queue.length;

    // Helper: field name with numbering
    function fieldName(index, total) {
      return total === 1 ? 'Up Next' : `Up Next (${index + 1}/${total})`;
    }

    // First pass: split lines into groups that fit in a single field (≤1024 chars)
    const fieldGroups = [];
    let currentGroup = [];
    let currentLength = 0;

    for (let i = 0; i < songsToShow.length; i++) {
      const video = songsToShow[i];
      const line = `${i + 1}. [${video.title}](${video.url})`;

      const addedLength = currentGroup.length === 0 ? line.length : (currentLength + 1 + line.length);
      if (addedLength > MAX_FIELD_VALUE_LENGTH && currentGroup.length > 0) {
        fieldGroups.push(currentGroup);
        currentGroup = [];
        currentLength = 0;
      }

      currentGroup.push(line);
      currentLength = currentGroup.length === 1 ? line.length : currentLength + 1 + line.length;
    }
    if (currentGroup.length > 0) {
      fieldGroups.push(currentGroup);
    }

    // Second pass: build embeds from field groups
    const embedsToSend = [];
    let currentEmbedFields = [];
    let currentEmbedDescription = current ? `**Now Playing:** [${current.title}](${current.url})` : 'Nothing playing.';
    let currentEmbedSize = currentEmbedDescription.length;

    for (let i = 0; i < fieldGroups.length; i++) {
      const group = fieldGroups[i];
      const value = group.join('\n');
      const fieldNameText = fieldName(i, fieldGroups.length);
      const fieldSize = fieldNameText.length + value.length;

      if (currentEmbedSize + fieldSize > MAX_EMBED_TOTAL && currentEmbedFields.length > 0) {
        embedsToSend.push({
          color: 0x27cbfe,
          title: embedsToSend.length === 0 ? '🎵 Music Queue' : '🎵 Music Queue (cont.)',
          description: embedsToSend.length === 0 ? currentEmbedDescription : undefined,
          fields: currentEmbedFields,
        });

        currentEmbedFields = [];
        currentEmbedSize = 0;
        currentEmbedDescription = null;
      }

      currentEmbedFields.push({ name: fieldNameText, value: value, inline: false });
      currentEmbedSize += fieldSize;
    }

    if (currentEmbedFields.length > 0) {
      embedsToSend.push({
        color: 0x27cbfe,
        title: embedsToSend.length === 0 ? '🎵 Music Queue' : '🎵 Music Queue (cont.)',
        description: embedsToSend.length === 0 ? currentEmbedDescription : undefined,
        fields: currentEmbedFields,
        footer: totalInQueue > MAX_SONGS ? { text: `Showing ${MAX_SONGS} of ${totalInQueue} songs` } : undefined,
      });
    }

    for (const embed of embedsToSend) {
      await message.channel.send({ embeds: [embed] });
    }
  },
};