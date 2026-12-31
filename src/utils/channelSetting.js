// Factory for set*channel commands: view / set (validated) / unset,
// stale-ID cleanup, consistent ephemeral replies.
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const config = require('./config');
const { createLogger } = require('./logger');

function makeChannelSetting({ name, label, key, description, onSet }) {
  const logger = createLogger(`SLASH:${name}`);
  return {
    data: new SlashCommandBuilder()
      .setName(name)
      .setDescription(description)
      .addChannelOption(o => o.setName('channel')
        .setDescription(`The ${label} channel. Leave empty to view current setting.`)
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText))
      .addBooleanOption(o => o.setName('unset')
        .setDescription(`Remove the ${label} channel setting`))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    async execute(interaction) {
      const guild = interaction.guild;
      const configKey = `${key}_${guild.id}`;
      const ephemeral = { flags: [MessageFlags.Ephemeral] };

      if (interaction.options.getBoolean('unset')) {
        config.set(configKey, null);
        logger.info(`${label} channel unset in ${guild.name} by ${interaction.user.tag}`);
        return interaction.reply({ content: `✅ ${label} channel unset.`, ...ephemeral });
      }

      const channel = interaction.options.getChannel('channel');
      if (!channel) {
        const currentId = config.get(configKey);
        const current = currentId ? guild.channels.cache.get(currentId) : null;
        if (currentId && !current) {
          config.set(configKey, null);
          return interaction.reply({ content: `⚠️ Stored ${label} channel no longer exists; setting cleared.`, ...ephemeral });
        }
        return interaction.reply({
          content: current ? `${label} channel is ${current}.` : `No ${label} channel set.`,
          ...ephemeral,
        });
      }

      const perms = channel.permissionsFor(guild.members.me);
      const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter(p => !perms?.has(p));
      if (missing.length) {
        return interaction.reply({
          content: `❌ I cannot use ${channel}: missing ${missing.join(', ')} there. Setting unchanged.`,
          ...ephemeral,
        });
      }
      config.set(configKey, channel.id);
      logger.info(`${label} channel set to #${channel.name} in ${guild.name} by ${interaction.user.tag}`);
      if (onSet) {
        Promise.resolve()
          .then(() => onSet(interaction))
          .catch(err => logger.error(`${label} onSet hook failed:`, err));
      }
      return interaction.reply({ content: `✅ ${label} channel set to ${channel}.`, ...ephemeral });
    },
  };
}

module.exports = { makeChannelSetting };
