# Meteion Analytics Design

Status: designed 2026-12-16; implemented, with statistics/voice/rollup
repairs applied 2026-12-29. `src/meteion.db` is the default database.
Scope set by OP. Excluded by OP: message length distribution, attachment and
link frequency, mute/deafen time, command usage per command/user, presence
(online time and status), any visual change to the statistics embed.
Message content is never stored; metadata only.

## Principles

1. Append-only event log is the source of truth for messages/music.
   `voice_sessions` is the sole credited voice record; the legacy
   `entries.voice_session` value is consumed once at startup and deleted.
   Counters become queries.
2. Existing lifetime counters are preserved as baseline rows so the current
   statistics embed shows identical numbers after implementation.
3. The statistics embed does not change visually. Same channel, table,
   columns, sort order, update throttling. Only its data source changes.
4. Collection is prospective. Trends begin at implementation date.
5. Raw events may be pruned by policy; daily rollups are permanent.

## Schema (additions to src/meteion.db)

```sql
CREATE TABLE events (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,        -- ISO 8601 UTC
  guild_id   TEXT NOT NULL,
  user_id    TEXT,                 -- actor; NULL for guild-level events
  channel_id TEXT,
  type       TEXT NOT NULL,        -- see event types
  value      INTEGER,              -- duration ms, count delta, etc.
  target_id  TEXT,                 -- second user (mention, reply, inviter)
  meta       TEXT,                 -- JSON, type-specific small fields
  event_key  TEXT                  -- unique dedupe key when available
);
CREATE UNIQUE INDEX idx_events_event_key
  ON events (event_key) WHERE event_key IS NOT NULL;
CREATE INDEX idx_events_guild_ts   ON events (guild_id, ts);
CREATE INDEX idx_events_guild_type ON events (guild_id, type, ts);
CREATE INDEX idx_events_user       ON events (guild_id, user_id, ts);

CREATE TABLE voice_sessions (
  id         INTEGER PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at   TEXT,                 -- NULL while open
  streamed_ms INTEGER NOT NULL DEFAULT 0,
  stream_started_at TEXT,          -- persisted across restarts
  end_reason TEXT
);
CREATE INDEX idx_voice_guild_time ON voice_sessions (guild_id, started_at);
CREATE UNIQUE INDEX idx_voice_one_open
  ON voice_sessions (guild_id, user_id) WHERE ended_at IS NULL;

CREATE TABLE daily_stats (
  day        TEXT NOT NULL,        -- YYYY-MM-DD, America/Sao_Paulo
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  messages   INTEGER NOT NULL DEFAULT 0,
  voice_ms   INTEGER NOT NULL DEFAULT 0,
  voice_sessions INTEGER NOT NULL DEFAULT 0,
  reactions_given    INTEGER NOT NULL DEFAULT 0,
  reactions_received INTEGER NOT NULL DEFAULT 0,
  music_ms           INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, guild_id, user_id)
);

CREATE TABLE baseline_counters (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  metric   TEXT NOT NULL,          -- 'messages' | 'voice_ms' | 'music_ms' | 'invites'
  value    INTEGER NOT NULL,
  as_of    TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id, metric)
);
```

Co-presence is derived, not stored: overlap join over voice_sessions pairs in
the same guild/channel with intersecting [started_at, ended_at] intervals.
Materialize into a weekly rollup only if query cost ever matters (it will not
at this scale).

## Event types

| type | source | fields |
|---|---|---|
| message | messageCreate | user, channel |
| message_edit | messageUpdate | user, channel |
| message_delete | messageDelete | user (if cached), channel |
| reply | messageCreate with reference | user, channel, target = replied-to author |
| mention | messageCreate with user mentions | user, channel, target = mentioned user (one row each) |
| reaction_add / reaction_remove | messageReactionAdd/Remove | user, channel, target = message author, meta = {emoji} |
| voice_join / voice_leave / voice_move | voiceStateUpdate | user, channel (from/to in meta) |
| stream_start / stream_stop | voiceStateUpdate | user, channel |
| member_join | guildMemberAdd | user, target = inviter when known |
| member_leave | guildMemberRemove | user, meta = {tenure_days} |
| role_add / role_remove | guildMemberUpdate | user, meta = {role_id} |
| nickname_change | guildMemberUpdate | user (old/new names not stored) |
| music_request | play commands | user, meta = {title, artist, source} |
| music_played | musicManager track end | value = played ms, meta = {title, artist, skipped: bool} |
| command_error | interaction/message handlers | meta = {command, error_class} |

Notes:
- Bots excluded from message/reaction events, matching current counters.
- message_delete only fires for cached messages; delete rate is a lower bound.
- Edit/delete/reaction events need partials enabled (Message, Reaction, User)
  plus GuildMessageReactions intent. No privileged intent required.
- guildMemberUpdate requires GuildMembers intent (already enabled).

## Collection points in existing code

- `src/events/messageCreate.js`: message, reply, mention rows beside the
  existing counter increment.
- New `src/events/messageUpdate.js`, `messageDelete.js`,
  `messageReactionAdd.js`, `messageReactionRemove.js`,
  `guildMemberUpdate.js`.
- `src/events/voiceStateUpdate.js`: open/close voice_sessions rows; stream
  intervals accumulated into streamed_ms. Existing voice counter unchanged
  during transition.
- `src/events/guildMemberAdd.js` / `guildMemberRemove.js`: lifecycle rows;
  inviter attribution already computed there.
- `src/utils/musicManager.js`: music_played at track end (duration and skip
  flag already known); music_request at enqueue.
- Command handlers: wrap execute in try/catch reporting command_error.
  (Usage counts excluded by OP; errors only.)

Writes go through one helper, `src/utils/analytics.js`:
`logEvent(type, {guildId, userId, channelId, value, targetId, meta})`.
Prepared statement, synchronous insert, failure logged and swallowed so
analytics can never break a command or event handler.

## Baseline migration (one-time, at implementation)

1. Snapshot database (existing script).
2. Copy current `msg_<guild>`, `voice_<guild>`, `music_<guild>`,
   `invites_count_<guild>` entries into baseline_counters with as_of = now.
3. Lifetime total = baseline + message/music events strictly after
   `as_of` + voice-session overlap strictly after `as_of`. Open voice
   sessions count up to the query instant. Statistics embed and graph
   share this query.
4. Legacy counter increments may then be retired, or kept as a cross-check
   for one release and removed after totals match.

## Rollups

Nightly job (existing scheduler, ~04:00 America/Sao_Paulo) aggregates
completed days into daily_stats and backfills missed days at startup and
on each run. Idempotent: delete-and-reinsert per day, safe to rerun while
raw events remain. Voice ms is split by actual session overlap with each
America/Sao_Paulo day; the session count is attributed to its start day.

## Retention

- events: keep 13 months, then prune daily alongside the 04:00 rollup.
  Pruning first rolls up affected days, then folds message/music totals
  into baseline_counters and advances `as_of`, so lifetime totals do not
  decrease. Rollups and voice_sessions are permanent. At expected volume
  the whole database stays under tens of MB.
- Weekly snapshot already covers backup.

## Analysis surface (no embed changes)

- Ad hoc queries by the unit against meteion.db on request.
- CSV export script: `scripts/export-analytics.js <guild> <from> <to>`.
- Later, separate approval: report commands, chart images, weekly digest.
  None of these alter the statistics embed.

## Questions this design answers

- Activity by hour/weekday; peak concurrency; growth or decline per guild.
- Per-user: active days, streaks, top channels, usual hours, session length
  distribution, reaction balance, tenure.
- Social graph: mention/reply edges, voice co-presence pairs and duration.
- Channel health: share of messages, silent channels, edit/delete rates.
- Music: most requested artists/tracks, skip rate, requester patterns.
- Membership: join/leave flow, inviter yield, tenure at departure, role churn.
- Reliability: command error rate by command.

## Implementation order (when called)

1. Schema + analytics helper + baseline migration; embed query switch;
   verify embed numbers unchanged.
2. Message/voice/member collection; rollup job.
3. Reactions, edits/deletes, role/nickname, music, command errors.
4. Export script; verification report against counters.
