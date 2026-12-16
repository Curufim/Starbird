// src/slashcommands/control/unsilence.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { unmuteUser } = require('../../utils/moderation'); // we'll export this from moderation.js
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:unsilence');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unsilence')
        .setDescription('Lift a silence/mute from a user (restores default role and removes Silenced role).')
        .addUserOption(option =>
            option.setName('user')
                .setDescription('The user to unsilence')
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    async execute(interaction) {
        const guild = interaction.guild;
        const targetUser = interaction.options.getUser('user');
        const member = await guild.members.fetch(targetUser.id).catch(() => null);
        if (!member) {
            return interaction.reply({
                content: '❌ That user is not in this server.',
                flags: [MessageFlags.Ephemeral],
            });
        }

        // Check if the user actually has the Silenced role (optional, but good feedback)
        const { getSilencedRoleId } = require('../../utils/moderation'); // or config check
        const config = require('../../utils/config');
        const silencedRoleId = config.get(`silencedRole_${guild.id}`);
        if (!silencedRoleId || !member.roles.cache.has(silencedRoleId)) {
            return interaction.reply({
                content: `❌ ${member.user.tag} is not currently muted.`,
                flags: [MessageFlags.Ephemeral],
            });
        }

        try {
            await unmuteUser(guild, member.id, 'Manual unsilence by admin');
            logger.info(`[${guild.name}] ${interaction.user.tag} unsilenced ${member.user.tag}`);
            await interaction.reply(`✅ ${member.user.tag} has been unsilenced and their default role restored.`);
        } catch (error) {
            logger.error('Unsilence command failed:', error);
            await interaction.reply({
                content: '❌ Failed to unsilence the user. Check the console for details.',
                flags: [MessageFlags.Ephemeral],
            });
        }
    },
};