// Hand-written SVG charts rasterized with @resvg/resvg-js.
// Design: docs/graphs-design.md. Square geometry, single blue scheme.
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { db } = require('./db');

const BG = '#1e1f22', PANEL = '#2b2d31', TEXT = '#f2f3f5', MUTED = '#949ba4';
const ACCENT = '#27cbfe', DEEP = '#2f6fed', MID = '#2696d6', GRID = '#3e4148';
const FONT_FILES = [
  path.join(__dirname, '..', 'assets', 'DejaVuSans.ttf'),
  path.join(__dirname, '..', 'assets', 'DejaVuSans-Bold.ttf'),
];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;

function renderPng(svg) {
  const resvg = new Resvg(svg, {
    font: { loadSystemFonts: false, fontFiles: FONT_FILES, defaultFontFamily: 'DejaVu Sans' },
  });
  return Buffer.from(resvg.render().asPng());
}
function svgOpen(w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="DejaVu Sans">`
    + `<rect width="${w}" height="${h}" fill="${BG}"/>`;
}
function header(title, sub, w) {
  return `<text x="48" y="66" font-size="34" font-weight="bold" fill="${TEXT}">${esc(title)}</text>`
    + `<text x="48" y="100" font-size="19" fill="${MUTED}">${esc(sub)}</text>`
    + `<line x1="48" y1="118" x2="${w - 48}" y2="118" stroke="${GRID}"/>`;
}
const text = (x, y, s, size = 19, fill = TEXT, bold = false) =>
  `<text x="${x}" y="${y}" font-size="${size}" ${bold ? 'font-weight="bold"' : ''} fill="${fill}">${esc(s)}</text>`;
const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${Math.max(w, 0)}" height="${h}" fill="${fill}"/>`;

// ---------- Statistics graph (same data as the embed) ----------
// rows: [{name, messages, voiceMs}] sorted by voice desc; totals computed here.
function statisticsGraph(rows, playbackMs) {
  const MAX_ROWS = 20;
  let display = rows;
  if (rows.length > MAX_ROWS) {
    const head = rows.slice(0, MAX_ROWS - 1);
    const rest = rows.slice(MAX_ROWS - 1);
    display = [...head, {
      name: `Others (${rest.length})`,
      messages: rest.reduce((a, r) => a + r.messages, 0),
      voiceMs: rest.reduce((a, r) => a + r.voiceMs, 0),
    }];
  }
  const W = 1200, rowH = 54, H = 170 + display.length * rowH + 90;
  const maxV = Math.max(...display.map(r => r.voiceMs), 1);
  const maxM = Math.max(...display.map(r => r.messages), 1);
  const x0 = 270, x1 = 1010;
  let s = svgOpen(W, H) + header('Server Statistics', 'Lifetime  ·  sorted by voice time  ·  * not a member anymore', W);
  s += rect(760, 44, 24, 16, DEEP) + text(792, 58, 'Voice hours', 18);
  s += rect(950, 44, 24, 16, ACCENT) + text(982, 58, 'Messages', 18);
  let y = 140;
  for (const r of display) {
    const voiceH = r.voiceMs / 3600000;
    s += text(48, y + 30, trunc(r.name, 18));
    const bw = Math.max(3, (x1 - x0) * r.voiceMs / maxV);
    s += rect(x0, y + 4, bw, 16, DEEP) + text(x0 + bw + 10, y + 18, `${voiceH.toFixed(1)}h`, 16, MUTED);
    const bw2 = Math.max(3, (x1 - x0) * r.messages / maxM);
    s += rect(x0, y + 26, bw2, 16, ACCENT) + text(x0 + bw2 + 10, y + 40, String(r.messages), 16, MUTED);
    y += rowH;
  }
  const totalMsg = rows.reduce((a, r) => a + r.messages, 0);
  const totalVoiceH = rows.reduce((a, r) => a + r.voiceMs, 0) / 3600000;
  s += `<line x1="48" y1="${y + 8}" x2="${W - 48}" y2="${y + 8}" stroke="${GRID}"/>`;
  s += text(48, y + 44, `Total   ${totalMsg.toLocaleString('en-US')} messages   ·   ${totalVoiceH.toFixed(1)} voice hours   ·   Playback ${(playbackMs / 3600000).toFixed(1)}h`, 19, TEXT, true);
  return renderPng(s + '</svg>');
}

async function statisticsData(guild) {
  const map = new Map();
  const add = (userId, field, amount) => {
    const cur = map.get(userId) || { messages: 0, voiceMs: 0 };
    cur[field] += amount;
    map.set(userId, cur);
  };
  let playbackMs = 0;
  for (const r of db.prepare('SELECT user_id, metric, value FROM baseline_counters WHERE guild_id = ?').all(guild.id)) {
    if (r.metric === 'messages') add(r.user_id, 'messages', r.value);
    else if (r.metric === 'voice_ms') add(r.user_id, 'voiceMs', r.value);
    else if (r.metric === 'music_ms') playbackMs += r.value;
  }
  for (const r of db.prepare(
    "SELECT user_id, COUNT(*) AS n FROM events WHERE guild_id = ? AND type = 'message' GROUP BY user_id").all(guild.id)) {
    add(r.user_id, 'messages', r.n);
  }
  for (const r of db.prepare(
    "SELECT user_id, COALESCE(SUM(value),0) AS ms FROM events WHERE guild_id = ? AND type = 'voice_leave' GROUP BY user_id").all(guild.id)) {
    add(r.user_id, 'voiceMs', r.ms);
  }
  playbackMs += db.prepare(
    "SELECT COALESCE(SUM(value),0) AS ms FROM events WHERE guild_id = ? AND type = 'music_played'").get(guild.id).ms;
  const rows = [];
  for (const [userId, stats] of map) {
    if (!stats.messages && !stats.voiceMs) continue;
    const member = await guild.members.fetch(userId).catch(() => null);
    rows.push({ name: member ? member.displayName : 'Departed*', ...stats });
  }
  rows.sort((a, b) => b.voiceMs - a.voiceMs);
  return { rows, playbackMs };
}

// ---------- Monthly activity heatmap ----------
function heatmapGraph(guildId, year, month) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const start = new Date(Date.UTC(year, month - 1, 1, 3)).toISOString(); // SP midnight
  const end = new Date(Date.UTC(year, month, 1, 3)).toISOString();
  const rows = db.prepare(`
    SELECT ts FROM events WHERE guild_id = ? AND type IN ('message','voice_join')
    AND ts >= ? AND ts < ?`).all(guildId, start, end);
  if (rows.length === 0) return null;
  const grid = Array.from({ length: daysInMonth }, () => new Array(24).fill(0));
  let max = 0;
  for (const r of rows) {
    const sp = new Date(Date.parse(r.ts) - 3 * 3600000);
    const d = sp.getUTCDate() - 1, h = sp.getUTCHours();
    if (d >= 0 && d < daysInMonth) { grid[d][h]++; max = Math.max(max, grid[d][h]); }
  }
  const cell = 42, x0 = 110, y0 = 160;
  const W = x0 + 24 * cell + 48, H = y0 + daysInMonth * cell + 70;
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  let s = svgOpen(W, H) + header('Activity Heatmap', `${monthName} ${year}  ·  messages + voice joins by day and hour`, W);
  for (let h = 0; h < 24; h += 3) s += text(x0 + h * cell + 8, y0 - 12, String(h).padStart(2, '0'), 15, MUTED);
  const lerp = v => {
    const p = [43, 45, 49], a = [39, 203, 254];
    return `rgb(${p.map((c, i) => Math.round(c + (a[i] - c) * v)).join(',')})`;
  };
  let peakHour = 0, peakVal = -1;
  const hourTotals = new Array(24).fill(0);
  for (let d = 0; d < daysInMonth; d++) {
    s += text(58, y0 + d * cell + 27, String(d + 1), 15, MUTED);
    for (let h = 0; h < 24; h++) {
      hourTotals[h] += grid[d][h];
      s += rect(x0 + h * cell, y0 + d * cell, cell, cell, lerp(max ? grid[d][h] / max : 0));
    }
  }
  hourTotals.forEach((v, h) => { if (v > peakVal) { peakVal = v; peakHour = h; } });
  const ly = y0 + daysInMonth * cell + 24;
  s += text(110, ly + 16, 'Less', 16, MUTED);
  for (let i = 0; i < 6; i++) s += rect(170 + i * 34, ly + 2, 34, 18, lerp(i / 5));
  s += text(390, ly + 16, 'More', 16, MUTED);
  s += text(760, ly + 16, `Peak hour: ${String(peakHour).padStart(2, '0')}h`, 16);
  return renderPng(s + '</svg>');
}

// ---------- Music profile ----------
function musicProfileGraph(guildId, days) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const requests = db.prepare(
    "SELECT user_id, meta FROM events WHERE guild_id = ? AND type = 'music_request' AND ts >= ?")
    .all(guildId, since);
  if (requests.length < 10) return { count: requests.length, png: null };
  const played = db.prepare(
    "SELECT value, meta FROM events WHERE guild_id = ? AND type = 'music_played' AND ts >= ?")
    .all(guildId, since);
  const artists = new Map();
  for (const r of requests) {
    const artist = JSON.parse(r.meta || '{}').artist || 'Unknown';
    const cur = artists.get(artist) || { requests: 0, played: 0, skipped: 0 };
    cur.requests++;
    artists.set(artist, cur);
  }
  let playedMs = 0, skipped = 0;
  for (const r of played) {
    const meta = JSON.parse(r.meta || '{}');
    const artist = meta.artist || 'Unknown';
    const cur = artists.get(artist) || { requests: 0, played: 0, skipped: 0 };
    cur.played++;
    if (meta.skipped) { cur.skipped++; skipped++; }
    artists.set(artist, cur);
    playedMs += r.value || 0;
  }
  const top = [...artists.entries()].sort((a, b) => b[1].requests - a[1].requests).slice(0, 6);
  const requesters = new Map();
  for (const r of requests) requesters.set(r.user_id, (requesters.get(r.user_id) || 0) + 1);
  const topRequesterId = [...requesters.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { count: requests.length, top, playedMs, skipped, playedCount: played.length, topRequesterId, days };
}

function renderMusicProfile(data, topRequesterName) {
  const { top, playedMs, skipped, playedCount, count, days } = data;
  const W = 1200, H = 640;
  let s = svgOpen(W, H) + header('Music Profile', `Last ${days} days`, W);
  s += text(48, 162, 'Top artists by requests', 22, TEXT, true);
  const max = Math.max(...top.map(([, v]) => v.requests), 1);
  let y = 185;
  for (const [artist, v] of top) {
    s += text(48, y + 20, trunc(artist, 22));
    const bw = 430 * v.requests / max;
    s += rect(300, y + 2, bw, 20, MID);
    const skipPct = v.played ? Math.round(100 * v.skipped / v.played) : 0;
    s += text(310 + bw, y + 20, `${v.requests}  ·  skip ${skipPct}%`, 16, MUTED);
    y += 48;
  }
  s += `<line x1="48" y1="${y + 6}" x2="${W - 48}" y2="${y + 6}" stroke="${GRID}"/>`;
  const cards = [
    ['Requests', String(count)],
    ['Played', `${(playedMs / 3600000).toFixed(1)}h`],
    ['Skip rate', playedCount ? `${Math.round(100 * skipped / playedCount)}%` : '—'],
    ['Top requester', trunc(topRequesterName || 'Unknown', 14)],
  ];
  let x = 48;
  for (const [label, val] of cards) {
    s += rect(x, y + 30, 258, 100, PANEL);
    s += text(x + 20, y + 62, label, 16, MUTED);
    s += text(x + 20, y + 104, val, 30, TEXT, true);
    x += 278;
  }
  return renderPng(s + '</svg>');
}

module.exports = { statisticsGraph, statisticsData, heatmapGraph, musicProfileGraph, renderMusicProfile };
