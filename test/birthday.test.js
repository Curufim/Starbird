const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meteion-birthday-'));
process.env.METEION_DB_PATH = path.join(tmp, 'meteion.db');

const { db } = require('../src/utils/db');
const config = require('../src/utils/config');
const { upsertEntry } = require('../src/utils/database');
const {
  checkBirthdays, nextDailyRunMs, spDayStartMs, retryDelayMs,
} = require('../src/utils/birthdayChecker');

const G = n => String(100000000000000000n + BigInt(n));
const U = n => String(200000000000000000n + BigInt(n));
// 2026-12-31 00:05 America/Sao_Paulo (UTC-3) = 03:05 UTC.
const NOW = new Date('2026-12-31T03:05:00.000Z');
const NO_RETRY = { scheduleRetry: false };

function fakeClient(guildId, { sendImpl } = {}) {
  const sent = [];
  const channel = {
    id: 'chan1',
    send: async text => { if (sendImpl) await sendImpl(text); sent.push(text); },
  };
  let fetches = 0;
  const guild = {
    id: guildId,
    name: 'TestGuild',
    channels: {
      cache: new Map(),
      fetch: async () => { fetches++; return channel; },
    },
  };
  const client = {
    guilds: { cache: new Map([[guildId, guild]]) },
    users: { fetch: async id => ({ id, toString: () => `<@${id}>` }) },
  };
  return { client, sent, fetches: () => fetches };
}

function ledgerRows(guildId, userId) {
  return db.prepare(
    'SELECT year, status FROM birthday_announcements WHERE guild_id = ? AND user_id = ?')
    .all(guildId, userId).map(r => ({ year: r.year, status: r.status }));
}

test('due birthday announced once; ledger claim blocks duplicates', async () => {
  const guildId = G(1), userId = U(1);
  config.set(`birthdayChannel_${guildId}`, 'chan1');
  upsertEntry('birthday', guildId, userId, '31/12/2000');
  const { client, sent } = fakeClient(guildId);

  const first = await checkBirthdays(client, NOW, NO_RETRY);
  const second = await checkBirthdays(client, NOW, NO_RETRY);
  assert.equal(first.announced, 1);
  assert.equal(second.announced, 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /26 years old/);
  assert.deepEqual(ledgerRows(guildId, userId), [{ year: 2026, status: 'announced' }]);
});

test('not due: no channel fetch, no skipped ledger write', async () => {
  const guildId = G(2), userId = U(2);
  config.set(`birthdayChannel_${guildId}`, 'chan1');
  upsertEntry('birthday', guildId, userId, '15/06/2000'); // >36h ago
  const { client, sent, fetches } = fakeClient(guildId);

  const result = await checkBirthdays(client, NOW, NO_RETRY);
  assert.equal(result.announced, 0);
  assert.equal(result.failed, 0);
  assert.equal(sent.length, 0);
  assert.equal(fetches(), 0);
  assert.deepEqual(ledgerRows(guildId, userId), []);
});

test('legacy skipped row does not block a birthday edited into this year', async () => {
  const guildId = G(3), userId = U(3);
  config.set(`birthdayChannel_${guildId}`, 'chan1');
  upsertEntry('birthday', guildId, userId, '31/12');
  db.prepare(
    `INSERT INTO birthday_announcements (guild_id, user_id, year, announced_at, status)
     VALUES (?, ?, 2026, NULL, 'skipped')`).run(guildId, userId);
  const { client, sent } = fakeClient(guildId);

  const result = await checkBirthdays(client, NOW, NO_RETRY);
  assert.equal(result.announced, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(ledgerRows(guildId, userId), [{ year: 2026, status: 'announced' }]);
});

test('send failure releases claim and reports retry; retry announces once', async () => {
  const guildId = G(4), userId = U(4);
  config.set(`birthdayChannel_${guildId}`, 'chan1');
  upsertEntry('birthday', guildId, userId, '31/12');
  let fail = true;
  const { client, sent } = fakeClient(guildId, {
    sendImpl: async () => { if (fail) throw new Error('Missing Access'); },
  });

  const first = await checkBirthdays(client, NOW, NO_RETRY);
  assert.equal(first.announced, 0);
  assert.equal(first.failed, 1);
  assert.deepEqual(ledgerRows(guildId, userId), []);

  fail = false;
  const second = await checkBirthdays(client, NOW, NO_RETRY);
  const third = await checkBirthdays(client, NOW, NO_RETRY);
  assert.equal(second.announced, 1);
  assert.equal(third.announced, 0);
  assert.equal(sent.length, 1);
});

test('belated within 36h announced as belated, once', async () => {
  const guildId = G(5), userId = U(5);
  config.set(`birthdayChannel_${guildId}`, 'chan1');
  upsertEntry('birthday', guildId, userId, '30/12');
  const { client, sent } = fakeClient(guildId);

  const result = await checkBirthdays(client, NOW, NO_RETRY);
  assert.equal(result.announced, 1);
  assert.match(sent[0], /Belated/);
  assert.deepEqual(ledgerRows(guildId, userId), [{ year: 2026, status: 'belated' }]);
});

test('daily run is 00:05 America/Sao_Paulo; day start is timezone-derived', () => {
  // Dec 30 23:00 SP -> next run Dec 31 00:05 SP = 03:05 UTC.
  assert.equal(
    nextDailyRunMs(new Date('2026-12-31T02:00:00.000Z')),
    Date.parse('2026-12-31T03:05:00.000Z'));
  // Just after the run -> next day.
  assert.equal(
    nextDailyRunMs(new Date('2026-12-31T03:06:00.000Z')),
    Date.parse('2027-01-01T03:05:00.000Z'));
  assert.equal(
    spDayStartMs({ year: 2026, month: 12, day: 31 }),
    Date.parse('2026-12-31T03:00:00.000Z'));
});

test('retry backoff: 15m doubling, capped at 1h', () => {
  assert.equal(retryDelayMs(0), 15 * 60 * 1000);
  assert.equal(retryDelayMs(1), 30 * 60 * 1000);
  assert.equal(retryDelayMs(2), 3600 * 1000);
  assert.equal(retryDelayMs(5), 3600 * 1000);
});
