// src/slashcommands/control/initialize.js
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const config = require('../../utils/config');
const { performServerSetup } = require('../../utils/serverSetup');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:initialize');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('initialize')
    .setDescription('Run the full server setup (Meteion role, stats, default role, lockdown).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const guild = interaction.guild;
    const botMember = guild.members.me;

    // Permission check
    const requiredBotPerms = ['ManageRoles', 'ManageChannels'];
    const missing = requiredBotPerms.filter(perm => !botMember.permissions.has(perm));
    if (missing.length > 0) {
      return interaction.reply({
        content: `❌ I'm missing these permissions: **${missing.join(', ')}**.\n` +
                 `Make sure my role has them and is placed above the roles I need to manage.`,
        ephemeral: true,
      });
    }

    await interaction.deferReply(); // because the setup takes time

    let status = [];
    try {
      // --- Meteion role ---
      try {
        let role = guild.roles.cache.find(r => r.name === 'Meteion');
        if (!role) {
          role = await guild.roles.create({
            name: 'Meteion',
            color: '27cbfe',
            hoist: false,
            permissions: [],
            reason: 'Bot admin role (initialization)',
          });
          try {
            const botHighest = botMember.roles.highest;
            if (botHighest) await role.setPosition(Math.max(1, botHighest.position - 1));
          } catch (err) {
            logger.warn(`Could not set Meteion position: ${err.message}`);
          }
          status.push('<:Positive:1508838207838486579> Meteion role created.');
        } else {
          status.push('ℹ️ Meteion role already exists.');
        }
        if (!botMember.roles.cache.has(role.id)) {
          await botMember.roles.add(role);
        }
      } catch (err) {
        logger.error(`Meteion role error: ${err}`);
        return interaction.editReply('❌ Failed to create/manage the **Meteion** role. Check my permissions and role position.');
      }

      // --- Statistics channel ---
      try {
        const statsName = '📊-statistics';
        let statsChannel = guild.channels.cache.find(c => c.name === statsName && c.type === ChannelType.GuildText);
        if (statsChannel) {
          const messages = await statsChannel.messages.fetch({ limit: 100 });
          if (messages.size > 0) await statsChannel.bulkDelete(messages, true).catch(() => {});
          status.push('ℹ️ Statistics channel cleared.');
        } else {
          statsChannel = await guild.channels.create({
            name: statsName,
            type: ChannelType.GuildText,
            permissionOverwrites: [{ id: guild.id, deny: [PermissionFlagsBits.SendMessages] }],
            reason: 'Server statistics',
          });
          status.push('<:Positive:1508838207838486579> Statistics channel created.');
        }

        const embed = {
          color: 0x27cbfe,
          title: '📊 Server Statistics',
          description: 'No data yet.',
          footer: { text: `Last updated: ${new Date().toLocaleString()}` },
        };
        const msg = await statsChannel.send({ embeds: [embed] });
        config.set(`statsChannel_${guild.id}`, statsChannel.id);
        config.set(`statsMessage_${guild.id}`, msg.id);
      } catch (err) {
        logger.error(`Stats channel error: ${err}`);
        return interaction.editReply('❌ Failed to set up the **statistics channel**. Check my permissions and channel position.');
      }

      // --- Default role and channel lockdown ---
      try {
        await performServerSetup(guild);
        status.push('<:Positive:1508838207838486579> Default role & channels locked.');
      } catch (err) {
        logger.error(`Lockdown error: ${err}`);
        return interaction.editReply('❌ Failed during **channel lockdown**. Make sure my role can manage channel permissions.');
      }

      config.set(`setupDone_${guild.id}`, true);
      await interaction.editReply('<:star:1508838174305030306> **Server initialization complete:**\n' + status.join('\n'));
      logger.info(`Initialize completed in ${guild.name}`);
    } catch (err) {
      logger.error('Initialize crashed:', err);
      await interaction.editReply('❌ An unexpected error occurred. Check the console.');
    }
  },
};