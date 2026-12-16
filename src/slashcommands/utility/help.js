// src/slashcommands/utility/help.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:help');

const MAX_CHARS = 2000; // Discord DM message character limit

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Sends you the full command list via DM.'),

  async execute(interaction) {
    const isAdmin = interaction.member.permissions.has('ManageGuild');
    // Use slash commands collection (set up in index.js)
    const commands = interaction.client.slashCommands;

    // Group by category; admin-only commands hidden from non-admins
    const byCategory = new Map();
    for (const [name, cmd] of commands) {
      const cmdData = cmd.data;
      if (!cmdData) continue;
      const isAdminCmd = cmdData.default_member_permissions !== undefined;
      if (isAdminCmd && !isAdmin) continue;
      const category = cmd.category || 'utility';
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(`/${name} – ${cmdData.description || 'No description'}`);
    }

    const order = ['utility', 'music', 'fun', 'control'];
    let content = '**Meteion Commands** — all slash commands, type `/` to browse.\n';
    for (const category of order) {
      const list = byCategory.get(category);
      if (!list?.length) continue;
      content += `\n**${category[0].toUpperCase() + category.slice(1)}**\n`;
      content += list.sort().join('\n') + '\n';
    }
    if (!content) content = 'No commands available.';

    // Split into chunks if necessary
    const chunks = [];
    let remaining = content;
    while (remaining.length > 0) {
      if (remaining.length <= MAX_CHARS) {
        chunks.push(remaining);
        break;
      }
      let splitAt = remaining.lastIndexOf('\n', MAX_CHARS);
      if (splitAt === -1 || splitAt < MAX_CHARS / 2) {
        splitAt = MAX_CHARS;
      }
      chunks.push(remaining.slice(0, splitAt));
      remaining = remaining.slice(splitAt).trimStart();
    }

    // Try to send DMs
    let dmSuccess = true;
    try {
      for (const chunk of chunks) {
        await interaction.user.send(chunk);
      }
    } catch (err) {
      logger.warn(`Could not DM help to ${interaction.user.tag}: ${err.message}`);
      dmSuccess = false;
    }

    // Reply in the channel (ephemeral) to confirm or warn
    if (dmSuccess) {
      await interaction.reply({
        content: `<:Positive:1508838207838486579> I've sent you a DM with the command list.`,
        flags: [MessageFlags.Ephemeral],
      });
    } else {
      await interaction.reply({
        content: '❌ I could not send you a DM. Please make sure your DMs are open and try again.',
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};