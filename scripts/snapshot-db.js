// Weekly snapshot of src/meteion.db into ../snapshots/, keeping the newest 8.
// Uses VACUUM INTO: consistent copy, safe while the bot is running.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const srcDir = path.join(__dirname, '..', 'src');
const snapDir = path.join(__dirname, '..', '..', 'snapshots');
fs.mkdirSync(snapDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = path.join(snapDir, `meteion-${stamp}.db`);
const db = new DatabaseSync(path.join(srcDir, 'meteion.db'), { readOnly: true });
db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
db.close();

// Verify the snapshot opens and passes integrity check.
const check = new DatabaseSync(dest, { readOnly: true });
const integrity = check.prepare('PRAGMA integrity_check').get();
const entries = check.prepare('SELECT COUNT(*) AS n FROM entries').get().n;
check.close();
if (Object.values(integrity)[0] !== 'ok') {
  console.error(`Snapshot FAILED integrity check: ${dest}`);
  process.exit(1);
}

// Prune to newest 8.
const snaps = fs.readdirSync(snapDir).filter(f => /^meteion-.*\.db$/.test(f)).sort();
for (const old of snaps.slice(0, Math.max(0, snaps.length - 8))) {
  fs.unlinkSync(path.join(snapDir, old));
}
console.log(`Snapshot OK: ${dest} (${fs.statSync(dest).size} bytes, ${entries} entries, ${Math.min(snaps.length, 8)} retained)`);
