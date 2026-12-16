// src/slashcommands/utility/listoffenses.js
const { SlashCommandBuilder } = require('discord.js');
const { loadBadWords } = require('../../utils/moderation');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:listoffenses');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('listoffenses')
    .setDescription('Show all prohibited behaviors and bad words in this server.'),

  async execute(interaction) {
    const offenses = [
      '**Fast Message Spam** – more than 7 messages in 5 seconds.',
      '**Duplicate Text** – 4+ identical consecutive messages or walls of repeated characters/words.',
      '**Link Spam** – 5+ external/invite links in 30 seconds.',
      '**Mass Mentions** – 10+ unique user mentions in a single message.',
      '**Excessive Newlines** – more than 10 blank line breaks.',
      '**Mention Spam** – sending messages with mentions too frequently.',
    ];

    const badWords = loadBadWords(interaction.guild.id);
    if (badWords.length > 0) {
      offenses.push('**Bad Words** – use of a prohibited word/phrase.');
    }

    const embed = {
      color: 0x27cbfe,
      title: '📜 Server Rules (Automated)',
      description: offenses.join('\n\n'),
      footer: { text: 'Violations will be warned; repeated offenses result in a 1‑hour mute.' },
    };

    if (badWords.length > 0) {
      embed.fields = [
        {
          name: '🚫 Bad Words List',
          value: badWords.join(', '),
          inline: false,
        },
      ];
    }

    logger.info(`Listoffenses shown in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply({ embeds: [embed] });
  },
};