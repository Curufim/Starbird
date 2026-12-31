// src/slashcommands/utility/setbirthday.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { upsertEntry } = require('../../utils/database');
const { checkBirthdays } = require('../../utils/birthdayChecker');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:setbirthday');

/**
 * Parse date input. Supports DD/MM or DD/MM/YY or DD/MM/YYYY.
 * Returns an object { formatted: "DD/MM" or "DD/MM/YYYY", hasYear: boolean }
 */
function parseDate(input) {
  const match = input.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!match) throw new Error('Invalid format. Use DD/MM or DD/MM/YY(YY).');

  let [, day, month, year] = match;
  day = parseInt(day, 10);
  month = parseInt(month, 10);

  if (month < 1 || month > 12) throw new Error('Month must be between 1 and 12.');
  if (day < 1 || day > 31) throw new Error('Day must be between 1 and 31.');

  const checkYear = year ? parseInt(year, 10) : 2001;
  const realYear = year ? (parseInt(year, 10) < 100 ? parseInt(year, 10) + 2000 : parseInt(year, 10)) : null;
  const daysInMonth = [31, (realYear && realYear % 4 === 0 && (realYear % 100 !== 0 || realYear % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > daysInMonth[month - 1]) throw new Error(`Invalid day for given month.`);

  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');

  if (year) {
    let yyyy = parseInt(year, 10);
    if (yyyy < 100) yyyy += 2000;
    return { formatted: `${dd}/${mm}/${yyyy}`, hasYear: true };
  } else {
    return { formatted: `${dd}/${mm}`, hasYear: false };
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setbirthday')
    .setDescription('Store or update a birthday.')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user whose birthday to set')
        .setRequired(true)
    )
    .addStringOption(option =>
      option.setName('date')
        .setDescription('Date in DD/MM, DD/MM/YY, or DD/MM/YYYY format')
        .setRequired(true)
    ),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('user');
    const dateInput = interaction.options.getString('date');

    logger.info(`Executed by ${interaction.user.tag} in ${interaction.guild.name}`);

    let parsed;
    try {
      parsed = parseDate(dateInput);
    } catch (err) {
      return interaction.reply({ content: `❌ ${err.message}`, flags: [MessageFlags.Ephemeral] });
    }

    try {
      const result = upsertEntry('birthday', interaction.guild.id, targetUser.id, parsed.formatted);
      const msg = result.created
        ? `<:Positive:1508838207838486579> Birthday for ${targetUser.tag} set to **${parsed.formatted}**.`
        : `<:Positive:1508838207838486579> Birthday for ${targetUser.tag} updated to **${parsed.formatted}**.`;
      await interaction.reply(msg);
      // Daily hybrid: a birthday set for today announces immediately.
      checkBirthdays(interaction.client)
        .catch(err => logger.error('Birthday check after setbirthday failed:', err));
    } catch (error) {
      logger.error('Setbirthday failed:', error);
      await interaction.reply({ content: '❌ Something went wrong.', flags: [MessageFlags.Ephemeral] });
    }
  },
};