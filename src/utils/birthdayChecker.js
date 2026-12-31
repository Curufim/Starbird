const { getEntriesByKey } = require('./database');
const { db } = require('./db');
const config = require('./config');
const { createLogger } = require('./logger');
const logger = createLogger('BIRTHDAY_CHECK');

// Daily hybrid (replaces hourly full scans):
// - startup catch-up check (covers downtime),
// - one daily check at 00:05 America/Sao_Paulo,
// - immediate check after /setbirthday and /setbirthdaychannel,
// - failure-only retry (15 min, backing off to hourly) until the
//   36-hour belated window expires; no timer exists when nothing failed.
// Duplicate prevention is structural: the ledger PK (guild, user, year)
// is claimed before sending and released only if sending fails, so a
// congratulation can never be sent twice for the same year.
const BELATED_WINDOW_MS = 36 * 3600 * 1000;
const TZ = 'America/Sao_Paulo';
const DAILY_HOUR = 0;
const DAILY_MINUTE = 5;
const RETRY_BASE_MS = 15 * 60 * 1000;
const RETRY_MAX_MS = 3600 * 1000;

function zonedParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = t => Number(parts.find(p => p.type === t).value);
  return {
    year: get('year'), month: get('month'), day: get('day'),
    hour: get('hour'), minute: get('minute'), second: get('second'),
  };
}

function spDateParts(date) {
  const { year, month, day } = zonedParts(date);
  return { year, month, day };
}

// UTC instant of a wall-clock time in TZ, derived through Intl so a
// future DST change cannot shift the boundary by an hour.
function zonedTimeToUtcMs(year, month, day, hour = 0, minute = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offsetAt = ms => {
    const p = zonedParts(new Date(ms));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
      - Math.floor(ms / 1000) * 1000;
  };
  let utc = guess - offsetAt(guess);
  utc = guess - offsetAt(utc); // settle if the offset changes near the guess
  return utc;
}

function spDayStartMs({ year, month, day }) {
  return zonedTimeToUtcMs(year, month, day, 0, 0);
}

// Next daily 00:05 SP run strictly after `now`.
function nextDailyRunMs(now = new Date()) {
  const today = spDateParts(now);
  let candidate = zonedTimeToUtcMs(today.year, today.month, today.day, DAILY_HOUR, DAILY_MINUTE);
  if (candidate <= now.getTime()) {
    const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
    candidate = zonedTimeToUtcMs(
      tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(),
      DAILY_HOUR, DAILY_MINUTE);
  }
  return candidate;
}

function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

// Latest occurrence of (day, month) on or before today (SP), or null.
// Feb 29 birthdays occur only in leap years, as before.
function latestOccurrence(day, month, today) {
  for (const year of [today.year, today.year - 1]) {
    if (month === 2 && day === 29 && !isLeap(year)) continue;
    if (year === today.year && (month > today.month || (month === today.month && day > today.day))) continue;
    return { year, month, day };
  }
  return null;
}

const claimStmt = db.prepare(
  'INSERT OR IGNORE INTO birthday_announcements (guild_id, user_id, year, announced_at, status) VALUES (?, ?, ?, ?, ?)');
const unclaimStmt = db.prepare(
  'DELETE FROM birthday_announcements WHERE guild_id = ? AND user_id = ? AND year = ?');
// Legacy hourly checker wrote 'skipped' rows; they must not block a
// birthday later edited into the same year. Announced/belated rows stay.
const clearSkippedStmt = db.prepare(
  "DELETE FROM birthday_announcements WHERE guild_id = ? AND user_id = ? AND year = ? AND status = 'skipped'");

function retryDelayMs(attempt) {
  return Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
}

let running = false;
let retryTimer = null;
let retryAttempt = 0;
let dailyTimer = null;

function scheduleRetry(client, failures, nowMs) {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (!failures.length) { retryAttempt = 0; return null; }
  const earliestExpiry = Math.min(...failures.map(f => f.expiresAtMs));
  const delay = Math.min(retryDelayMs(retryAttempt), earliestExpiry - nowMs);
  retryAttempt++;
  if (delay <= 0) return null; // belated window already closed
  retryTimer = setTimeout(() => {
    retryTimer = null;
    checkBirthdays(client).catch(err => logger.error('Birthday retry failed:', err));
  }, delay);
  if (retryTimer.unref) retryTimer.unref();
  return nowMs + delay;
}

async function checkBirthdays(client, now = new Date(), { scheduleRetry: wantRetry = true } = {}) {
  if (running) return { announced: 0, failed: 0, retryAtMs: null };
  running = true;
  const failures = [];
  let announced = 0;
  try {
    const today = spDateParts(now);
    for (const guild of client.guilds.cache.values()) {
      try {
        // Find due candidates before touching Discord: no due birthday,
        // no channel fetch. Occurrences older than the belated window
        // are simply ignored (no 'skipped' ledger writes); the next
        // occurrence year re-arms naturally.
        const due = [];
        for (const entry of getEntriesByKey('birthday', guild.id)) {
          const parts = String(entry.value).split('/');
          const day = parseInt(parts[0], 10);
          const month = parseInt(parts[1], 10);
          const birthYear = parts.length === 3 ? parseInt(parts[2], 10) : null;
          if (!day || !month) continue;

          const occ = latestOccurrence(day, month, today);
          if (!occ) continue;
          const startMs = spDayStartMs(occ);
          const ageMs = now.getTime() - startMs;
          if (ageMs < 0 || ageMs > BELATED_WINDOW_MS) continue;
          due.push({ entry, occ, birthYear, expiresAtMs: startMs + BELATED_WINDOW_MS });
        }
        if (!due.length) continue;

        const channelId = config.get(`birthdayChannel_${guild.id}`);
        if (!channelId) continue; // config trigger rechecks once set
        const channel = guild.channels.cache.get(channelId)
          || await guild.channels.fetch(channelId).catch(() => null);
        if (!channel) {
          for (const d of due) failures.push(d);
          logger.error(`Birthday channel ${channelId} unreachable in ${guild.name}; will retry`);
          continue;
        }

        for (const { entry, occ, birthYear, expiresAtMs } of due) {
          const belated = !(occ.year === today.year && occ.month === today.month && occ.day === today.day);
          // Claim before sending; release the claim if sending fails so
          // the failure retry can re-attempt. Existing announced/belated
          // claim (changes === 0) means already congratulated this year.
          clearSkippedStmt.run(guild.id, entry.userid, occ.year);
          const claim = claimStmt.run(guild.id, entry.userid, occ.year,
            now.toISOString(), belated ? 'belated' : 'announced');
          if (claim.changes === 0) continue;

          try {
            const user = await client.users.fetch(entry.userid);
            const age = birthYear ? occ.year - birthYear : null;
            let text;
            if (belated) {
              text = `<:cake:1508838162401857718> **Belated Happy Birthday, ${user}!** <:star:1508838174305030306>\n`
                + (age ? `You turned **${age} years old** yesterday!\n` : 'Hope your day was great!\n')
                + 'https://imgur.com/a/birthday-2-I9xtMih';
            } else if (age) {
              text = `<:cake:1508838162401857718> **Happy Birthday, ${user}!** <:star:1508838174305030306>\nYou are **${age} years old** today!\nhttps://imgur.com/a/birthday-2-I9xtMih`;
            } else {
              text = `<:cake:1508838162401857718> **Happy Birthday, ${user}!** <:star:1508838174305030306>\nhttps://imgur.com/a/birthday-2-I9xtMih`;
            }
            await channel.send(text);
            announced++;
            logger.info(`[${guild.name}] Birthday ${belated ? 'belated ' : ''}announced for ${entry.userid} (${occ.year})`);
          } catch (err) {
            unclaimStmt.run(guild.id, entry.userid, occ.year);
            failures.push({ expiresAtMs });
            logger.error(`Birthday announce failed in ${guild.name} for ${entry.userid}:`, err.message);
          }
        }
      } catch (error) {
        logger.error(`Error checking birthdays for ${guild.name}:`, error);
      }
    }
  } finally {
    running = false;
  }
  const retryAtMs = wantRetry ? scheduleRetry(client, failures, now.getTime()) : null;
  return { announced, failed: failures.length, retryAtMs };
}

// Startup catch-up + daily 00:05 SP check. Config commands trigger
// checkBirthdays directly; failures schedule their own retry.
function scheduleBirthdayChecks(client) {
  checkBirthdays(client).catch(err => logger.error('Birthday check error:', err));
  const arm = () => {
    const delay = nextDailyRunMs(new Date()) - Date.now();
    dailyTimer = setTimeout(() => {
      checkBirthdays(client).catch(err => logger.error('Birthday check error:', err));
      arm();
    }, delay);
    if (dailyTimer.unref) dailyTimer.unref();
  };
  arm();
}

module.exports = {
  checkBirthdays,
  scheduleBirthdayChecks,
  nextDailyRunMs,
  spDayStartMs,
  retryDelayMs,
  BELATED_WINDOW_MS,
};
