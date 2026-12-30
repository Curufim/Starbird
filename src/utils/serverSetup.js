// Server setup engine: idempotent named steps with reports.
// Design: docs/setup-design.md. Tier 1 additive; lockdown is Tier 2,
// explicit, snapshotted, reversible via unlockChannels.
const { PermissionsBitField, ChannelType } = require('discord.js');
const config = require('./config');
const { createLogger } = require('./logger');
const logger = createLogger('SERVER_SETUP');

const STATS_NAME = '📊-statistics';
const STATS_TOPIC = 'Meteion server statistics (managed by /setupstats)';

async function clearChannel(channel) {
  if (!channel.manageable) return 0;
  let deleted = 0;
  for (let round = 0; round < 20; round++) {
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!messages || messages.size === 0) break;
    const result = await channel.bulkDelete(messages, true).catch(() => null);
    if (!result || result.size === 0) break; // no progress (e.g. >14 days): stop
    deleted += result.size;
    if (messages.size < 100) break;
  }
  return deleted;
}

function statsEmbed() {
  return {
    color: 0x27cbfe,
    title: '📊 Server Statistics',
    description: 'No data yet.',
    footer: { text: `Last updated: ${new Date().toLocaleString()}` },
  };
}

async function ensureMeteionRole(guild) {
  const botMember = guild.members.me;
  let role = guild.roles.cache.find(r => r.name === 'Meteion');
  let status = 'exists';
  if (!role) {
    role = await guild.roles.create({
      name: 'Meteion', color: '27cbfe', hoist: false, permissions: [],
      reason: 'Bot admin role (setup)',
    });
    status = 'created';
  }
  try {
    const top = guild.roles.highest;
    if (top.id !== role.id) await role.setPosition(Math.max(1, top.position - 1));
  } catch (err) {
    logger.warn(`[${guild.name}] Meteion role position: ${err.message}`);
  }
  if (!botMember.roles.cache.has(role.id)) await botMember.roles.add(role);
  return { step: 'Meteion role', status, detail: role.name };
}

async function ensureStatsChannel(guild, { reset = false } = {}) {
  const configuredId = config.get(`statsChannel_${guild.id}`);
  let channel = configuredId ? guild.channels.cache.get(configuredId) : null;
  let status = 'exists';
  if (!channel) {
    // Adopt by name only when the topic marker proves the bot made it.
    channel = guild.channels.cache.find(c =>
      c.name === STATS_NAME && c.type === ChannelType.GuildText && c.topic === STATS_TOPIC) || null;
    if (channel) status = 'adopted';
  }
  if (!channel) {
    channel = await guild.channels.create({
      name: STATS_NAME, type: ChannelType.GuildText, topic: STATS_TOPIC,
      permissionOverwrites: [{ id: guild.id, deny: [PermissionsBitField.Flags.SendMessages] }],
      reason: 'Server statistics (setup)',
    });
    status = 'created';
  }
  let cleared = 0;
  if (reset) cleared = await clearChannel(channel);
  const existingMsgId = config.get(`statsMessage_${guild.id}`);
  let msg = existingMsgId && !reset
    ? await channel.messages.fetch(existingMsgId).catch(() => null) : null;
  if (!msg) {
    msg = await channel.send({ embeds: [statsEmbed()] });
  }
  config.set(`statsChannel_${guild.id}`, channel.id);
  config.set(`statsMessage_${guild.id}`, msg.id);
  // Populate immediately instead of leaving the placeholder embed until
  // the next threshold/hourly update, and report a failed populate.
  const { updateStatsEmbed } = require('./statsUpdater');
  const populated = await updateStatsEmbed(guild);
  if (!populated.ok) {
    return {
      step: 'Statistics channel', status: 'partial',
      detail: `#${channel.name}${reset ? `, cleared ${cleared}` : ''}, stats update failed: ${populated.reason}`,
    };
  }
  const populatedDetail = populated.noData
    ? `no statistics rows for guild ${guild.id} in ${populated.diagnostics.dbPath} ` +
      `(baseline ${populated.diagnostics.baselineRows}, messages ${populated.diagnostics.messageEvents}, ` +
      `voice ${populated.diagnostics.voiceSessions}, legacy ${populated.diagnostics.legacyCounters}; ` +
      `other guilds baseline ${populated.diagnostics.otherGuildBaselineRows})`
    : `statistics populated (${populated.rows} rows)`;
  return { step: 'Statistics channel', status, detail: `#${channel.name}${reset ? `, cleared ${cleared}` : ''}, ${populatedDetail}` };
}

async function ensureDefaultRole(guild) {
  const roleId = config.get(`defaultRole_${guild.id}`);
  const existing = roleId ? guild.roles.cache.get(roleId) : null;
  if (existing) return { step: 'Default role', status: 'exists', detail: existing.name };
  const role = await guild.roles.create({
    name: 'member', color: '9b59b6', hoist: true, permissions: [],
    reason: 'Default role for new members (setup)',
  });
  try { await role.setPosition(1); } catch { /* position is cosmetic */ }
  config.set(`defaultRole_${guild.id}`, role.id);
  return { step: 'Default role', status: 'created', detail: role.name };
}

async function ensureWelcomeChannel(guild) {
  const existingId = config.get(`welcomeChannel_${guild.id}`);
  const existing = existingId ? guild.channels.cache.get(existingId) : null;
  if (existing && existing.type === ChannelType.GuildText) {
    return { step: 'Welcome channel', status: 'exists', detail: `#${existing.name}` };
  }
  const channel = await guild.channels.create({
    name: '🌱-welcome', type: ChannelType.GuildText, position: 0,
    permissionOverwrites: [{
      id: guild.roles.everyone.id,
      allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages],
    }],
    reason: 'Default welcome channel (setup)',
  });
  config.set(`welcomeChannel_${guild.id}`, channel.id);
  return { step: 'Welcome channel', status: 'created', detail: `#${channel.name}` };
}

function lockTargets(guild, welcomeChannelId) {
  return guild.channels.cache.filter(c =>
    (c.type === ChannelType.GuildText || c.type === ChannelType.GuildVoice)
    && c.id !== welcomeChannelId);
}

async function lockChannels(guild) {
  const defaultRoleId = config.get(`defaultRole_${guild.id}`);
  const welcomeId = config.get(`welcomeChannel_${guild.id}`);
  if (!defaultRoleId) throw new Error('No default role configured. Run /initialize first.');
  const targets = lockTargets(guild, welcomeId);
  // Snapshot prior overwrites for exact restore.
  const snapshot = {};
  for (const [, channel] of targets) {
    snapshot[channel.id] = channel.permissionOverwrites.cache.map(o => ({
      id: o.id, type: o.type,
      allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString(),
    }));
  }
  config.set(`lockdownSnapshot_${guild.id}`, snapshot);
  const everyoneId = guild.roles.everyone.id;
  let locked = 0, failed = 0;
  for (const [, channel] of targets) {
    try {
      const filtered = channel.permissionOverwrites.cache
        .map(o => o.toJSON())
        .filter(o => o.id !== everyoneId && o.id !== defaultRoleId);
      filtered.push({ id: everyoneId, deny: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak], allow: [] });
      filtered.push({ id: defaultRoleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak], deny: [] });
      await channel.edit({ permissionOverwrites: filtered, reason: 'Meteion lockdown' });
      locked++;
    } catch (err) {
      failed++;
      logger.error(`[${guild.name}] Lock ${channel.name}: ${err.message}`);
    }
  }
  config.set(`lockdownActive_${guild.id}`, true);
  return { step: 'Lockdown', status: failed ? 'partial' : 'applied', detail: `${locked} channels locked${failed ? `, ${failed} failed` : ''}` };
}

async function unlockChannels(guild) {
  const snapshot = config.get(`lockdownSnapshot_${guild.id}`);
  if (!snapshot) throw new Error('No lockdown snapshot stored; nothing to restore.');
  let restored = 0, failed = 0;
  for (const [channelId, overwrites] of Object.entries(snapshot)) {
    const channel = guild.channels.cache.get(channelId);
    if (!channel) continue;
    try {
      await channel.edit({
        permissionOverwrites: overwrites.map(o => ({
          id: o.id, type: o.type,
          allow: BigInt(o.allow), deny: BigInt(o.deny),
        })),
        reason: 'Meteion unlock (restore snapshot)',
      });
      restored++;
    } catch (err) {
      failed++;
      logger.error(`[${guild.name}] Unlock ${channel.name}: ${err.message}`);
    }
  }
  config.set(`lockdownActive_${guild.id}`, false);
  return { step: 'Unlock', status: failed ? 'partial' : 'applied', detail: `${restored} channels restored${failed ? `, ${failed} failed` : ''}` };
}

async function performServerSetup(guild, { lockdown = false, resetStats = false } = {}) {
  const botMember = guild.members.me;
  const missing = ['ManageRoles', 'ManageChannels'].filter(p => !botMember.permissions.has(p));
  if (missing.length) {
    return [{ step: 'Preflight', status: 'failed', detail: `missing ${missing.join(', ')}` }];
  }
  const steps = [
    () => ensureMeteionRole(guild),
    () => ensureStatsChannel(guild, { reset: resetStats }),
    () => ensureDefaultRole(guild),
    () => ensureWelcomeChannel(guild),
  ];
  if (lockdown) steps.push(() => lockChannels(guild));
  const report = [];
  for (const step of steps) {
    try {
      report.push(await step());
    } catch (err) {
      logger.error(`[${guild.name}] Setup step failed: ${err.message}`);
      report.push({ step: step.name || 'step', status: 'failed', detail: err.message });
    }
  }
  config.set(`setupDone_${guild.id}`, true);
  config.set(`setupLastRun_${guild.id}`, new Date().toISOString());
  logger.info(`[${guild.name}] Setup: ${report.map(r => `${r.step}=${r.status}`).join(', ')}`);
  return report;
}

function formatReport(report) {
  const icon = { created: '✅', exists: 'ℹ️', adopted: 'ℹ️', applied: '✅', partial: '⚠️', failed: '❌', skipped: '⏭️' };
  return report.map(r => `${icon[r.status] || '•'} **${r.step}**: ${r.status}${r.detail ? ` (${r.detail})` : ''}`).join('\n');
}

module.exports = {
  performServerSetup, lockChannels, unlockChannels, lockTargets,
  ensureStatsChannel, clearChannel, formatReport,
};
