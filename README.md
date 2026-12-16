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
- `/initialize` — one-command server setup: bot role, stats channel, default role, and lockdown
- `/backup` — send a backup of the bot's database and config to a chosen channel
- `/reload` — hot-reload a command or utility module without restarting (admin only)

### 📊 Logging & statistics
- Welcome/goodbye messages (`/setwelcomechannel`)
- Invite tracking — see which invite each new member used (`/setinvitelogchannel`)
- Voice-call duration logs with a minimum-duration threshold (`/setvoicelogchannel`, `/setvoicemin`)
- A live server statistics embed (`/setupstats`, `/updatestats`)

### 🎂 Birthdays & utility
- `/setbirthday`, `/birthdays`, `/nextbirthday`, `/deletebirthday` — remember everyone's birthday and congratulate them on the day
- `/members`, `/name`, `/owner` — quick server and member info
- **Analytics graphs** — `/statistics` (lifetime messages/voice per member), `/heatmap [YYYY-MM]` (monthly activity by day and hour), `/musicprofile [days]` (top artists and skip rates), rendered as PNG charts from the event log
- `/note` — personal notes
- `/settings` — view the server's current configuration
- `/ping` — check the bot is alive
- `/help` — list every command

### 🎲 Fun
- `/putin` — slowly load an important image...

Every command exists in two forms: a slash command (`/play`) and a classic prefix command. 48 slash commands in total, across **control**, **music**, **utility**, and **fun** categories.

## 🚀 Running it

Requirements: Node.js 18+, [ffmpeg](https://ffmpeg.org/), and a Discord bot application with the **Message Content** and **Server Members** privileged intents enabled.

```bash
git clone https://github.com/Curufim/Startbird.git
cd Startbird
npm install
```

Create `src/.env` with your credentials:

```env
TOKEN=your-discord-bot-token
PREFIX=!
GENIUS_TOKEN=your-genius-api-token
```

Then start it from inside `src/` (the bot resolves its state files from the working directory):

```bash
cd src
node index.js
```

Per-server configuration and user data live in a SQLite database at `src/meteion.db` (via Node's built-in `node:sqlite`, no extra dependencies), created and maintained by the bot at runtime — it is not part of the repository. Older installs that used `src/database.json` / `src/config.json` can migrate with `node scripts/migrate-json-to-sqlite.js` while the bot is stopped; the backup commands still export those JSON formats.

## 🗂️ Project layout

```
src/
├── index.js            # entry point: loads commands, events, logs in
├── commands/           # prefix commands (control / music / utility / fun)
├── slashcommands/      # slash commands, mirroring the same categories
├── events/             # gateway event handlers (joins, voice, invites…)
└── utils/              # music manager, scheduler, moderation, stats, YouTube…
icon/                   # artwork used in embeds
```

## 📝 Notes

- The gateway connection automatically routes through an HTTP proxy when `https_proxy` is set in the environment, so Starbird can run behind restrictive networks.
- yt-dlp is resolved relative to the project, so the bot runs the same on Windows and Linux.
- If the native `@discordjs/opus` binary is unavailable for your Node version, the `opusscript` fallback keeps voice working.

---

*Starbird is a personal project, maintained for a few friendly servers. Issues and suggestions are welcome.*
