const { createLogger } = require('../utils/logger');
const logger = createLogger('EVENT:guildCreate');

// Tier 0: joining changes nothing. An admin opts in via /initialize.
module.exports = {
  name: 'guildCreate',
  once: false,
  async execute(guild) {
    logger.info(`Joined new guild: ${guild.name}`);
    const guide = [
      `👋 **Meteion** has joined **${guild.name}**. Nothing has been changed.`,
      'An admin can run:',
      '• `/initialize` — Meteion role, statistics channel, default role, welcome channel',
      '• `/initialize lockdown:true` — additionally lock channels to the default role (reversible via `/unlock`)',
      '• `/setup` — configuration health at any time',
      '• `/help` — full command list',
    ].join('\n');
    const target = guild.systemChannel
      || guild.channels.cache.find(c => c.isTextBased?.() && c.permissionsFor(guild.members.me)?.has('SendMessages'));
    if (target) await target.send(guide).catch(err => logger.warn(`Guide send failed: ${err.message}`));
  },
};
