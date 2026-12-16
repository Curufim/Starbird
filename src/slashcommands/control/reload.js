// src/slashcommands/control/reload.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const path = require('path');
const fs = require('fs');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:reload');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reload')
    .setDescription('Hot‑reload a command or utility module. (Admin only)')
    .addStringOption(option =>
      option.setName('module')
        .setDescription('Path, e.g. slashcommands/music/lyrics or utils/musicManager')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    let input = interaction.options.getString('module').trim();

    // Strip a leading 'src/' or 'src\\' if present
    if (input.startsWith('src/') || input.startsWith('src\\')) {
      input = input.slice(4);
    }

    // Strip trailing '.js' if present
    if (input.endsWith('.js')) {
      input = input.slice(0, -3);
    }

    // Build full absolute path: <projectRoot>/src/<input>.js
    const projectRoot = process.cwd();
    const fullPath = path.join(projectRoot, 'src', ...input.split(/[\/\\]/));

    // Ensure the file exists
    if (!fs.existsSync(fullPath)) {
      return interaction.reply({
        content: `❌ File not found: \`${fullPath}\``,
        flags: [MessageFlags.Ephemeral],
      });
    }

    try {
      // Clear require cache and reload
      delete require.cache[require.resolve(fullPath)];
      require(fullPath);
      logger.info(`Reloaded module: ${input}`);
      await interaction.reply({
        content: `✅ Reloaded \`${input}\`.`,
        flags: [MessageFlags.Ephemeral],
      });
    } catch (error) {
      logger.error(`Reload failed for ${input}:`, error);
      await interaction.reply({
        content: `❌ Failed to reload: ${error.message}`,
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};