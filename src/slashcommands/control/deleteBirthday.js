// src/slashcommands/control/deletebirthday.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { deleteEntryByUser } = require('../../utils/database');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:deletebirthday');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('deletebirthday')
    .setDescription("Delete a user's stored birthday.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user whose birthday will be deleted')
        .setRequired(true)
    ),

  async execute(interaction) {
    const targetUser = interaction.options.getUser('user');
    if (!targetUser) return interaction.reply({ content: '❌ User not found.', ephemeral: true });

    try {
      const deleted = deleteEntryByUser('birthday', interaction.guild.id, targetUser.id);
      if (deleted) {
        await interaction.reply(`<:trashcan:1508838197373829131> Birthday of ${targetUser.tag} deleted.`);
      } else {
        await interaction.reply({ content: `❌ No birthday found for ${targetUser.tag}.`, ephemeral: true });
      }
    } catch (error) {
      logger.error('Deletebirthday failed:', error);
      await interaction.reply({ content: '❌ Something went wrong.', ephemeral: true });
    }
  },
};