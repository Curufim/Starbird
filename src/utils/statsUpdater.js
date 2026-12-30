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
const retryAttempts = new Map();         // guildId -> consecutive failures
const lastEmbedSignatures = new Map();   // guildId -> content signature
const updateChains = new Map();          // guildId -> serialized update promise

const MIN_UPDATE_INTERVAL = 60 * 1000;   // at most one routine edit per minute
const COALESCE_INTERVAL = 60 * 1000;     // event bursts share one update
const OPEN_VOICE_REFRESH_INTERVAL = 5 * 60 * 1000;
const RETRY_BASE_INTERVAL = 60 * 1000;
const RETRY_MAX_INTERVAL = 30 * 60 * 1000;
const MSG_THRESHOLD = 10;
const VOICE_THRESHOLD_MS = 10 * 60 * 1000;

function retryDelay(attempt) {
  return Math.min(
    RETRY_MAX_INTERVAL,
    RETRY_BASE_INTERVAL * (2 ** Math.max(0, attempt)));
}

function embedSignature(embed) {
  if (!embed) return null;
  // The footer timestamp changes on every render; excluding it lets an
  // unchanged page skip a Discord edit entirely.
  return JSON.stringify([embed.color || null, embed.title || null,
    embed.description || null]);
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
async function updateStatsEmbedOnce(guild) {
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
    const signature = embedSignature(embed);
    const existingSignature = lastEmbedSignatures.get(guild.id) ||
      embedSignature(message?.embeds?.[0]);
    let unchanged = false;
    if (message && existingSignature === signature) {
      unchanged = true;
    } else if (message) {
      await message.edit({ embeds: [embed] });
    } else {
      const newMsg = await channel.send({ embeds: [embed] });
      config.set(`statsMessage_${guild.id}`, newMsg.id);
      message = newMsg;
    }
    lastEmbedSignatures.set(guild.id, signature);
    retryAttempts.delete(guild.id);
    lastUpdate.set(guild.id, Date.now());
    return {
      ok: true,
      unchanged,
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

// Serialize edits per guild. An immediate voice-leave update requested
// while another edit is in flight queues behind it and then renders the
// newest data, instead of racing two Discord edits.
function updateStatsEmbed(guild) {
  const guildId = guild.id;
  const previous = updateChains.get(guildId) || Promise.resolve();
  const run = previous.catch(() => { }).then(() => updateStatsEmbedOnce(guild));
  updateChains.set(guildId, run);
  run.finally(() => {
    if (updateChains.get(guildId) === run) updateChains.delete(guildId);
  }).catch(() => { });
  return run;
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

// Mark the guild dirty and arrange an update. Routine events coalesce
// for 60 seconds; the first event starts the window and later events do
// not extend it. Voice leave/setup/manual paths bypass the window.
function scheduleStatsUpdate(guild, { immediate = false } = {}) {
  if (!guild?.id) return Promise.resolve(false);
  markDirty(guild.id);
  guildRefs.set(guild.id, guild);
  if (immediate) {
    clearPendingTimer(guild.id);
    return conditionalUpdate(guild, { force: true });
  }
  const sinceLast = Date.now() - (lastUpdate.get(guild.id) || 0);
  scheduleTimer(guild, Math.max(COALESCE_INTERVAL, MIN_UPDATE_INTERVAL - sinceLast));
  return Promise.resolve(false);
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
    // Stay dirty and retry with exponential backoff (1m, 2m, 4m, ...
    // capped at 30m); never report or record a false success.
    markDirty(guildId);
    const attempt = retryAttempts.get(guildId) || 0;
    retryAttempts.set(guildId, attempt + 1);
    scheduleTimer(guild, retryDelay(attempt));
    return false;
  }
  retryAttempts.delete(guildId);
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
  retryDelay,
  COALESCE_INTERVAL,
  OPEN_VOICE_REFRESH_INTERVAL,
  MAX_DISPLAY_ROWS,
};
