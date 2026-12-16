// Usage: node scripts/export-analytics.js <guildId> [from YYYY-MM-DD] [to YYYY-MM-DD]
// Writes events CSV to stdout.
const { db } = require('../src/utils/db');
const [guildId, from = '2000-01-01', to = '2999-12-31'] = process.argv.slice(2);
if (!guildId) { console.error('guildId required'); process.exit(1); }
const rows = db.prepare(
  'SELECT id, ts, guild_id, user_id, channel_id, type, value, target_id, meta FROM events WHERE guild_id = ? AND ts >= ? AND ts < ? ORDER BY id')
  .all(guildId, `${from}T00:00:00.000Z`, `${to}T23:59:59.999Z`);
const esc = v => v === null || v === undefined ? '' : `"${String(v).replace(/"/g, '""')}"`;
console.log('id,ts,guild_id,user_id,channel_id,type,value,target_id,meta');
for (const r of rows) console.log([r.id, r.ts, r.guild_id, r.user_id, r.channel_id, r.type, r.value, r.target_id, r.meta].map(esc).join(','));
