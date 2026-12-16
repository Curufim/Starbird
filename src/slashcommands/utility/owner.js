// src/slashcommands/utility/owner.js
const { SlashCommandBuilder } = require('discord.js');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:owner');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('owner')
    .setDescription('Get info about the bot creator.'),

  async execute(interaction) {
    await interaction.reply('*This bot is made by Curufim*<:star:1508838174305030306> \n *lobato.marcos00@gmail.com*');
    logger.info(`Owner command executed by ${interaction.user.tag}`);
  },
};