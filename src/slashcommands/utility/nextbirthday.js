// src/slashcommands/utility/nextbirthday.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getEntriesByKey } = require('../../utils/database');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:nextbirthday');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('nextbirthday')
    .setDescription("Show whose birthday is coming up next in this server."),

  async execute(interaction) {
    logger.info(`Executed by ${interaction.user.tag} in ${interaction.guild.name}`);

    try {
      const entries = getEntriesByKey('birthday', interaction.guild.id);
      if (entries.length === 0) {
        return interaction.reply({
          content: '📭 No birthdays stored.',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const today = new Date();
      const todayDay = today.getUTCDate();
      const todayMonth = today.getUTCMonth() + 1;

      // Parse and sort by (month, day)
      const parsed = entries.map(e => {
        const parts = e.value.split('/');
        const day = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10);
        return { ...e, day, month };
      }).sort((a, b) => {
        if (a.month !== b.month) return a.month - b.month;
        return a.day - b.day;
      });

      // Find the next birthday (including today if not yet passed)
      let next = null;
      for (const entry of parsed) {
        if (entry.month > todayMonth || (entry.month === todayMonth && entry.day >= todayDay)) {
          next = entry;
          break;
        }
      }

      // Wrap around to earliest next year
      if (!next && parsed.length > 0) {
        next = parsed[0];
      }

      if (!next) {
        return interaction.reply({
          content: '❌ Could not determine next birthday.',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const user = await interaction.guild.members.fetch(next.userid).catch(() => null);
      const userName = user ? user.user.tag : next.userid;

      await interaction.reply(`<:cake:1508838162401857718> **Next birthday:** ${userName} on ${next.value}`);
    } catch (error) {
      logger.error('Nextbirthday failed:', error);
      await interaction.reply({
        content: '❌ Something went wrong.',
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};