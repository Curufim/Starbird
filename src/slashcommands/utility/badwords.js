// src/slashcommands/utility/badwords.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { loadBadWords } = require('../../utils/moderation');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:badwords');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('badwords')
    .setDescription("Show the server's bad words list."),

  async execute(interaction) {
    const words = loadBadWords(interaction.guild.id);
    if (words.length === 0) {
      return interaction.reply({
        content: '📭 No bad words configured.',
        flags: [MessageFlags.Ephemeral],
      });
    }
    const embed = {
      color: 0x27cbfe,
      title: '🚫 Bad Words',
      description: words.join(', '),
    };
    await interaction.reply({ embeds: [embed] });
  },
};