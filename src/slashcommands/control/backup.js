// src/slashcommands/control/backup.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:backup');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Manually send a backup of the database and config files.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const dbPath = path.join(process.cwd(), 'database.json');
    const configPath = path.join(process.cwd(), 'config.json');

    const files = [];
    if (fs.existsSync(dbPath)) files.push({ attachment: dbPath, name: 'database.json' });
    if (fs.existsSync(configPath)) files.push({ attachment: configPath, name: 'config.json' });

    if (files.length === 0) {
      return interaction.reply({ content: '📭 No backup files found.', ephemeral: true });
    }

    try {
      await interaction.reply({
        content: '<:package:1508838121482096670> Here are the current backup files:',
        files: files,
        ephemeral: true,   // only the admin sees the backup files
      });
      logger.info(`Manual backup sent by ${interaction.user.tag} in ${interaction.guild.name}`);
    } catch (error) {
      logger.error('Backup command failed:', error);
      if (!interaction.replied) {
        await interaction.reply({ content: '❌ Failed to send backup.', ephemeral: true });
      } else {
        await interaction.followUp({ content: '❌ Failed to send backup.', ephemeral: true });
      }
    }
  },
};