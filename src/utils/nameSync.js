// Sync guild and member display names into meta table for dashboard exporter.
const { db } = require('./db');
async function syncNames(client) {
  const guilds = {}; const users = {};
  for (const guild of client.guilds.cache.values()) {
    guilds[guild.id] = guild.name;
    try {
      const members = await guild.members.fetch();
      for (const m of members.values()) users[m.id] = m.displayName;
    } catch {}
  }
  const stmt = db.prepare("INSERT INTO meta(key,value) VALUES('names',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  stmt.run(JSON.stringify({ guilds, users, synced_at: new Date().toISOString() }));
}
module.exports = { syncNames };
