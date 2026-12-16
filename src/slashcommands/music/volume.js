const { SlashCommandBuilder } = require('discord.js');
const { getCurrent, setVolume } = require('../../utils/musicManager');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('volume')
    .setDescription('Set playback volume (0-100).')
    .addIntegerOption(option =>
      option.setName('level').setDescription('Volume level (0 = mute, 100 = normal)')
        .setRequired(true).setMinValue(0).setMaxValue(100)),
  async execute(interaction) {
    if (!getCurrent(interaction.guild.id)) {
      return interaction.reply({ content: '❌ No active playback.', ephemeral: true });
    }
    const level = interaction.options.getInteger('level');
    setVolume(interaction.guild.id, level / 100);
    await interaction.reply(`🔊 Volume set to **${level}%**`);
  },
};
