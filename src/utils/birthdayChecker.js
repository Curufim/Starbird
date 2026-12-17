const { getEntriesByKey } = require('./database');
const { db } = require('./db');
const config = require('./config');
const { createLogger } = require('./logger');
const logger = createLogger('BIRTHDAY_CHECK');

// Idempotent ledger trigger (replaces the single daily 19:00 UTC timer):
// check at startup and hourly; announce when the birthday (America/Sao_Paulo
// date) is today and no ledger row exists for that year. If the bot was
// offline, announce belated within 36 hours of the birthday day start;
// beyond that, record a 'skipped' ledger row so it is never rechecked.
// The ledger PK (guild, user, year) makes duplicates structurally impossible.
const BELATED_WINDOW_MS = 36 * 3600 * 1000;
const TZ = 'America/Sao_Paulo';

function spDateParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const get = t => Number(parts.find(p => p.type === t).value);
  return { year: get('year'), month: get('month'), day: get('day') };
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

let running = false;

async function checkBirthdays(client, now = new Date()) {
  if (running) return;
  running = true;
  try {
    const today = spDateParts(now);
    for (const guild of client.guilds.cache.values()) {
      try {
        const channelId = config.get(`birthdayChannel_${guild.id}`);
        if (!channelId) continue;
        const channel = guild.channels.cache.get(channelId)
          || await guild.channels.fetch(channelId).catch(() => null);
        if (!channel) continue;

        for (const entry of getEntriesByKey('birthday', guild.id)) {
          const parts = String(entry.value).split('/');
          const day = parseInt(parts[0], 10);
          const month = parseInt(parts[1], 10);
          const birthYear = parts.length === 3 ? parseInt(parts[2], 10) : null;
          if (!day || !month) continue;

          const occ = latestOccurrence(day, month, today);
          if (!occ) continue;
          // Birthday day start in SP = 03:00 UTC (UTC-3, no DST since 2019).
          const startMs = Date.UTC(occ.year, occ.month - 1, occ.day, 3, 0, 0);
          const ageMs = now.getTime() - startMs;
          if (ageMs < 0) continue;

          if (ageMs > BELATED_WINDOW_MS) {
            claimStmt.run(guild.id, entry.userid, occ.year, null, 'skipped');
            continue;
          }

          const belated = !(occ.year === today.year && occ.month === today.month && occ.day === today.day);
          // Claim before sending; release the claim if sending fails so the
          // next hourly check retries.
          const claim = claimStmt.run(guild.id, entry.userid, occ.year,
            now.toISOString(), belated ? 'belated' : 'announced');
          if (claim.changes === 0) continue; // already announced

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
            logger.info(`[${guild.name}] Birthday ${belated ? 'belated ' : ''}announced for ${entry.userid} (${occ.year})`);
          } catch (err) {
            unclaimStmt.run(guild.id, entry.userid, occ.year);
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
}

module.exports = { checkBirthdays };
