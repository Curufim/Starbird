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

    const publicCmds = [];
    const adminCmds = [];

    // Separate commands by permission requirements
    for (const [name, cmd] of commands) {
      const cmdData = cmd.data;
      if (!cmdData) continue;

      // Check if the command is admin‑only (has default member permissions set)
      const isAdminCmd = cmdData.default_member_permissions !== undefined;
      const description = cmdData.description || 'No description';
      const cmdText = `/${name} – ${description}`;

      if (isAdminCmd) {
        adminCmds.push(cmdText);
      } else {
        publicCmds.push(cmdText);
      }
    }

    // Build the full content
    let content = '';
    if (publicCmds.length > 0) {
      content += '**Everyone Commands**\n';
      content += publicCmds.join('\n');
    }
    if (adminCmds.length > 0 && isAdmin) {
      if (publicCmds.length > 0) content += '\n\n';
      content += '**Admin Commands**\n';
      content += adminCmds.join('\n');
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