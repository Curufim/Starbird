const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meteion-analytics-'));
process.env.METEION_DB_PATH = path.join(tmp, 'meteion.db');

const { db } = require('../src/utils/db');
const analytics = require('../src/utils/analytics');
const { reconcileVoice } = require('../src/utils/voiceReconcile');
const config = require('../src/utils/config');
const {
  updateStatsEmbed, scheduleStatsUpdate, retryDelay,
  COALESCE_INTERVAL, OPEN_VOICE_REFRESH_INTERVAL,
} = require('../src/utils/statsUpdater');

const G = n => String(100000000000000000n + BigInt(n));
const U = n => String(200000000000000000n + BigInt(n));
const iso = ms => new Date(ms).toISOString();

async function captureConsoleLog(fn) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    await fn();
  } finally {
    console.log = original;
  }
  return lines;
}

function baseline(guildId, userId, metric, value, asOfMs) {
  db.prepare(
    `INSERT INTO baseline_counters (guild_id, user_id, metric, value, as_of)
     VALUES (?, ?, ?, ?, ?)`).run(guildId, userId, metric, value, iso(asOfMs));
}

test('message events deduplicate by Discord message key', () => {
  const guildId = G(1), userId = U(1);
  const event = {
    guildId, userId, channelId: 'c1', eventKey: `message:${guildId}:m1`,
  };
  assert.equal(analytics.logEvent('message', event), true);
  assert.equal(analytics.logEvent('message', event), false);
  assert.equal(analytics.getLifetimeStats(guildId).users.get(userId).messages, 1);
});

test('lifetime totals respect baseline as_of and include open voice', () => {
  const guildId = G(2), userId = U(2);
  const asOf = Date.parse('2026-01-01T00:00:00.000Z');
  baseline(guildId, userId, 'messages', 10, asOf);
  baseline(guildId, userId, 'voice_ms', 60000, asOf);
  baseline(guildId, 'server', 'music_ms', 120000, asOf);
  analytics.logEvent('message', { guildId, userId, ts: asOf - 1000 });
  analytics.logEvent('message', { guildId, userId, ts: asOf });
  analytics.logEvent('message', { guildId, userId, ts: asOf + 1000 });
  analytics.logEvent('music_played', { guildId, userId, value: 30000, ts: asOf - 1000 });
  analytics.logEvent('music_played', { guildId, userId, value: 45000, ts: asOf + 1000 });

  // Session began before baseline and is still open at query time:
  // only the post-baseline overlap (30 minutes) is added.
  analytics.voiceJoin(guildId, userId, 'vc1', { startedAt: asOf - 600000 });
  const stats = analytics.getLifetimeStats(guildId, asOf + 1800000);
  assert.equal(stats.users.get(userId).messages, 11);
  assert.equal(stats.users.get(userId).voiceMs, 60000 + 1800000);
  assert.equal(stats.totalMusicMs, 165000);
});

test('legacy counters populate lifetime stats without baseline migration', () => {
  const guildId = G(9), userId = U(9);
  const insert = db.prepare(
    `INSERT INTO entries (key, guild_id, user_id, value, updated_at)
     VALUES (?, ?, ?, ?, ?)`);
  insert.run('msg', guildId, userId, '42', iso(Date.now()));
  insert.run('voice', guildId, userId, '3600000', iso(Date.now()));
  insert.run('music', guildId, 'server', '120000', iso(Date.now()));

  const stats = analytics.getLifetimeStats(guildId);
  assert.equal(stats.users.get(userId).messages, 42);
  assert.equal(stats.users.get(userId).voiceMs, 3600000);
  assert.equal(stats.totalMusicMs, 120000);
  const diagnostics = analytics.getStatsDiagnostics(guildId);
  assert.equal(diagnostics.baselineRows, 0);
  assert.equal(diagnostics.legacyCounters, 3);
  assert.ok(diagnostics.otherGuildBaselineRows > 0);
});

test('voice join/move/leave is one continuous credited session', () => {
  const guildId = G(3), userId = U(3);
  const start = Date.parse('2026-02-01T00:00:00.000Z');
  const joined = analytics.voiceJoin(guildId, userId, 'vc1', { startedAt: start });
  const duplicate = analytics.voiceJoin(guildId, userId, 'vc1', { startedAt: start + 60000 });
  assert.equal(duplicate.id, joined.id);
  assert.equal(duplicate.created, false);
  assert.equal(Date.parse(duplicate.startedAt), start);

  analytics.voiceStreamStart(guildId, userId, { startedAt: start + 60000 });
  const moved = analytics.voiceMove(guildId, userId, 'vc2');
  assert.equal(moved.id, joined.id);
  assert.equal(moved.channelId, 'vc2');

  const closed = analytics.voiceLeave(guildId, userId, { endedAt: start + 3600000 });
  assert.equal(closed.durationMs, 3600000);
  assert.equal(closed.streamedMs, 3540000);
  assert.equal(analytics.voiceLeave(guildId, userId, { endedAt: start + 3700000 }), null);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM voice_sessions WHERE guild_id = ?')
      .get(guildId).n, 1);
});

test('reconcile credits absent sessions and purges stale legacy starts', () => {
  const guildId = G(4), absentId = U(4), presentId = U(5), staleId = U(6);
  const now = Date.parse('2026-03-01T12:00:00.000Z');
  analytics.voiceJoin(guildId, absentId, 'vc1', { startedAt: now - 3600000 });
  const legacy = db.prepare(
    `INSERT INTO entries (key, guild_id, user_id, value, updated_at)
     VALUES ('voice_session', ?, ?, ?, ?)`);
  legacy.run(guildId, staleId, JSON.stringify(String(now - 30 * 86400000)), iso(now));

  const guild = {
    id: guildId,
    voiceStates: {
      cache: new Map([[presentId, {
        id: presentId, channelId: 'vc2', streaming: false,
        member: { user: { bot: false } },
      }]]),
    },
  };
  const client = { guilds: { cache: new Map([[guildId, guild]]) } };
  const result = reconcileVoice(client, now);
  assert.equal(result.closed, 1);
  assert.equal(result.recovered, 1);
  assert.equal(result.legacyPurged, 1);

  const stats = analytics.getLifetimeStats(guildId, now);
  assert.equal(stats.users.get(absentId).voiceMs, 3600000);
  assert.equal(stats.users.has(staleId), false);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM entries WHERE key = 'voice_session' AND guild_id = ?")
      .get(guildId).n, 0);
  assert.ok(analytics.getOpenVoiceSession(guildId, presentId));
});

test('rollup backfills missed days and splits voice at Sao Paulo midnight', () => {
  const guildId = G(5), userId = U(7);
  // 2026-04-10 23:30 SP -> 2026-04-11 00:30 SP.
  const start = Date.parse('2026-04-11T02:30:00.000Z');
  const session = analytics.voiceJoin(guildId, userId, 'vc1', { startedAt: start });
  analytics.voiceLeave(guildId, userId, { endedAt: start + 3600000 });
  assert.ok(session.id);
  analytics.logEvent('message', { guildId, userId, ts: start });
  analytics.logEvent('message', {
    guildId, userId, ts: Date.parse('2026-04-08T15:00:00.000Z'),
  });

  const now = Date.parse('2026-04-13T15:00:00.000Z'); // Apr 13 SP
  assert.equal(analytics.rollupThroughYesterday(now), true);
  const rows = db.prepare(
    `SELECT day, messages, voice_ms, voice_sessions FROM daily_stats
      WHERE guild_id = ? AND user_id = ? ORDER BY day`).all(guildId, userId);
  assert.deepEqual(rows.map(r => [r.day, r.messages, r.voice_ms, r.voice_sessions]), [
    ['2026-04-08', 1, 0, 0],
    ['2026-04-10', 1, 1800000, 1],
    ['2026-04-11', 0, 1800000, 0],
  ]);
});

test('prune folds lifetime totals into baseline before deleting events', () => {
  const guildId = G(6), userId = U(8);
  const asOf = Date.parse('2024-01-01T00:00:00.000Z');
  baseline(guildId, userId, 'messages', 5, asOf);
  baseline(guildId, 'server', 'music_ms', 60000, asOf);
  const old = Date.parse('2024-06-01T15:00:00.000Z');
  analytics.logEvent('message', { guildId, userId, ts: old });
  analytics.logEvent('message', { guildId, userId, ts: old + 1000 });
  analytics.logEvent('music_played', { guildId, userId, value: 30000, ts: old });

  const now = Date.parse('2026-12-29T15:00:00.000Z');
  const before = analytics.getLifetimeStats(guildId, now);
  assert.equal(before.users.get(userId).messages, 7);
  assert.equal(before.totalMusicMs, 90000);

  analytics.pruneOldEvents(new Date(now));
  const after = analytics.getLifetimeStats(guildId, now);
  assert.equal(after.users.get(userId).messages, 7);
  assert.equal(after.totalMusicMs, 90000);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM events WHERE guild_id = ?').get(guildId).n, 0);
  assert.ok(db.prepare(
    'SELECT COUNT(*) AS n FROM daily_stats WHERE guild_id = ?').get(guildId).n > 0);
});

test('moderation-deleted messages are not counted', async () => {
  const guildId = G(7), userId = U(9);
  const { upsertEntry } = require('../src/utils/database');
  upsertEntry('badwords', guildId, 'system', JSON.stringify(['blockedword']));
  const messageCreate = require('../src/events/messageCreate');
  let deleted = false;
  const guild = {
    id: guildId, name: 'Test',
    members: { cache: { filter: () => new Map(), get: () => null } },
  };
  const message = {
    id: 'm-blocked', guild, webhookId: null, content: 'blockedword',
    author: { id: userId, bot: false, tag: 'user#1', toString: () => '<@user>' },
    member: { permissions: { has: () => false } },
    channel: { id: 'c1', send: async () => ({}) },
    mentions: { users: new Map() },
    reference: null,
    delete: async () => { deleted = true; },
  };
  await messageCreate.execute(message);
  assert.equal(deleted, true);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM events WHERE guild_id = ? AND type = 'message'")
      .get(guildId).n, 0);
});

test('statistics embed caps rows, aggregates others, and reports failure', async () => {
  const guildId = G(8);
  const asOf = Date.parse('2026-01-01T00:00:00.000Z');
  for (let i = 0; i < 100; i++) {
    baseline(guildId, U(100 + i), 'messages', i + 1, asOf);
    baseline(guildId, U(100 + i), 'voice_ms', (i + 1) * 60000, asOf);
  }
  const guild = {
    id: guildId, name: 'Test',
    members: { cache: new Map(), fetch: async () => null },
    channels: { cache: new Map(), fetch: async () => null },
  };
  assert.equal((await updateStatsEmbed(guild)).ok, false);

  let edited = null;
  const channel = {
    id: 'stats-channel',
    messages: {
      fetch: async () => ({ id: 'stats-message', edit: async payload => { edited = payload; } }),
    },
    send: async () => ({ id: 'new-message' }),
  };
  guild.channels.cache.set(channel.id, channel);
  config.set(`statsChannel_${guildId}`, channel.id);
  config.set(`statsMessage_${guildId}`, 'stats-message');
  const result = await updateStatsEmbed(guild);
  assert.equal(result.ok, true);
  const description = edited.embeds[0].description;
  assert.ok(description.length <= 4096, `description was ${description.length}`);
  assert.match(description, /Others \(41\)/);
  assert.match(description, /Total\s+5050/);
});

test('voice handler records before role API; quick join/leave cannot invert', async () => {
  const guildId = G(20), userId = U(20);
  const role = { id: 'role-falante', name: 'Falante' };
  const member = {
    id: userId, user: { bot: false }, displayName: 'Tester',
    roles: {
      cache: new Map(),
      // Slow join-side role request: previously the leave handler ran
      // analytics first, found no session, and the join then created a
      // stuck-open session after the user had already left.
      add: () => new Promise(resolve => setTimeout(resolve, 50)),
      remove: async () => {},
    },
  };
  const guild = {
    id: guildId, name: 'Test', available: true,
    members: { me: { id: U(999), permissions: { has: () => true } } },
    roles: { cache: { find: () => role } },
    channels: { cache: new Map() },
  };
  member.guild = guild;
  const voiceStateUpdate = require('../src/events/voiceStateUpdate');
  const state = channelId => ({
    id: userId, guild, member, channelId, streaming: false,
  });
  const joining = voiceStateUpdate.execute(state(null), state('vc1'));
  const leaving = voiceStateUpdate.execute(state('vc1'), state(null));
  await Promise.all([joining, leaving]);
  const rows = db.prepare(
    'SELECT started_at, ended_at FROM voice_sessions WHERE guild_id = ? AND user_id = ?')
    .all(guildId, userId);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].ended_at, 'session must be closed, not stuck open');
  assert.equal(analytics.getOpenVoiceSession(guildId, userId), null);
});

test('voice handler logs uncached members from the voice state id', async () => {
  const guildId = G(21), userId = U(21);
  const guild = {
    id: guildId, name: 'Test', available: true,
    members: { me: { id: U(999), permissions: { has: () => false } } },
    roles: { cache: { find: () => null } },
    channels: { cache: new Map() },
  };
  const voiceStateUpdate = require('../src/events/voiceStateUpdate');
  const state = channelId => ({
    id: userId, guild, member: null, channelId, streaming: false,
  });
  await voiceStateUpdate.execute(state(null), state('vc1'));
  assert.ok(analytics.getOpenVoiceSession(guildId, userId));
  await voiceStateUpdate.execute(state('vc1'), state(null));
  assert.equal(analytics.getOpenVoiceSession(guildId, userId), null);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM voice_sessions WHERE guild_id = ? AND ended_at IS NOT NULL')
      .get(guildId).n, 1);
});

test('reconcile does not close sessions for an unavailable guild', () => {
  const guildId = G(22), userId = U(22);
  const now = Date.parse('2026-03-02T12:00:00.000Z');
  analytics.voiceJoin(guildId, userId, 'vc1', { startedAt: now - 3600000 });
  const guild = {
    id: guildId, available: false,
    voiceStates: { cache: new Map() },
  };
  const client = {
    user: { id: U(999) },
    guilds: { cache: new Map([[guildId, guild]]) },
  };
  const result = reconcileVoice(client, now);
  assert.equal(result.closed, 0);
  assert.ok(analytics.getOpenVoiceSession(guildId, userId));
});

test('voice handler logs a newly started session once to console', async () => {
  const guildId = G(23), userId = U(23);
  const member = {
    id: userId, user: { bot: false, tag: 'Tester#0001' }, displayName: 'Tester',
    roles: { cache: new Map(), add: async () => {}, remove: async () => {} },
  };
  const guild = {
    id: guildId, name: 'Frozi', available: true,
    members: { me: { id: U(999), permissions: { has: () => false } } },
    roles: { cache: { find: () => null } },
    channels: { cache: new Map([['vc1', { id: 'vc1', name: 'General VC' }]]) },
  };
  member.guild = guild;
  const voiceStateUpdate = require('../src/events/voiceStateUpdate');
  const state = channelId => ({
    id: userId, guild, member, channelId, streaming: false,
    channel: channelId ? guild.channels.cache.get(channelId) : null,
  });

  const lines = await captureConsoleLog(async () => {
    await voiceStateUpdate.execute(state(null), state('vc1'));
    // Duplicate join delivery must not create or announce a second session.
    await voiceStateUpdate.execute(state(null), state('vc1'));
  });
  const starts = lines.filter(line => line.includes('Voice session started'));
  assert.equal(starts.length, 1);
  assert.match(starts[0], /\(join\)/);
  assert.match(starts[0], /user="Tester"/);
  assert.match(starts[0], /guild="Frozi"/);
  assert.match(starts[0], /channel="General VC"/);
});

test('startup reconcile logs ongoing sessions; periodic reconcile does not repeat them', async () => {
  const guildId = G(24);
  const existingId = U(24), recoveredId = U(25), legacyId = U(26);
  const now = Date.parse('2026-03-03T12:00:00.000Z');
  analytics.voiceJoin(guildId, existingId, 'vc1', { startedAt: now - 3600000 });
  db.prepare(
    `INSERT INTO entries (key, guild_id, user_id, value, updated_at)
     VALUES ('voice_session', ?, ?, ?, ?)`)
    .run(guildId, legacyId, JSON.stringify(String(now - 1800000)), iso(now));

  const channels = new Map([
    ['vc1', { id: 'vc1', name: 'One' }],
    ['vc2', { id: 'vc2', name: 'Two' }],
    ['vc3', { id: 'vc3', name: 'Three' }],
  ]);
  const state = (id, channelId, displayName) => ({
    id, channelId, streaming: false,
    channel: channels.get(channelId),
    member: { user: { bot: false }, displayName },
  });
  const guild = {
    id: guildId, name: 'Frozi', available: true,
    channels: { cache: channels },
    voiceStates: {
      cache: new Map([
        [existingId, state(existingId, 'vc1', 'Existing')],
        [recoveredId, state(recoveredId, 'vc2', 'Recovered')],
        [legacyId, state(legacyId, 'vc3', 'Legacy')],
      ]),
    },
  };
  const client = {
    user: { id: U(999) },
    guilds: { cache: new Map([[guildId, guild]]) },
  };

  const startupLines = await captureConsoleLog(() => {
    reconcileVoice(client, now, { startup: true });
  });
  const startupStarts = startupLines.filter(line => line.includes('Voice session started'));
  assert.equal(startupStarts.length, 3);
  assert.ok(startupStarts.every(line => line.includes('(startup-ongoing)')));
  assert.ok(startupStarts.some(line => line.includes('user="Existing"')));
  assert.ok(startupStarts.some(line => line.includes('user="Recovered"')));
  assert.ok(startupStarts.some(line => line.includes('user="Legacy"')));

  const periodicLines = await captureConsoleLog(() => {
    reconcileVoice(client, now + 5 * 60000);
  });
  assert.equal(
    periodicLines.filter(line => line.includes('Voice session started')).length, 0);
  // Continued-only reconciliation is steady state: no console line at all.
  assert.equal(
    periodicLines.filter(line => line.includes('[VOICE_RECONCILE]')).length, 0);
});

test('statistics updates coalesce, publish immediately on demand, skip unchanged, back off', async () => {
  assert.equal(COALESCE_INTERVAL, 60000);
  assert.equal(OPEN_VOICE_REFRESH_INTERVAL, 5 * 60000);
  assert.equal(retryDelay(0), 60000);
  assert.equal(retryDelay(1), 120000);
  assert.equal(retryDelay(2), 240000);
  assert.equal(retryDelay(20), 30 * 60000);

  const guildId = G(30), userId = U(30);
  baseline(guildId, userId, 'messages', 7, Date.parse('2026-01-01T00:00:00.000Z'));
  baseline(guildId, userId, 'voice_ms', 3600000, Date.parse('2026-01-01T00:00:00.000Z'));
  let edits = 0;
  const channel = {
    id: 'stats-channel-30',
    messages: {
      fetch: async () => ({
        id: 'stats-message-30',
        embeds: [],
        edit: async () => { edits++; },
      }),
    },
    send: async () => ({ id: 'new-message-30' }),
  };
  const guild = {
    id: guildId, name: 'Test',
    members: { cache: new Map(), fetch: async () => null },
    channels: { cache: new Map([[channel.id, channel]]), fetch: async () => null },
  };
  config.set(`statsChannel_${guildId}`, channel.id);
  config.set(`statsMessage_${guildId}`, 'stats-message-30');

  assert.equal(await scheduleStatsUpdate(guild, { immediate: true }), true);
  assert.equal(edits, 1);
  const unchanged = await updateStatsEmbed(guild);
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.unchanged, true);
  assert.equal(edits, 1, 'unchanged embed must not be edited again');
});
