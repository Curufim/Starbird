// Annual /wrapped card. Design: wrapped-concept v2, gaps tightened to 14px.
// Data: events + voice_sessions, guild+user+year, America/Sao_Paulo (UTC-3, no DST since 2019).
const fs = require('fs');
const path = require('path');
const { db } = require('./db');

const SP_OFFSET_MS = 3 * 3600_000;
const spDate = ts => new Date(new Date(ts).getTime() - SP_OFFSET_MS); // read via getUTC*
const yearStartUtc = y => new Date(Date.UTC(y, 0, 1) + SP_OFFSET_MS).toISOString();
const yearEndUtc = y => new Date(Date.UTC(y + 1, 0, 1) + SP_OFFSET_MS).toISOString();
const currentYearSP = () => spDate(Date.now()).getUTCFullYear();

function wrappedData(guildId, userId, year) {
  const from = yearStartUtc(year), to = yearEndUtc(year);
  const events = db.prepare(
    `SELECT ts, user_id, channel_id, type, target_id, meta FROM events
     WHERE guild_id = ? AND (user_id = ? OR target_id = ?) AND ts >= ? AND ts < ?`
  ).all(guildId, userId, userId, from, to);
  const sessions = db.prepare(
    `SELECT started_at, ended_at FROM voice_sessions
     WHERE guild_id = ? AND user_id = ? AND started_at < ? AND (ended_at IS NULL OR ended_at > ?)`
  ).all(guildId, userId, to, from);

  const monthly = new Array(12).fill(0);
  const dayCount = new Map(), hourCount = new Array(24).fill(0), channelCount = new Map();
  const emojiGiven = new Map(), emojiReceived = new Map();
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);

  for (const e of events) {
    const mine = e.user_id === userId;
    const d = spDate(e.ts);
    if (mine && e.type === 'message') {
      monthly[d.getUTCMonth()] += 1;
      if (e.channel_id) bump(channelCount, e.channel_id);
    }
    if (mine && (e.type === 'message' || e.type === 'voice_join')) {
      hourCount[d.getUTCHours()] += 1;
      bump(dayCount, d.toISOString().slice(0, 10));
    }
    if (e.type === 'reaction_add') {
      let emoji = null;
      try { emoji = JSON.parse(e.meta || '{}').emoji; } catch {}
      if (emoji) {
        if (mine) bump(emojiGiven, emoji);
        else if (e.target_id === userId) bump(emojiReceived, emoji);
      }
    }
  }

  const voiceDays = new Set();
  let longestMs = 0;
  const fromMs = new Date(from).getTime(), toMs = new Date(to).getTime();
  for (const s of sessions) {
    const start = Math.max(new Date(s.started_at).getTime(), fromMs);
    const end = Math.min(s.ended_at ? new Date(s.ended_at).getTime() : Date.now(), toMs);
    if (end <= start) continue;
    longestMs = Math.max(longestMs, end - start);
    // voice hours split by month of session start (SP); days touched for streak
    monthly[spDate(start).getUTCMonth()] += (end - start) / 3600_000;
    for (let t = start; t < end; t += 3600_000) voiceDays.add(spDate(t).toISOString().slice(0, 10));
    voiceDays.add(spDate(end - 1).toISOString().slice(0, 10));
  }

  // best consecutive-day streak
  let streak = 0, run = 0, prev = null;
  for (const day of [...voiceDays].sort()) {
    run = prev && (new Date(day) - new Date(prev)) === 86400_000 ? run + 1 : 1;
    streak = Math.max(streak, run); prev = day;
  }

  const top = m => [...m.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  const mostActive = top(dayCount);
  const peakHour = hourCount.some(n => n > 0) ? hourCount.indexOf(Math.max(...hourCount)) : null;
  const combined = new Map();
  for (const [k, v] of [...emojiGiven, ...emojiReceived]) combined.set(k, (combined.get(k) || 0) + v);
  const topReactions = [...combined.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
  const defining = (top(emojiGiven) || top(emojiReceived) || [null])[0];

  return {
    monthly, streak, longestHours: longestMs / 3600_000,
    mostActiveDay: mostActive ? mostActive[0] : null,
    peakHour, topChannelId: (top(channelCount) || [null])[0],
    topReactions, definingEmoji: defining,
  };
}

// ---------- box presence ----------
// A box with no data is not shown; remaining boxes reflow to fill the card.
// Minimum MIN_BOXES data boxes or no card is generated. The monthly curve is
// structural and does not count toward the minimum, but it is omitted when
// every month is zero (e.g. a reactions-only user).
// No-data definitions: streak 0 (no voice days), longestHours 0 (no voice
// sessions), mostActiveDay/peakHour null (no message or voice_join events),
// topChannelId null (no messages), topReactions empty and definingEmoji null
// (no reaction_add given or received).
const MIN_BOXES = 2;
function presentBoxes(data) {
  const boxes = [];
  if (data.streak > 0) boxes.push('streak');
  if (data.longestHours > 0) boxes.push('longest');
  if (data.mostActiveDay) boxes.push('mostActiveDay');
  if (data.peakHour !== null && data.peakHour !== undefined) boxes.push('peakHour');
  if (data.topChannelId) boxes.push('topChannel');
  if (data.topReactions && data.topReactions.length) boxes.push('topReactions');
  if (data.definingEmoji) boxes.push('definingEmoji');
  return boxes;
}

// ---------- image fetching with disk cache ----------
const CACHE_DIR = path.join(__dirname, '..', 'assets', 'emoji-cache');
const memCache = new Map();
async function fetchImageDataUri(url, cacheKey) {
  if (memCache.has(cacheKey)) return memCache.get(cacheKey);
  const file = cacheKey ? path.join(CACHE_DIR, cacheKey) : null;
  try {
    if (file && fs.existsSync(file)) {
      const uri = 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
      memCache.set(cacheKey, uri); return uri;
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (file) { fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(file, buf); }
    const uri = 'data:image/png;base64,' + buf.toString('base64');
    if (cacheKey) memCache.set(cacheKey, uri);
    return uri;
  } catch { return null; }
}

function emojiUrl(emoji) {
  if (/^\d{15,}$/.test(emoji)) return { url: `https://cdn.discordapp.com/emojis/${emoji}.png?size=128`, key: `custom-${emoji}.png` };
  const code = [...emoji].map(c => c.codePointAt(0).toString(16)).filter(c => c !== 'fe0f').join('-');
  return { url: `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/72x72/${code}.png`, key: `tw-${code}.png` };
}
async function emojiImage(emoji) {
  if (!emoji) return null;
  const { url, key } = emojiUrl(emoji);
  return fetchImageDataUri(url, key);
}

// ---------- card rendering ----------
const { Resvg } = require('@resvg/resvg-js');
const FONT_FILES = [
  path.join(__dirname, '..', 'assets', 'DejaVuSans.ttf'),
  path.join(__dirname, '..', 'assets', 'DejaVuSans-Bold.ttf'),
];
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function wrappedCard({ data, displayName, guildName, year, avatarUrl, channelName }) {
  const boxes = new Set(presentBoxes(data));
  if (boxes.size < MIN_BOXES) return null; // caller replies insufficient data
  const BG = '#1e1f22', GREY = '#2b2d31', TEXT = '#ffffff', ACC = '#27cbfe', DEEP = '#2f6fed';
  const W = 1200, M = 48, GAP = 14, CW = W - 2 * M;
  let s = '';
  const T = (x, y, t, size = 20, fill = TEXT, bold = false, anchor = 'start') =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${bold ? 'font-weight="bold"' : ''} text-anchor="${anchor}">${esc(t)}</text>`;
  const R = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
  let y = M;

  // header, signature blue
  const avatar = avatarUrl ? await fetchImageDataUri(avatarUrl, null) : null;
  s += R(M, y, CW, 170, DEEP);
  if (avatar) s += `<image x="${M + 32}" y="${y + 32}" width="106" height="106" href="${avatar}"/>`;
  else s += R(M + 32, y + 32, 106, 106, '#ffffff') + T(M + 85, y + 104, displayName.slice(0, 2).toUpperCase(), 44, DEEP, true, 'middle');
  s += T(M + 174, y + 80, displayName, 46, TEXT, true);
  s += T(M + 174, y + 120, `${guildName} · ${year} Wrapped`, 24, '#dbe7ff');
  s += T(W - M - 32, y + 80, 'STARBIRD', 26, TEXT, true, 'end');
  s += T(W - M - 32, y + 116, 'annual summary', 20, '#dbe7ff', false, 'end');
  y += 170 + GAP;

  // monthly graph, blue on grey; omitted when every month is zero
  if (data.monthly.some(v => v > 0)) {
  const GH = 430;
  s += R(M, y, CW, GH, GREY) + T(M + 32, y + 54, 'Monthly activity', 28, TEXT, true)
     + T(M + 32, y + 88, 'messages + voice hours', 20, '#b5bac1');
  const mx = Math.max(...data.monthly, 1);
  const x0 = M + 42, x1 = W - M - 42, yb = y + GH - 72, yt = y + 128;
  const pts = data.monthly.map((v, i) => [x0 + i * (x1 - x0) / 11, yb - (v / mx) * (yb - yt)]);
  s += `<polygon points="${x0},${yb} ${pts.map(p => p.join(',')).join(' ')} ${x1},${yb}" fill="${DEEP}" opacity="0.35"/>`;
  s += `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${ACC}" stroke-width="4"/>`;
  pts.forEach(p => s += R(p[0] - 5, p[1] - 5, 10, 10, ACC));
  'JFMAMJJASOND'.split('').forEach((m, i) => s += T(x0 + i * (x1 - x0) / 11, y + GH - 32, m, 18, '#b5bac1', false, 'middle'));
  y += GH + GAP;
  }

  // Data rows reflow: only present boxes render, each row's panels stretch
  // to fill the full width (14px gaps), empty rows vanish, card shrinks.
  const panel = (x, yy, w, h, color, label, value, sub) => {
    let p = R(x, yy, w, h, color) + T(x + 32, yy + 54, label, 24, 'rgba(255,255,255,0.85)');
    p += T(x + 32, yy + 142, value, 60, TEXT, true);
    if (sub) p += T(x + 32, yy + 184, sub, 20, 'rgba(255,255,255,0.85)');
    return p;
  };
  const rowWidths = n => (CW - (n - 1) * GAP) / n;

  // vivid medium row: streak, longest session
  const mediums = [];
  if (boxes.has('streak')) mediums.push(['#e91e63', 'Voice streak',
    `${data.streak} day${data.streak === 1 ? '' : 's'}`, 'consecutive voice chat days · best run']);
  if (boxes.has('longest')) mediums.push(['#ff5722', 'Longest session',
    `${data.longestHours.toFixed(1)} hours`, null]);
  if (mediums.length) {
    const w = rowWidths(mediums.length);
    mediums.forEach((m, i) => { s += panel(M + i * (w + GAP), y, w, 220, m[0], m[1], m[2], m[3]); });
    y += 220 + GAP;
  }

  // minor row: most active day, peak hour, top channel
  const minors = [];
  if (boxes.has('mostActiveDay')) minors.push(['Most active day',
    new Date(data.mostActiveDay + 'T12:00:00Z').toLocaleDateString('en-GB',
      { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }), '#009688']);
  if (boxes.has('peakHour')) minors.push(['Peak hour',
    `${String(data.peakHour).padStart(2, '0')}:00`, '#673ab7']);
  if (boxes.has('topChannel')) minors.push(['Top channel', channelName || '#unknown', '#4caf50']);
  if (minors.length) {
    const w = rowWidths(minors.length);
    minors.forEach((m, i) => {
      const x = M + i * (w + GAP);
      s += R(x, y, w, 180, m[2]) + T(x + 32, y + 54, m[0], 22, 'rgba(255,255,255,0.85)')
         + T(x + 32, y + 124, m[1], 40, TEXT, true);
    });
    y += 180 + GAP;
  }

  // emoji row: top reactions (weight 2) + defining emoji (weight 1);
  // a lone panel spans the full width
  const emojiPanels = [];
  if (boxes.has('topReactions')) emojiPanels.push({ kind: 'reactions', weight: 2 });
  if (boxes.has('definingEmoji')) emojiPanels.push({ kind: 'defining', weight: 1 });
  if (emojiPanels.length) {
    const totalWeight = emojiPanels.reduce((a, p) => a + p.weight, 0);
    const avail = CW - (emojiPanels.length - 1) * GAP;
    let x = M;
    for (const p of emojiPanels) {
      const w = avail * p.weight / totalWeight;
      if (p.kind === 'reactions') {
        s += R(x, y, w, 180, '#ff9800') + T(x + 32, y + 54, 'Top reactions', 24, 'rgba(255,255,255,0.9)');
        const imgs = await Promise.all(data.topReactions.map(emojiImage));
        const span = imgs.length * 140;
        const startX = x + (w - span) / 2 + 70;
        imgs.forEach((img, i) => {
          const cx = startX + i * 140;
          if (img) s += `<image x="${cx - 36}" y="${y + 84}" width="72" height="72" href="${img}"/>`;
          else s += T(cx, y + 142, '★', 64, TEXT, true, 'middle');
        });
      } else {
        s += R(x, y, w, 180, '#00bcd4') + T(x + 32, y + 54, 'Emoji that defines you', 22, 'rgba(255,255,255,0.9)');
        const defImg = await emojiImage(data.definingEmoji);
        if (defImg) s += `<image x="${x + w / 2 - 42}" y="${y + 76}" width="84" height="84" href="${defImg}"/>`;
        else s += T(x + w / 2, y + 152, '★', 84, TEXT, true, 'middle');
      }
      x += w + GAP;
    }
    y += 180 + GAP;
  }

  s += T(M, y + 24, 'Starbird annual summary', 18, '#b5bac1') + T(W - M, y + 24, String(year), 18, '#b5bac1', false, 'end');
  const H = y + 24 + M;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="DejaVu Sans">`
    + `<rect width="${W}" height="${H}" fill="${BG}"/>${s}</svg>`;
  const resvg = new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: FONT_FILES, defaultFontFamily: 'DejaVu Sans' } });
  return Buffer.from(resvg.render().asPng());
}

module.exports = { wrappedData, wrappedCard, currentYearSP, presentBoxes, MIN_BOXES };
