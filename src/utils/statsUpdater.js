// src/utils/statsUpdater.js
const config = require('./config');
const analytics = require('./analytics');
const { createLogger } = require('./logger');
const logger = createLogger('STATS_UPDATER');

// Column widths
const USER_COL_WIDTH = 19;
const MSG_COL_WIDTH = 5;
const VOICE_COL_WIDTH = 9;
// Discord embed descriptions cap at 4096 characters. Sixty rows plus an
// aggregated Others row stays comfortably below it at these widths.
const MAX_DISPLAY_ROWS = 60;

// --- Event-driven / throttle state ---
const statsDirty = new Map();            // guildId -> boolean
const lastUpdate = new Map();            // guildId -> timestamp
const msgCounters = new Map();           // guildId -> count since last update
const voiceAccumulators = new Map();     // guildId -> ms since last update
const pendingTimers = new Map();         // guildId -> timeout
const guildRefs = new Map();             // guildId -> guild (for timers)

const MIN_UPDATE_INTERVAL = 60 * 1000;   // at most one edit per minute
const UPDATE_DEBOUNCE = 15 * 1000;       // coalesce bursts of activity
const RETRY_INTERVAL = 5 * 60 * 1000;
const MSG_THRESHOLD = 10;
const VOICE_THRESHOLD_MS = 10 * 60 * 1000;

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

async function resolveDisplayNames(guild, rows) {
  const names = new Map();
  const missing = [];
  for (const row of rows) {
    const cached = guild.members.cache.get(row.userId);
    if (cached?.displayName) names.set(row.userId, cached.displayName);
    else missing.push(row.userId);
  }
  // Fetch uncached members in small parallel batches instead of one
  // sequential request per row.
  for (let i = 0; i < missing.length; i += 10) {
    const batch = missing.slice(i, i + 10);
    const fetched = await Promise.all(batch.map(userId =>
      guild.members.fetch(userId).catch(() => null)));
    fetched.forEach((member, index) => {
      names.set(batch[index], member?.displayName || null);
    });
  }
  return names;
}

// Returns { ok: true, ... } or { ok: false, reason }. Callers must not
// report success or clear the dirty flag when ok is false.
async function updateStatsEmbed(guild) {
  const channelId = config.get(`statsChannel_${guild.id}`);
  const messageId = config.get(`statsMessage_${guild.id}`);
  if (!channelId || !messageId) {
    const reason = 'statistics channel/message is not configured (run /setupstats)';
    logger.warn(`[${guild.name}] Stats update skipped: ${reason}`);
    return { ok: false, reason };
  }

  try {
    let channel = guild.channels.cache.get(channelId);
    if (!channel && guild.channels.fetch) {
      channel = await guild.channels.fetch(channelId).catch(() => null);
    }
    if (!channel) {
      const reason = `statistics channel ${channelId} was not found`;
      logger.warn(`[${guild.name}] Stats update failed: ${reason}`);
      return { ok: false, reason };
    }

    // Baseline + post-baseline events/sessions; open voice sessions
    // count up to now (see analytics.getLifetimeStats).
    const { users: statsMap, totalMusicMs } = analytics.getLifetimeStats(guild.id);
    const diagnostics = analytics.getStatsDiagnostics(guild.id);
    const totalMessagesAll = [...statsMap.values()]
      .reduce((sum, row) => sum + row.messages, 0);
    const totalVoiceMsAll = [...statsMap.values()]
      .reduce((sum, row) => sum + row.voiceMs, 0);
    if (statsMap.size === 0 && totalMusicMs === 0) {
      logger.warn(
        `[${guild.name}] Statistics query returned no rows for guild ${guild.id} ` +
        `from ${diagnostics.dbPath}: baseline=${diagnostics.baselineRows}, ` +
        `messageEvents=${diagnostics.messageEvents}, ` +
        `voiceSessions=${diagnostics.voiceSessions}, ` +
        `daily=${diagnostics.dailyRows}, legacy=${diagnostics.legacyCounters}; ` +
        `otherGuildBaseline=${diagnostics.otherGuildBaselineRows}, ` +
        `otherGuildMessageEvents=${diagnostics.otherGuildMessageEvents}`);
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
        .sort((a, b) => b.voiceMs - a.voiceMs || b.messages - a.messages);

      const totalMessages = sorted.reduce((sum, row) => sum + row.messages, 0);
      const totalVoiceMs = sorted.reduce((sum, row) => sum + row.voiceMs, 0);

      let display = sorted;
      let others = null;
      if (sorted.length > MAX_DISPLAY_ROWS) {
        display = sorted.slice(0, MAX_DISPLAY_ROWS - 1);
        const rest = sorted.slice(MAX_DISPLAY_ROWS - 1);
        others = {
          userId: null,
          messages: rest.reduce((sum, row) => sum + row.messages, 0),
          voiceMs: rest.reduce((sum, row) => sum + row.voiceMs, 0),
          count: rest.length,
        };
      }

      const names = await resolveDisplayNames(guild, display);
      let deceased = false;
      const lines = [];
      lines.push('```');
      lines.push(
        padRight('User', USER_COL_WIDTH) +
        padLeft('MSGs', MSG_COL_WIDTH) +
        padLeft('VC Time', VOICE_COL_WIDTH)
      );
      lines.push(
        '-'.repeat(USER_COL_WIDTH) + ' ' +
        '-'.repeat(MSG_COL_WIDTH) + ' ' +
        '-'.repeat(VOICE_COL_WIDTH)
      );

      const pushRow = (displayName, messages, voiceMs) => {
        lines.push(
          padRight(displayName, USER_COL_WIDTH) + ' ' +
          padLeft(messages.toString(), MSG_COL_WIDTH) + ' ' +
          padLeft(formatMs(voiceMs), VOICE_COL_WIDTH) + '      ');
      };
      for (const row of display) {
        let displayName = names.get(row.userId);
        if (!displayName) {
          displayName = 'Departed*';
          deceased = true;
        }
        pushRow(displayName, row.messages, row.voiceMs);
      }
      if (others) pushRow(`Others (${others.count})`, others.messages, others.voiceMs);

      lines.push(
        '-'.repeat(USER_COL_WIDTH) + ' ' +
        '-'.repeat(MSG_COL_WIDTH) + ' ' +
        '-'.repeat(VOICE_COL_WIDTH)
      );
      lines.push(
        padRight('Total', USER_COL_WIDTH) + ' ' +
        padLeft(totalMessages.toString(), MSG_COL_WIDTH) + ' ' +
        padLeft(formatMs(totalVoiceMs), VOICE_COL_WIDTH)
      );

      if (totalMusicMs > 0) {
        lines.push(
          padRight('Playback time', USER_COL_WIDTH + MSG_COL_WIDTH + 1) + ' ' +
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

    let message = null;
    try {
      message = await channel.messages.fetch(messageId);
    } catch (err) {
      // Only a genuinely deleted message is replaced. Permission or
      // network failures surface instead of posting duplicates.
      if (err?.code !== 10008) throw err;
    }
    if (message) {
      await message.edit({ embeds: [embed] });
    } else {
      const newMsg = await channel.send({ embeds: [embed] });
      config.set(`statsMessage_${guild.id}`, newMsg.id);
      message = newMsg;
    }
    lastUpdate.set(guild.id, Date.now());
    return {
      ok: true,
      channelId: channel.id,
      messageId: message.id,
      rows: statsMap.size,
      totalMessages: totalMessagesAll,
      totalVoiceMs: totalVoiceMsAll,
      totalMusicMs,
      noData: statsMap.size === 0 && totalMusicMs === 0,
      diagnostics,
    };
  } catch (error) {
    logger.error(`Failed to update stats for ${guild.name}:`, error);
    return { ok: false, reason: error.message || String(error) };
  }
}

function markDirty(guildId) {
  statsDirty.set(guildId, true);
}

function clearPendingTimer(guildId) {
  const timer = pendingTimers.get(guildId);
  if (timer) clearTimeout(timer);
  pendingTimers.delete(guildId);
}

function scheduleTimer(guild, delay) {
  const guildId = guild.id;
  guildRefs.set(guildId, guild);
  if (pendingTimers.has(guildId)) return;
  const timer = setTimeout(() => {
    pendingTimers.delete(guildId);
    const target = guildRefs.get(guildId);
    if (target) conditionalUpdate(target, { force: true }).catch(() => { });
  }, Math.max(0, delay));
  if (timer.unref) timer.unref();
  pendingTimers.set(guildId, timer);
}

// Mark the guild dirty and arrange an update. Bursts coalesce behind the
// debounce/minimum interval, and a throttled update is retried by timer
// instead of waiting for the next message or the hourly check.
function scheduleStatsUpdate(guild) {
  if (!guild?.id) return;
  markDirty(guild.id);
  const sinceLast = Date.now() - (lastUpdate.get(guild.id) || 0);
  scheduleTimer(guild, Math.max(UPDATE_DEBOUNCE, MIN_UPDATE_INTERVAL - sinceLast));
}

async function conditionalUpdate(guild, { force = false } = {}) {
  const guildId = guild.id;
  guildRefs.set(guildId, guild);
  if (!statsDirty.get(guildId) && !force) return false;
  const sinceLast = Date.now() - (lastUpdate.get(guildId) || 0);
  if (!force && sinceLast < MIN_UPDATE_INTERVAL) {
    scheduleTimer(guild, MIN_UPDATE_INTERVAL - sinceLast);
    return false;
  }

  clearPendingTimer(guildId);
  const result = await updateStatsEmbed(guild);
  if (!result.ok) {
    // Stay dirty and retry; never report or record a false success.
    markDirty(guildId);
    scheduleTimer(guild, RETRY_INTERVAL);
    return false;
  }
  statsDirty.set(guildId, false);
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
  if (statsDirty.get(guild.id)) return conditionalUpdate(guild, { force: true });
  return false;
}

// Open voice time grows without new events, so a periodic caller uses
// this to keep the page current during long sessions.
async function refreshStatsIfNeeded(guild) {
  if (statsDirty.get(guild.id) || analytics.hasOpenVoiceSessions(guild.id)) {
    markDirty(guild.id);
    return conditionalUpdate(guild, { force: true });
  }
  return false;
}

module.exports = {
  updateStatsEmbed,
  conditionalUpdate,
  scheduleStatsUpdate,
  addMessage,
  addVoiceTime,
  hourlyUpdateIfDirty,
  refreshStatsIfNeeded,
  MAX_DISPLAY_ROWS,
};
