// src/slashcommands/utility/name.js
const { SlashCommandBuilder } = require('discord.js');
const { upsertEntry } = require('../../utils/database');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:name');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('name')
    .setDescription('Store a real name for a user.')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to assign the real name to')
        .setRequired(true)
    )
    .addStringOption(option =>
      option.setName('realname')
        .setDescription('The real name to store')
        .setRequired(true)
    ),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('user');
    const realName = interaction.options.getString('realname').trim();
    if (!realName) {
      return interaction.reply({
        content: '❌ Please provide a real name.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    try {
      const result = upsertEntry('name', interaction.guild.id, targetUser.id, realName);
      const msg = result.created
        ? `<:Positive:1508838207838486579> Stored name for **${targetUser.tag}** → **${realName}**.`
        : `<:Positive:1508838207838486579> Updated name for **${targetUser.tag}** → **${realName}**.`;
      await interaction.reply(msg);
    } catch (error) {
      logger.error('Name command failed:', error);
      await interaction.reply({
        content: '❌ Something went wrong.',
        flags: [MessageFlags.Ephemeral],
      });
    }
  },
};