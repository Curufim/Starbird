// src/utils/statsUpdater.js
const config = require('./config');
const { getAllEntries } = require('./database');
const { db } = require('./db');
const { createLogger } = require('./logger');
const logger = createLogger('STATS_UPDATER');


// Column widths
const USER_COL_WIDTH = 19;
const MSG_COL_WIDTH = 5;
const VOICE_COL_WIDTH = 9;

// --- Event‑driven / throttle state ---
const statsDirty = new Map();            // guildId -> boolean
const lastUpdate = new Map();            // guildId -> timestamp
const msgCounters = new Map();           // guildId -> count since last update
const voiceAccumulators = new Map();     // guildId -> ms since last update

const MIN_UPDATE_INTERVAL = 2 * 60 * 1000;   // 2 minutes
const MSG_THRESHOLD = 30;
const VOICE_THRESHOLD_MS = 30 * 60 * 1000;   // 30 minutes

function loadAllEntries() {
  try {
    return getAllEntries();
  } catch (err) {
    logger.error('Failed to load database:', err);
    return [];
  }
}

function padRight(str, len) {
  return String(str).slice(0, len).padEnd(len, ' ');
}

function padLeft(str, len) {
  return String(str).slice(0, len).padStart(len, ' ');
}

function formatMs(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

async function updateStatsEmbed(guild) {
  try {
    const channelId = config.get(`statsChannel_${guild.id}`);
    const messageId = config.get(`statsMessage_${guild.id}`);
    if (!channelId || !messageId) return;

    const channel = guild.channels.cache.get(channelId);
    if (!channel) return;

    // Totals = baseline counters + events since baseline (docs/analytics-design.md).
    // Falls back to legacy counter entries before the baseline migration runs.
    const statsMap = new Map();
    let totalMusicMs = 0;
    const hasBaseline = db.prepare(
      'SELECT COUNT(*) AS n FROM baseline_counters WHERE guild_id = ?').get(guild.id).n > 0;
    if (hasBaseline) {
      const add = (userId, field, amount) => {
        const cur = statsMap.get(userId) || { messages: 0, voiceMs: 0 };
        cur[field] += amount;
        statsMap.set(userId, cur);
      };
      for (const r of db.prepare(
        'SELECT user_id, metric, value FROM baseline_counters WHERE guild_id = ?').all(guild.id)) {
        if (r.metric === 'messages') add(r.user_id, 'messages', r.value);
        else if (r.metric === 'voice_ms') add(r.user_id, 'voiceMs', r.value);
        else if (r.metric === 'music_ms') totalMusicMs += r.value;
      }
      for (const r of db.prepare(`
        SELECT user_id, COUNT(*) AS n FROM events
        WHERE guild_id = ? AND type = 'message' GROUP BY user_id`).all(guild.id)) {
        add(r.user_id, 'messages', r.n);
      }
      for (const r of db.prepare(`
        SELECT user_id, COALESCE(SUM(value),0) AS ms FROM events
        WHERE guild_id = ? AND type = 'voice_leave' GROUP BY user_id`).all(guild.id)) {
        add(r.user_id, 'voiceMs', r.ms);
      }
      totalMusicMs += db.prepare(`
        SELECT COALESCE(SUM(value),0) AS ms FROM events
        WHERE guild_id = ? AND type = 'music_played'`).get(guild.id).ms;
    } else {
      const guildEntries = loadAllEntries().filter(e => e.guildId === guild.id);
      for (const entry of guildEntries.filter(e => e.key === `msg_${guild.id}`)) {
        statsMap.set(entry.userid, { messages: Number(entry.value) || 0, voiceMs: 0 });
      }
      for (const entry of guildEntries.filter(e => e.key === `voice_${guild.id}`)) {
        const existing = statsMap.get(entry.userid) || { messages: 0, voiceMs: 0 };
        existing.voiceMs = Number(entry.value) || 0;
        statsMap.set(entry.userid, existing);
      }
      for (const entry of guildEntries.filter(e => e.key === `music_${guild.id}`)) {
        totalMusicMs += Number(entry.value) || 0;
      }
    }

    let embed;
    if (statsMap.size === 0 && totalMusicMs === 0) {
      embed = {
        color: 0x27cbfe,
        title: '📊 Server Statistics',
        description: 'No data yet.',
        footer: { text: `Last updated: ${new Date().toLocaleString()}` },
      };
    } else {
      const sorted = [...statsMap.entries()]
        .map(([userId, stats]) => ({ userId, ...stats }))
        .sort((a, b) => b.voiceMs - a.voiceMs);

      let totalMessages = 0;
      let totalVoiceMs = 0;
      let deceased = 0;

      const lines = [];
      lines.push('```');
      lines.push(
        padRight('User', USER_COL_WIDTH) +
        padLeft('MSGs', MSG_COL_WIDTH) +
        padLeft('VC Time', VOICE_COL_WIDTH)
      );
      lines.push(
        '-'.repeat(USER_COL_WIDTH) +
        ' ' +
        '-'.repeat(MSG_COL_WIDTH) +
        ' ' +
        '-'.repeat(VOICE_COL_WIDTH)
      );

      for (const row of sorted) {
        // Try to get the guild member, but use the cached user as fallback
        let displayName;
        try {
          const member = await guild.members.fetch(row.userId).catch(() => null);
          if (member?.displayName) {
            displayName = member?.displayName;
          } else {
            displayName = 'Departed*';
            deceased = 1;
          }
        } catch {
          // If fetching fails entirely (e.g., network issue), fall back to the user ID
          displayName = 'Error';
          deceased = 1;
        }

        if (displayName.length > USER_COL_WIDTH) { //Slice the string to fit inside the user name row size
          displayName = displayName.slice(0, USER_COL_WIDTH);
        }

        const nameCol = padRight(displayName, USER_COL_WIDTH);
        const msgCol = padLeft(row.messages.toString(), MSG_COL_WIDTH);
        const voiceCol = padLeft(formatMs(row.voiceMs), VOICE_COL_WIDTH);
        lines.push(nameCol + ' ' + msgCol + ' ' + voiceCol + '      ');

        totalMessages += row.messages;
        totalVoiceMs += row.voiceMs;
      }

      lines.push(
        '-'.repeat(USER_COL_WIDTH) +
        ' ' +
        '-'.repeat(VOICE_COL_WIDTH) +
        ' ' +
        '-'.repeat(MSG_COL_WIDTH)
      );
      lines.push(
        padRight('Total', USER_COL_WIDTH) +
        ' ' +
        padLeft(totalMessages.toString(), MSG_COL_WIDTH) +
        ' ' +
        padLeft(formatMs(totalVoiceMs), VOICE_COL_WIDTH)
      );

      // --- Playback time row ---
      if (totalMusicMs > 0) {
        lines.push(
          padRight('Playback time', USER_COL_WIDTH+MSG_COL_WIDTH+1) +
          ' ' +
          padLeft(formatMs(totalMusicMs), VOICE_COL_WIDTH)
        );
      }

      if (deceased) {
        lines.push('');
        lines.push('*Not a member anymore.');
      }
      lines.push('```');

      embed = {
        color: 0x27cbfe,
        title: '📊 Server Statistics',
        description: lines.join('\n'),
        footer: { text: `Last updated: ${new Date().toLocaleString()}` },
      };
    }

    const message = await channel.messages.fetch(messageId).catch(() => null);
    if (message) {
      await message.edit({ embeds: [embed] });
    } else {
      const newMsg = await channel.send({ embeds: [embed] });
      config.set(`statsMessage_${guild.id}`, newMsg.id);
    }
  } catch (error) {
    logger.error(`Failed to update stats for ${guild.name}:`, error);
  }
}

// --- New helper functions ---
function markDirty(guildId) {
  statsDirty.set(guildId, true);
}

function canUpdate(guildId) {
  const last = lastUpdate.get(guildId) || 0;
  return Date.now() - last >= MIN_UPDATE_INTERVAL;
}

async function conditionalUpdate(guild) {
  const guildId = guild.id;
  if (!statsDirty.get(guildId)) return false;
  if (!canUpdate(guildId)) return false;

  await updateStatsEmbed(guild);
  statsDirty.set(guildId, false);
  lastUpdate.set(guildId, Date.now());
  msgCounters.set(guildId, 0);
  voiceAccumulators.set(guildId, 0);
  return true;
}

function addMessage(guildId) {
  const count = (msgCounters.get(guildId) || 0) + 1;
  msgCounters.set(guildId, count);
  markDirty(guildId);
  return count >= MSG_THRESHOLD;
}

function addVoiceTime(guildId, ms) {
  const total = (voiceAccumulators.get(guildId) || 0) + ms;
  voiceAccumulators.set(guildId, total);
  markDirty(guildId);
  return total >= VOICE_THRESHOLD_MS;
}

async function hourlyUpdateIfDirty(guild) {
  if (statsDirty.get(guild.id)) {
    await updateStatsEmbed(guild);
    statsDirty.set(guild.id, false);
    lastUpdate.set(guild.id, Date.now());
    msgCounters.set(guild.id, 0);
    voiceAccumulators.set(guild.id, 0);
  }
}

module.exports = {
  updateStatsEmbed,
  conditionalUpdate,
  addMessage,
  addVoiceTime,
  hourlyUpdateIfDirty
};