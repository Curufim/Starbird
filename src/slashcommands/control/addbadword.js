// src/slashcommands/control/addbadword.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { saveBadWords, loadBadWords, logModAction } = require('../../utils/moderation');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:addbadwords');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('addbadwords')
    .setDescription('Add bad words to the server filter. Separate multiple words with commas.')
    .addStringOption(option =>
      option.setName('words')
        .setDescription('word1, word2, ...')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const input = interaction.options.getString('words');
    const words = input.split(',').map(w => w.trim()).filter(w => w.length > 0);
    if (words.length === 0) {
      return interaction.reply({ content: 'Please provide at least one word.', ephemeral: true });
    }

    const guildId = interaction.guild.id;
    const currentWords = loadBadWords(guildId);
    const newWords = [...new Set([...currentWords, ...words])];
    saveBadWords(guildId, newWords);
    logModAction(guildId, interaction.user.id, null, 'badword_add', null, newWords.length - currentWords.length);
    logger.info(`Added bad words to ${interaction.guild.name}: ${words}`);
    await interaction.reply(`<:Positive:1508838207838486579> Added bad words: ${words.join(', ')}`);
  },
};