// src/slashcommands/utility/poll.js
// Polls with ledger. Creation gated by ManageMessages; closing by the
// creator or ManageMessages; results open to everyone.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const polls = require('../../utils/polls');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:poll');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create and manage polls.')
    .addSubcommand(sub => sub
      .setName('create')
      .setDescription('Create a poll (requires Manage Messages).')
      .addStringOption(o => o.setName('question').setDescription('Poll question').setRequired(true).setMaxLength(256))
      .addStringOption(o => o.setName('option1').setDescription('First option').setRequired(true).setMaxLength(80))
      .addStringOption(o => o.setName('option2').setDescription('Second option').setRequired(true).setMaxLength(80))
      .addStringOption(o => o.setName('option3').setDescription('Third option').setMaxLength(80))
      .addStringOption(o => o.setName('option4').setDescription('Fourth option').setMaxLength(80))
      .addStringOption(o => o.setName('option5').setDescription('Fifth option').setMaxLength(80))
      .addNumberOption(o => o.setName('duration_hours').setDescription('Hours until close (default 24)').setMinValue(0.05).setMaxValue(720))
      .addBooleanOption(o => o.setName('anonymous').setDescription('Hide voter names in results (default false)')))
    .addSubcommand(sub => sub
      .setName('close')
      .setDescription('Close a poll early (creator or Manage Messages).')
      .addIntegerOption(o => o.setName('id').setDescription('Poll ID').setRequired(true).setMinValue(1)))
    .addSubcommand(sub => sub
      .setName('results')
      .setDescription('Show current or final results of a poll.')
      .addIntegerOption(o => o.setName('id').setDescription('Poll ID').setRequired(true).setMinValue(1))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'create') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
        return interaction.reply({ content: 'You need the Manage Messages permission to create polls.', flags: [MessageFlags.Ephemeral] });
      }
      const options = [1, 2, 3, 4, 5]
        .map(i => interaction.options.getString(`option${i}`))
        .filter(Boolean);
      const poll = polls.createPoll({
        guildId: interaction.guild.id,
        channelId: interaction.channel.id,
        creatorId: interaction.user.id,
        question: interaction.options.getString('question'),
        options,
        durationHours: interaction.options.getNumber('duration_hours') ?? 24,
        anonymous: interaction.options.getBoolean('anonymous') ?? false,
      });
      const closes = Math.floor(Date.parse(poll.closes_at) / 1000);
      await interaction.reply({
        content: `📊 Poll #${poll.id} by <@${interaction.user.id}> · closes <t:${closes}:R> · vote below, change anytime until close.`,
        embeds: [polls.resultsEmbed(poll.id)],
        components: polls.pollButtons(poll),
      });
      const msg = await interaction.fetchReply();
      polls.setPollMessage(poll.id, msg.id);
      logger.info(`Poll #${poll.id} created in ${interaction.guild.name} by ${interaction.user.tag}`);
      return;
    }

    const id = interaction.options.getInteger('id');
    const poll = polls.getPoll(id);
    if (!poll || poll.guild_id !== interaction.guild.id) {
      return interaction.reply({ content: `Poll #${id} not found in this server.`, flags: [MessageFlags.Ephemeral] });
    }

    if (sub === 'results') {
      return interaction.reply({ embeds: [polls.resultsEmbed(id)], flags: [MessageFlags.Ephemeral] });
    }

    if (sub === 'close') {
      const allowed = poll.creator_id === interaction.user.id ||
        interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
      if (!allowed) {
        return interaction.reply({ content: 'Only the poll creator or Manage Messages can close this poll.', flags: [MessageFlags.Ephemeral] });
      }
      if (poll.status !== 'open') {
        return interaction.reply({ content: `Poll #${id} is already closed.`, flags: [MessageFlags.Ephemeral] });
      }
      await interaction.reply({ content: `Closing poll #${id}…`, flags: [MessageFlags.Ephemeral] });
      await polls.closePoll(interaction.client, id, 'manual');
    }
  },
};
