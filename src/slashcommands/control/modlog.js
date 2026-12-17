// src/slashcommands/control/modlog.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { db } = require('../../utils/db');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:modlog');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('modlog')
    .setDescription('Show recent moderation actions in this server.')
    .addIntegerOption(option =>
      option.setName('limit')
        .setDescription('How many actions to show (1-25, default 15)')
        .setMinValue(1)
        .setMaxValue(25))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const limit = interaction.options.getInteger('limit') || 15;
    const rows = db.prepare(`
      SELECT ts, user_id, target_id, value, meta FROM events
      WHERE guild_id = ? AND type = 'mod_action'
      ORDER BY id DESC LIMIT ?`).all(interaction.guild.id, limit);

    if (rows.length === 0) {
      return interaction.reply({
        content: 'No moderation actions recorded yet.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const lines = rows.map(r => {
      let meta = {};
      try { meta = JSON.parse(r.meta || '{}'); } catch { /* keep empty */ }
      const when = `<t:${Math.floor(Date.parse(r.ts) / 1000)}:R>`;
      const actor = r.user_id ? `<@${r.user_id}>` : 'automated';
      const target = r.target_id ? ` → <@${r.target_id}>` : '';
      const detail = meta.detail ? ` (${meta.detail})` : '';
      const value = r.value !== null && r.value !== undefined ? ` ×${r.value}` : '';
      return `${when} **${meta.action || 'action'}**${detail}${value} by ${actor}${target}`;
    });

    const embed = {
      color: 0x27cbfe,
      title: '🛡️ Moderation Log',
      description: lines.join('\n'),
      footer: { text: `Last ${rows.length} action(s)` },
      timestamp: new Date().toISOString(),
    };
    logger.info(`Modlog shown in ${interaction.guild.name} by ${interaction.user.tag}`);
    await interaction.reply({ embeds: [embed], flags: [MessageFlags.Ephemeral] });
  },
};
