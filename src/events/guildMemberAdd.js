// src/events/guildMemberAdd.js
const { PermissionsBitField, ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');
const config = require('../utils/config');
const { createLogger } = require('../utils/logger');
const { findUsedInvite } = require('../utils/inviteCache');
const { incrementEntry } = require('../utils/database');
const { logEvent } = require('../utils/analytics');
const { setAutoRoleSession } = require('../utils/database');
const logger = createLogger('EVENT:guildMemberAdd');

// Random welcome messages for the public channel
const welcomeMessages = [
  `👋 Welcome to the server, %MEMBERID%! We're glad to have you here.`,
  `🎉 Hey %MEMBERID%, welcome! Make yourself at home.`,
  `✨ A wild %MEMBERID% appeared! Welcome!`,
  `🌟 %MEMBERID% just joined the party! Welcome!`,
  `💫 Welcome aboard, %MEMBERID%! Great to see you!`,
];

// Send the informative welcome embed to DM
async function sendWelcomeDM(member) {
  try {
    const embed = {
      color: 0x27cbfe,
      author: { name: 'Getting Started', icon_url: member.guild.iconURL({ dynamic: true }) },
      thumbnail: { url: member.guild.iconURL({ dynamic: true }) },
      fields: [
        {
          name: '',
          value: 'Some channels are dedicated to bot commands and can be spammy.\nRight‑click any noisy channel → Mute Channel.',
        },
        {
          name: '<:pen:1508838047318544538> Know Your Members',
          value: 'Use `!name @user Real Name` to store someone’s real name.\nThen `!members` shows everyone’s real name in a table.',
        },
        {
          name: '<:star:1508838174305030306> Handy Commands',
          value: '`!birthdays` – see all stored birthdays\n`!nextbirthday` – who’s up next?\n`!members` – list of members & real names\n`!help` – full command list',
        },
      ],
      footer: { text: 'Enjoy your stay!', icon_url: member.guild.client.user.displayAvatarURL() },
    };
    await member.send({ embeds: [embed] });
    logger.info(`Welcome DM sent to ${member.user.tag}`);
  } catch (err) {
    logger.warn(`Could not send welcome DM to ${member.user.tag}: ${err.message}`);
  }
}

// Build embed for role selection
function buildRoleSelectionEmbed(guild, selectedRoles = []) {
  const roles = config.get(`autoRoles_${guild.id}`) || [];
  const description = `Welcome to **${guild.name}**! Please select any roles you'd like to have.\n` +
    `Selected roles: ${selectedRoles.length > 0 ? selectedRoles.map(id => `<@&${id}>`).join(', ') : 'none'}\n\n` +
    `Click the buttons below to toggle roles, then press **Submit** when you're done.\n` +
    `You can also press **Cancel** to skip this step.`;
  return {
    color: 0x27cbfe,
    title: 'Choose Your Roles',
    description,
    footer: { text: 'This session expires after 24 hours.' },
  };
}

// Build buttons with guildId embedded in customId
function buildRoleButtons(guild, selectedRoles = [], guildId) {
  const roles = config.get(`autoRoles_${guild.id}`) || [];
  const rows = [];
  let currentRow = new ActionRowBuilder();
  let count = 0;

  for (const roleId of roles) {
    const role = guild.roles.cache.get(roleId);
    if (!role) continue;
    const isSelected = selectedRoles.includes(roleId);
    const btn = new ButtonBuilder()
      .setCustomId(`autorole_toggle_${guildId}_${roleId}`)
      .setLabel(role.name)
      .setStyle(isSelected ? ButtonStyle.Success : ButtonStyle.Primary);
    currentRow.addComponents(btn);
    count++;
    if (count === 5) {
      rows.push(currentRow);
      currentRow = new ActionRowBuilder();
      count = 0;
    }
  }
  if (currentRow.components.length > 0) rows.push(currentRow);

  const lastRow = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder()
        .setCustomId(`autorole_submit_${guildId}`)
        .setLabel('Submit')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`autorole_cancel_${guildId}`)
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
    );
  rows.push(lastRow);
  return rows;
}

module.exports = {
  name: 'guildMemberAdd',
  once: false,
  async execute(member) {
    if (member.user.bot) return;

    const guild = member.guild;
    if (!guild.available || !guild.members.me) return;

    // --- Default role assignment (unchanged) ---
    const defaultRoleId = config.get(`defaultRole_${guild.id}`);
    if (defaultRoleId) {
      const role = guild.roles.cache.get(defaultRoleId);
      if (role) {
        try {
          await member.roles.add(role, 'Default role for new members');
          logger.info(`Assigned default role ${role.name} to ${member.user.tag}`);
        } catch (error) {
          logger.error(`Failed to assign default role to ${member.user.tag}:`, error);
        }
      }
    }

    // --- Invite tracking (unchanged) ---
    let inviteLog = null;
    try {
      const inviteData = await findUsedInvite(guild);
      if (inviteData) {
        try { incrementEntry(`invites_count_${guild.id}`, guild.id, inviteData.inviterId, 1); } catch { }
        logEvent('member_join', { guildId: guild.id, userId: member.id, targetId: inviteData.inviterId });
        inviteLog = inviteData;
        logger.info(`[${guild.name}] ${member.user.tag} used invite ${inviteData.code} by ${inviteData.inviterId}`);
      }
    } catch (err) {
      logger.error(`[${guild.name}] Invite detection error:`, err);
    }

    if (!inviteLog) logEvent('member_join', { guildId: guild.id, userId: member.id });

    // --- Invite log message (unchanged) ---
    const inviteLogChannelId = config.get(`inviteLogChannel_${guild.id}`);
    if (inviteLogChannelId && inviteLog) {
      const inviter = await guild.client.users.fetch(inviteLog.inviterId).catch(() => null);
      const channel = guild.channels.cache.get(inviteLogChannelId);
      if (channel && inviter) {
        try {
          await channel.send(`📨 ${member.user.tag} joined using an invite from **${inviter.tag}** (code: \`${inviteLog.code}\`)`);
        } catch (err) { logger.error(`Failed to send invite log:`, err); }
      }
    }

    // --- Auto‑role selection via DM ---
    const autoEnabled = config.get(`autoRolesEnabled_${guild.id}`);
    if (autoEnabled) {
      try {
        const dmChannel = await member.createDM().catch(() => null);
        if (dmChannel) {
          const selectedRoles = [];
          const embed = buildRoleSelectionEmbed(guild, selectedRoles);
          const components = buildRoleButtons(guild, selectedRoles, guild.id);
          const msg = await dmChannel.send({ embeds: [embed], components });

          // Store session (24 hours)
          const sessionData = {
            guildId: guild.id,
            userId: member.id,
            selectedRoles: [],
            messageId: msg.id,
            channelId: dmChannel.id,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          };
          setAutoRoleSession(member.id, guild.id, sessionData);
          logger.info(`[${guild.name}] Auto‑role prompt sent to ${member.user.tag}`);

          // Send welcome DM immediately after the role prompt
          await sendWelcomeDM(member);
        } else {
          // DMs closed, just send welcome DM
          await sendWelcomeDM(member);
        }
      } catch (err) {
        logger.warn(`Auto‑role DM failed for ${member.user.tag}: ${err.message}`);
        await sendWelcomeDM(member);
      }
    } else {
      // Auto‑role disabled – send normal welcome DM
      await sendWelcomeDM(member);
    }

    // --- Public welcome message (unchanged) ---
    const welcomeChannelId = config.get(`welcomeChannel_${guild.id}`);
    if (!welcomeChannelId) return;

    const welcomeChannel = guild.channels.cache.get(welcomeChannelId);
    if (!welcomeChannel) return;

    if (!welcomeChannel.permissionsFor(guild.members.me).has(PermissionsBitField.Flags.SendMessages)) {
      logger.warn(`[${guild.name}] Cannot send public welcome – missing permissions.`);
      return;
    }

    const publicMsg = welcomeMessages[Math.floor(Math.random() * welcomeMessages.length)].replace('%MEMBERID%', member.displayName);
    try {
      await welcomeChannel.send(publicMsg);
    } catch (error) {
      logger.error(`[${guild.name}] Failed to send public welcome:`, error);
    }
  },
};