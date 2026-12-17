# ⭐ Starbird

**A general-purpose Discord bot for utility, moderation, and fun** — built with [discord.js](https://discord.js.org/) 14 and Node.js. Also known as **Meteion** in its home servers.

Starbird watches over a small circle of servers: it keeps the channels clean, the birthdays remembered, the music playing, and the troublemakers politely muted.

![Starbird](Starbird.png)

## ✨ What it can do

### 🎵 Music
A full voice-channel player powered by yt-dlp and @discordjs/voice:

- `/play` — play a YouTube video, playlist, or search term
- `/queue`, `/skip`, `/pause`, `/resume`, `/stop` — queue management
- `/loop` — repeat the current song
- `/autoplay` — automatically queue related songs from YouTube Mix
- `/seek` and `/volume` — jump around and set the level
- `/lyrics` — fetch lyrics for the current song via the Genius API
- `/ytdownload` — download a YouTube video's audio as a file

### 🛡️ Moderation & server control
- **Bad-words filter** — `/addbadword`, `/removebadword`, `/badwords`, with an escalating warn system (`/listoffenses`, `/resetwarns`)
- `/silence` / `/unsilence` — mute a user for an hour, or lift it early
- `/purge` — bulk-delete up to 1000 recent messages
- **Daily channel cleaning** — schedule channels for partial cleaning (keeps media, embeds, and replies) or total cleaning (keeps only pinned messages): `/cleanpartial`, `/cleantotal`, `/cleanremove`
- **Auto-roles** — a default role for new members plus a selectable role menu (`/autoroles`, `/setdefaultrole`)
- `/initialize` — idempotent server setup: bot role, stats channel, default role; lockdown only via explicit flag with preview, confirmation, permission snapshot, and `/unlock` restore
- `/setup` — health report: every feature's configuration, permissions, and fix command
- `/modlog` — recent moderation actions (warns, mutes, purges, bad-word changes) from the audit log
- `/errors` — recent command errors with error class and timestamp
- `/backup` — send a backup of the bot's database and config to a chosen channel
- `/reload` — hot-reload a command or utility module without restarting (admin only)

### 📊 Logging & statistics
- Welcome/goodbye messages (`/setwelcomechannel`)
- Invite tracking — see which invite each new member used (`/setinvitelogchannel`)
- Voice-call duration logs with a minimum-duration threshold (`/setvoicelogchannel`, `/setvoicemin`)
- A live server statistics embed (`/setupstats`, `/updatestats`)
- **Analytics** — an append-only event log (messages, voice sessions, reactions, joins, moderation actions; never message content) with daily rollups, 13-month raw-event retention, and baseline counters preserving lifetime totals from before collection began

### 🎂 Birthdays & utility
- `/setbirthday`, `/birthdays`, `/nextbirthday`, `/deletebirthday` — birthdays announced via an idempotent ledger checked at startup and hourly (America/Sao_Paulo dates, belated announcement within 36 hours, never duplicated, never lost to downtime)
- `/poll create|close|results` — button-voting polls with a persistent ledger: one changeable vote per user, anonymous mode, scheduled close that survives downtime
- `/members`, `/name`, `/owner` — quick server and member info
- `/note` — personal notes
- `/settings` — view the server's current configuration
- `/ping` — gateway, database latency, and uptime
- `/help` — list every command

### 🎲 Fun
- `/putin` — slowly load an important image...

All commands are slash commands (`/play`, `/help`, ...). 56 in total, across **control**, **music**, **utility**, and **fun** categories.

## 📈 Graphs

Starbird renders its own charts as PNG images: hand-written SVG rasterized with `@resvg/resvg-js`, no chart library. Geometry is square throughout — full rectangles, no rounded corners — in a single blue scheme (`#27cbfe` / `#2f6fed` / `#2696d6` on Discord-dark `#1e1f22`), matching the statistics embed.

- **`/statistics`** — lifetime messages and voice hours per member as grouped side-by-side bars (independent scales, sorted by voice time, departed members marked, top 19 plus an "Others" aggregate beyond 20 rows). Totals combine pre-analytics baseline counters with the event log.
- **`/heatmap [YYYY-MM]`** — monthly activity heatmap: day rows × hour columns in America/Sao_Paulo time, gapless 1:1 square cells, messages plus voice joins. Future days render empty; months before collection began return a notice instead of a blank chart.
- **`/musicprofile [days]`** — top artists by requests with per-artist skip rates and summary cards (requests, played hours, overall skip rate); requires a minimum of 10 requests in the window.
- **`/wrapped [year] [user] [public]`** — an annual summary image card: signature-blue header with avatar, blue monthly activity curve on grey, then vivid panels for voice streak, longest session, most active day, peak hour, top channel, top reactions (up to five emoji, image-embedded), and the emoji that defines you (most-given reaction emoji). Boxes with no data are hidden and the layout reflows; fewer than two data boxes returns an insufficient-data notice instead of a card. Annual data accrues from 2027, the first full year of event collection.

The same event data also feeds a private **Starbird Dashboard** web Space — status, activity, heatmap, members, music, live presence proxy, and moderation log — refreshed from a per-minute snapshot export.

## 🗂️ Project layout

```
src/
├── index.js            # entry point: loads commands, events, logs in
├── slashcommands/      # slash commands by category (control, music, utility, fun)
├── events/             # gateway event handlers (joins, voice, invites…)
└── utils/              # analytics, charts, wrapped, polls, music manager, moderation…
docs/                   # design documents (analytics, graphs, setup)
scripts/                # database migration, snapshots, analytics export
icon/                   # artwork used in embeds
```

## 📝 Notes

- The gateway connection automatically routes through an HTTP proxy when `https_proxy` is set in the environment, so Starbird can run behind restrictive networks.
- yt-dlp is resolved relative to the project, so the bot runs the same on Windows and Linux.
- If the native `@discordjs/opus` binary is unavailable for your Node version, the `opusscript` fallback keeps voice working.
- State lives in a SQLite database (`src/meteion.db`, Node's built-in `node:sqlite`): entries, guild config, events, voice sessions, daily rollups, polls, and announcement ledgers. Weekly snapshots keep the newest eight copies.

---

*Starbird is a personal project, maintained for a few friendly servers. Issues and suggestions are welcome.*
