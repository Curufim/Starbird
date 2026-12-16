// src/slashcommands/music/queue.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js'); // ← MessageFlags imported
const { getQueue, getCurrent, getGuildState } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:queue');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Show the current music queue.'),

  async execute(interaction) {
    const state = getGuildState(interaction.guild.id);
    const queue = getQueue(interaction.guild.id) || [];
    const current = getCurrent(interaction.guild.id);

    // Empty queue (no current song, nothing queued) or only current song playing
    if ((!current && queue.length === 0) || (current && queue.length === 0)) {
      return interaction.reply({
        content: '📭 The queue is empty.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // There is data to display – defer to gain time for building embeds
    await interaction.deferReply();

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

    // Send the first embed as the initial reply
    await interaction.editReply({ embeds: [embedsToSend[0]] });

    // Send any additional embeds as follow‑ups
    for (let i = 1; i < embedsToSend.length; i++) {
      await interaction.followUp({ embeds: [embedsToSend[i]] });
    }

    logger.info(`Queue displayed in ${interaction.guild.name} by ${interaction.user.tag}`);
  },
};