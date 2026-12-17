// src/slashcommands/control/removebadword.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { loadBadWords, saveBadWords, logModAction } = require('../../utils/moderation');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:removebadword');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('removebadword')
    .setDescription('Remove a word from the server bad‑words list.')
    .addStringOption(option =>
      option.setName('word')
        .setDescription('The word to remove')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const wordToRemove = interaction.options.getString('word').trim().toLowerCase();
    const guildId = interaction.guild.id;

    const currentWords = loadBadWords(guildId);
    if (currentWords.length === 0) {
      return interaction.reply({
        content: '📭 The bad‑words list is already empty.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const index = currentWords.findIndex(w => w.toLowerCase() === wordToRemove);
    if (index === -1) {
      return interaction.reply({
        content: `❌ \`${wordToRemove}\` is not in the bad‑words list.`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    currentWords.splice(index, 1);
    saveBadWords(guildId, currentWords);
    logModAction(guildId, interaction.user.id, null, 'badword_remove', null, 1);

    logger.info(`[${interaction.guild.name}] Removed bad word "${wordToRemove}" by ${interaction.user.tag}`);
    await interaction.reply(`<:Positive:1508838207838486579> \`${wordToRemove}\` has been removed from the bad‑words list.`);
  },
};