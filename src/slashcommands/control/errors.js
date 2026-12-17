// src/slashcommands/control/errors.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { db } = require('../../utils/db');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:errors');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('errors')
    .setDescription('Show recent command errors in this server.')
    .addIntegerOption(option =>
      option.setName('limit')
        .setDescription('How many errors to show (1-25, default 15)')
        .setMinValue(1)
        .setMaxValue(25))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const limit = interaction.options.getInteger('limit') || 15;
    const rows = db.prepare(`
      SELECT ts, guild_id, user_id, meta FROM events
      WHERE guild_id = ? AND type = 'command_error'
      ORDER BY id DESC LIMIT ?`).all(interaction.guild.id, limit);

    if (rows.length === 0) {
      return interaction.reply({
        content: 'No command errors recorded.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const lines = rows.map(r => {
      let meta = {};
      try { meta = JSON.parse(r.meta || '{}'); } catch { /* keep empty */ }
      const when = `<t:${Math.floor(Date.parse(r.ts) / 1000)}:R>`;
      const who = r.user_id ? ` by <@${r.user_id}>` : '';
      return `${when} **/${meta.command || 'unknown'}** — ${meta.error_class || 'Error'}${who}`;
    });

    const embed = {
      color: 0x27cbfe,
      title: '⚠️ Command Errors',
      description: lines.join('\n'),
      footer: { text: `Last ${rows.length} error(s) in this server` },
      timestamp: new Date().toISOString(),
    };
    logger.info(`Errors shown in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply({ embeds: [embed], flags: [MessageFlags.Ephemeral] });
  },
};
