// src/events/interactionCreate.js
const { createLogger } = require('../utils/logger');
const config = require('../utils/config');
const { getAutoRoleSession, setAutoRoleSession, deleteAutoRoleSession } = require('../utils/database');
const logger = createLogger('EVENT:interactionCreate');

// Re‑build embed and buttons (duplicated from guildMemberAdd for simplicity)
function buildRoleSelectionEmbed(guild, selectedRoles) {
  const roles = config.get(`autoRoles_${guild.id}`) || [];
  const desc = `Welcome to **${guild.name}**! Please select any roles you'd like to have.\n` +
    `Selected roles: ${selectedRoles.length > 0 ? selectedRoles.map(id => `<@&${id}>`).join(', ') : 'none'}\n\n` +
    `Click the buttons below to toggle roles, then press **Submit** when you're done.\n` +
    `You can also press **Cancel** to skip this step.`;
  return { color: 0x27cbfe, title: 'Choose Your Roles', description: desc, footer: { text: 'This session expires after 24 hours.' } };
}

function buildRoleButtons(guild, selectedRoles, guildId) {
  const { ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');
  const roles = config.get(`autoRoles_${guild.id}`) || [];
  const rows = [];
  let curRow = new ActionRowBuilder();
  let cnt = 0;
  for (const rid of roles) {
    const role = guild.roles.cache.get(rid);
    if (!role) continue;
    const isSel = selectedRoles.includes(rid);
    const btn = new ButtonBuilder()
      .setCustomId(`autorole_toggle_${guildId}_${rid}`)
      .setLabel(role.name)
      .setStyle(isSel ? ButtonStyle.Secondary : ButtonStyle.Primary);//cor selecionado/não-selecionado
    curRow.addComponents(btn);
    cnt++;
    if (cnt === 5) { rows.push(curRow); curRow = new ActionRowBuilder(); cnt = 0; }
  }
  if (curRow.components.length) rows.push(curRow);

  const lastRow = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder().setCustomId(`autorole_submit_${guildId}`).setLabel('Submit').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`autorole_cancel_${guildId}`).setLabel('Cancel').setStyle(ButtonStyle.Danger)
    );
  rows.push(lastRow);
  return rows;
}

module.exports = {
  name: 'interactionCreate',
  once: false,
  async execute(interaction) {
    if (!interaction.isButton()) return;
    if (interaction.customId.startsWith('poll_vote_')) {
      const polls = require('../utils/polls');
      const [, , pollId, optionIndex] = interaction.customId.split('_');
      const result = polls.castVote(Number(pollId), interaction.user.id, Number(optionIndex));
      if (result === 'closed') {
        return interaction.reply({ content: 'This poll is closed.', ephemeral: true });
      }
      if (result === 'invalid') {
        return interaction.reply({ content: 'Invalid option.', ephemeral: true });
      }
      const poll = polls.getPoll(Number(pollId));
      await interaction.update({ embeds: [polls.resultsEmbed(Number(pollId))], components: polls.pollButtons(poll) });
      return interaction.followUp({ content: result === 'changed' ? 'Vote changed.' : 'Vote recorded.', ephemeral: true });
    }

    if (!interaction.customId.startsWith('autorole_')) return;

    const parts = interaction.customId.split('_');
    const command = parts[1]; // toggle / submit / cancel
    const guildId = parts[2];
    const guild = interaction.client.guilds.cache.get(guildId);
    if (!guild) {
      return interaction.reply({ content: 'Error: server not found.', ephemeral: true });
    }

    const userId = interaction.user.id;
    const session = getAutoRoleSession(userId, guildId);
    if (!session) {
      return interaction.reply({ content: 'This session has expired or is no longer valid.', ephemeral: true });
    }

    let selectedRoles = session.selectedRoles || [];

    if (command === 'toggle') {
      const roleId = parts[3];
      if (selectedRoles.includes(roleId)) {
        selectedRoles = selectedRoles.filter(r => r !== roleId);
      } else {
        selectedRoles.push(roleId);
      }
      session.selectedRoles = selectedRoles;
      setAutoRoleSession(userId, guildId, session);

      const embed = buildRoleSelectionEmbed(guild, selectedRoles);
      const components = buildRoleButtons(guild, selectedRoles, guildId);
      return interaction.update({ embeds: [embed], components });
    }

    if (command === 'submit') {
      const member = await guild.members.fetch(userId).catch(() => null);
      if (member) {
        for (const roleId of selectedRoles) {
          const role = guild.roles.cache.get(roleId);
          if (role && !member.roles.cache.has(roleId)) {
            await member.roles.add(role, 'Auto‑role selection').catch(err => logger.error(`Failed to add role: ${err}`));
          }
        }
      }
      deleteAutoRoleSession(userId, guildId);
      return interaction.update({ content: '✅ Roles updated! Welcome!', embeds: [], components: [] });
    }

    if (command === 'cancel') {
      deleteAutoRoleSession(userId, guildId);
      return interaction.update({ content: '❌ Role selection cancelled.', embeds: [], components: [] });
    }

    return interaction.reply({ content: 'Unknown action.', ephemeral: true });
  },
};