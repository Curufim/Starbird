// src/commands/utility/ping.js
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:ping');

// Helper: convert seconds to a human-readable string
function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${days}d ${hours}h ${minutes}m ${secs}s`;
}

module.exports = {
  name: 'ping',
  description: 'Check if the bot is online and see its status.',
  requiredPermissions: ['ManageGuild'],
  async execute(message, args) {
    const client = message.client;

    // Show a "pinging..." message and edit it with results to visually show latency
    const startTime = Date.now();
    const reply = await message.channel.send('<:Positive:1508838207838486579> Pinging...');

    // WebSocket heartbeat latency
    const wsPing = client.ws.ping;

    // Uptime
    const uptimeSecs = process.uptime();
    const uptimeStr = formatUptime(uptimeSecs);

    // Server and user stats
    const guildCount = client.guilds.cache.size;
    const userCount = client.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0);

    // Memory usage (in MB)
    const memoryUsed = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2);

    // Build embed
    const embed = {
      color: 0x27cbfe,
      title: '🏓 Pong!',
      fields: [
        { name: 'WebSocket Latency', value: `${wsPing} ms`, inline: true },
        { name: 'Uptime', value: uptimeStr, inline: true },
        { name: 'Servers', value: `${guildCount}`, inline: true },
        { name: 'Users', value: `${userCount}`, inline: true },
        { name: 'Memory', value: `${memoryUsed} MB`, inline: true },
      ],
      footer: { text: `Bot is online and healthy` },
      timestamp: new Date().toISOString(),
    };

    // Edit the original pinging message
    await reply.edit({ content: null, embeds: [embed] });
    logger.info(`Ping command executed by ${message.author.tag}`);
  },
};