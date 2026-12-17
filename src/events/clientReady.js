// src/events/clientReady.js
const { scheduleDaily } = require('../utils/scheduler');
const { checkBirthdays } = require('../utils/birthdayChecker');
const { cleanChannelPartial, cleanChannelTotal } = require('../utils/channelCleaner');
const { updateStatsEmbed, hourlyUpdateIfDirty } = require('../utils/statsUpdater');
const { getEntriesByKey } = require('../utils/database');
const { fetchAndCache } = require('../utils/inviteCache');
const { syncNames } = require('../utils/nameSync');
const { checkPolls } = require('../utils/polls');
const { recoverMutes, scheduleWarnReset } = require('../utils/moderation');
const { createLogger } = require('../utils/logger');
const { getVoiceConnection } = require('@discordjs/voice');
const logger = createLogger('EVENT:clientReady');
const config = require('../utils/config');
const { Client, GatewayIntentBits, ActivityType } = require('discord.js');
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const fs = require('fs');
const path = require('path');
const os = require('os');


module.exports = {
  name: 'clientReady',
  once: true,
  async execute(client) {

    recoverMutes(client);
    scheduleWarnReset(client);


    console.log(`Logged in as ${client.user.tag}!`);
    // Set the bot's activity
    client.user.setActivity('Listening to !help', { type: ActivityType.Playing });

    process.on('exit', () => {
      // This won't handle crashes, but it's safe
      const tmpDir = os.tmpdir();
      // ... nothing heavy here
    });

    // 1. Clean up leftover temp audio files
    const tmpDir = os.tmpdir();
    fs.readdir(tmpDir, (err, files) => {
      if (err) return logger.error('Failed to read temp directory:', err);
      const ytdlpFiles = files.filter(f => f.startsWith('ytdlp-'));
      for (const file of ytdlpFiles) {
        const filePath = path.join(tmpDir, file);
        fs.unlink(filePath, (err) => {
          if (err) logger.warn(`Could not delete temp file ${filePath}: ${err.message}`);
          else logger.info(`Deleted leftover temp file: ${filePath}`);
        });
      }
    });

    // 2. Leave all voice channels the bot is still connected to
    for (const guild of client.guilds.cache.values()) {
      const connection = getVoiceConnection(guild.id);
      if (connection) {
        try {
          connection.destroy();
          logger.info(`[${guild.name}] Disconnected from voice on startup.`);
        } catch (err) {
          logger.warn(`[${guild.name}] Failed to leave voice: ${err.message}`);
        }
      }
    }

    // Initial invite cache for all guilds
    for (const guild of client.guilds.cache.values()) {
      fetchAndCache(guild).catch(err => logger.error(`Initial invite cache error in ${guild.name}:`, err));
    }

    syncNames(client).catch(err => logger.error('Name sync error:', err));
    setInterval(() => syncNames(client).catch(err => logger.error('Name sync error:', err)), 3600_000);

    // Hourly update if dirty
    setInterval(async () => {
      logger.info('Running hourly stats update (if dirty)...');
      for (const guild of client.guilds.cache.values()) {
        await hourlyUpdateIfDirty(guild).catch(err => logger.error(`Stats error in ${guild.name}:`, err));
      }
    }, 3600_000);

    // Initial stats update after 10 seconds
    setTimeout(() => {
      logger.info('Running initial stats update...');
      for (const guild of client.guilds.cache.values()) {
        updateStatsEmbed(guild).catch(err => logger.error(`Initial stats update error in ${guild.name}:`, err));
      }
    }, 10_000);

    // Poll ledger check: close due polls at startup, then every minute
    // (downtime closes late rather than never).
    checkPolls(client).catch(err => logger.error('Poll check error:', err));
    setInterval(() => checkPolls(client).catch(err => logger.error('Poll check error:', err)), 60_000);

    // Birthday ledger check: at startup, then hourly (idempotent; belated
    // announcements within 36 hours cover offline periods).
    checkBirthdays(client).catch(err => logger.error('Birthday check error:', err));
    setInterval(() => checkBirthdays(client).catch(err => logger.error('Birthday check error:', err)), 3600_000);
    const analytics = require('../utils/analytics');
    const { reconcileVoice } = require('../utils/voiceReconcile');
    reconcileVoice(client);
    scheduleDaily(7, 0, () => { analytics.rollupYesterday(); analytics.pruneOldEvents(); }); // 04:00 America/Sao_Paulo

    // Channel cleanup at 9:05 UTC
    scheduleDaily(9, 5, async () => {
      logger.info('Starting daily channel cleaning...');
      for (const guild of client.guilds.cache.values()) {
        const partialChannels = config.get(`cleanPartialChannels_${guild.id}`) || [];
        const totalChannels = config.get(`cleanTotalChannels_${guild.id}`) || [];

        for (const channelId of partialChannels) {
          const channel = guild.channels.cache.get(channelId);
          if (channel) {
            await cleanChannelPartial(channel).catch(err => logger.error(`Partial clean error in #${channel.name} (${guild.name}): ${err}`));
          }
        }
        for (const channelId of totalChannels) {
          const channel = guild.channels.cache.get(channelId);
          if (channel) {
            await cleanChannelTotal(channel).catch(err => logger.error(`Total clean error in #${channel.name} (${guild.name}): ${err}`));
          }
        }
      }
      logger.info('Daily cleaning complete.');
    });

  },
};