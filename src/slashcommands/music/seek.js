const { SlashCommandBuilder } = require('discord.js');
const { getCurrent, seekTo } = require('../../utils/musicManager');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('seek')
    .setDescription('Jump to a timestamp in the current song.')
    .addStringOption(option =>
      option.setName('timestamp').setDescription('Example: 1:30 or 90').setRequired(true)),
  async execute(interaction) {
    const current = getCurrent(interaction.guild.id);
    if (!current) return interaction.reply({ content: '❌ No song is playing.', ephemeral: true });
    const raw = interaction.options.getString('timestamp');
    const match = raw.match(/^(\d+):(\d{2})$/);
    const seconds = match ? parseInt(match[1]) * 60 + parseInt(match[2]) : parseInt(raw);
    if (isNaN(seconds) || seconds < 0) {
      return interaction.reply({ content: '❌ Invalid timestamp. Use `1:30` or `90`.', ephemeral: true });
    }
    await interaction.deferReply();
    await seekTo(interaction.guild, seconds);
    const fmt = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    await interaction.editReply(`⏩ Jumped to **${fmt}** in **${current.title}**`);
  },
};
