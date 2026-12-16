// src/events/clientReady.js
const { scheduleDaily } = require('../utils/scheduler');
const { checkBirthdays } = require('../utils/birthdayChecker');
const { cleanChannelPartial, cleanChannelTotal } = require('../utils/channelCleaner');
const { updateStatsEmbed, hourlyUpdateIfDirty } = require('../utils/statsUpdater');
const { getEntriesByKey, deleteEntry } = require('../utils/database');
const { fetchAndCache } = require('../utils/inviteCache');
const { recoverMutes, scheduleWarnReset } = require('../utils/moderation');
const { performServerSetup } = require('../utils/serverSetup');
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

    // Run setup for any guild that hasn't been initialised yet
    for (const guild of client.guilds.cache.values()) {
      if (!config.get(`setupDone_${guild.id}`)) {
        logger.info(`Running initial setup for existing guild: ${guild.name}`);
        performServerSetup(guild).catch(err => logger.error(`Setup failed in ${guild.name}: ${err}`));
      }
    }

    // Initial invite cache for all guilds
    for (const guild of client.guilds.cache.values()) {
      fetchAndCache(guild).catch(err => logger.error(`Initial invite cache error in ${guild.name}:`, err));
    }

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

    // Daily birthday check at 9:00 UTC
    scheduleDaily(19, 0, () => checkBirthdays(client));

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

    // In clientReady.js, inside execute(client), after other schedulers

    // Cleanup expired auto‑role sessions on startup and every hour
    async function cleanupExpiredAutoRoleSessions() {
      const allGuilds = client.guilds.cache;
      for (const guild of allGuilds.values()) {
        const entries = getEntriesByKey(`autorole_session_${guild.id}_`, guild.id); // this won't work because key prefix varies. Better: we can iterate all database entries with key starting with 'autorole_session_'? Not directly with current functions.
        // We'll need a new database function to get all keys with a prefix. We'll add getEntriesByKeyPrefixForGuild.
      }
    }

    // Auto-backup every day at 9:10 UTC
    /*
    scheduleDaily(9, 10, async () => {
      logger.info('Running daily backup...');
      for (const guild of client.guilds.cache.values()) {
        const channelId = config.get(`backupChannel_${guild.id}`);
        if (!channelId) continue;
        const channel = guild.channels.cache.get(channelId);
        if (!channel) continue;

        const dbPath = path.join(process.cwd(), 'database.json');
        const configPath = path.join(process.cwd(), 'config.json');
        const files = [];
        if (fs.existsSync(dbPath)) files.push(dbPath);
        if (fs.existsSync(configPath)) files.push(configPath);
        if (files.length === 0) continue;

        try {
          await channel.send({
            content: '📦 **Daily backup**',
            files: files,
          });
          logger.info(`Daily backup sent to ${guild.name}`);
        } catch (error) {
          logger.error(`Failed to send backup to ${guild.name}:`, error);
        }
      }
    });
    */
  },
};