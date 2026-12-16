// One-time migration: src/database.json + src/config.json -> src/meteion.db
// Run with the bot stopped:  node scripts/migrate-json-to-sqlite.js
// Refuses to run if the database already holds entries (use --force to redo).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const srcDir = path.join(__dirname, '..', 'src');
process.chdir(srcDir);
const { db, encode, splitConfigKey, exportDatabaseJson, exportConfigJson } = require('../src/utils/db');

const force = process.argv.includes('--force');
const existing = db.prepare('SELECT COUNT(*) AS n FROM entries').get().n;
if (existing > 0 && !force) {
  console.error(`meteion.db already holds ${existing} entries. Aborting (pass --force to redo).`);
  process.exit(1);
}

const entries = JSON.parse(fs.readFileSync(path.join(srcDir, 'database.json'), 'utf-8'));
const config = JSON.parse(fs.readFileSync(path.join(srcDir, 'config.json'), 'utf-8'));

db.exec('BEGIN');
try {
  if (force) { db.exec('DELETE FROM entries; DELETE FROM guild_config;'); }
  const insEntry = db.prepare(
    'INSERT INTO entries (key, guild_id, user_id, value, updated_at) VALUES (?, ?, ?, ?, ?)');
  for (const e of entries) {
    insEntry.run(e.key, String(e.guildId), String(e.userid), encode(e.value), e.date);
  }
  const insConfig = db.prepare(
    'INSERT INTO guild_config (guild_id, setting, value) VALUES (?, ?, ?)');
  for (const [key, value] of Object.entries(config)) {
    const { guildId, setting } = splitConfigKey(key);
    insConfig.run(guildId, setting, encode(value));
  }
  const meta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  meta.run('schema_version', '1');
  meta.run('migrated_at', new Date().toISOString());
  meta.run('migrated_from', 'database.json+config.json');
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}

// Verification: counts + checksum of re-exported JSON vs source.
const hash = obj => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const exportedEntries = exportDatabaseJson();
const exportedConfig = exportConfigJson();
const norm = arr => arr.map(({ size, ...rest }) => Object.fromEntries(Object.entries(rest).sort()));
const checks = [
  ['entry count', exportedEntries.length, entries.length],
  ['config count', Object.keys(exportedConfig).length, Object.keys(config).length],
  ['entries checksum', hash(norm(exportedEntries)), hash(norm(entries))],
  ['config checksum', hash(Object.entries(exportedConfig).sort()), hash(Object.entries(config).sort())],
];
let ok = true;
for (const [name, got, want] of checks) {
  const pass = got === want;
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${got}${pass ? '' : ` != ${want}`}`);
}
if (!ok) { console.error('Verification failed.'); process.exit(1); }
console.log(`Migration complete: ${entries.length} entries, ${Object.keys(config).length} config keys.`);
