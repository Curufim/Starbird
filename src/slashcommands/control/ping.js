// src/slashcommands/utility/ping.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:ping');
const { db } = require('../../utils/db');

function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${days}d ${hours}h ${minutes}m ${secs}s`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check if the bot is online and see its status.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild), // same restriction as prefix version

  async execute(interaction) {
    const client = interaction.client;
    const startTime = Date.now();

    // Defer to give us time to compute, and to simulate the "pinging..." feel
    await interaction.deferReply({ ephemeral: false });

    const wsPing = client.ws.ping;
    const uptimeSecs = process.uptime();
    const uptimeStr = formatUptime(uptimeSecs);
    const guildCount = client.guilds.cache.size;
    const userCount = client.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0);
    const memoryUsed = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2);
    const dbStart = process.hrtime.bigint();
    db.prepare('SELECT 1').get();
    const dbLatencyMs = (Number(process.hrtime.bigint() - dbStart) / 1e6).toFixed(2);

    const embed = {
      color: 0x27cbfe,
      title: '🏓 Pong!',
      fields: [
        { name: 'WebSocket Latency', value: `${wsPing} ms`, inline: true },
        { name: 'Uptime', value: uptimeStr, inline: true },
        { name: 'Servers', value: `${guildCount}`, inline: true },
        { name: 'Users', value: `${userCount}`, inline: true },
        { name: 'Memory', value: `${memoryUsed} MB`, inline: true },
        { name: 'Database Latency', value: `${dbLatencyMs} ms`, inline: true },
      ],
      footer: { text: `Bot is online and healthy` },
      timestamp: new Date().toISOString(),
    };

    await interaction.editReply({ embeds: [embed] });
    logger.info(`Ping command executed by ${interaction.user.tag}`);
  },
};