// src/utils/musicManager.js
// Streaming engine: yt-dlp stdout piped into the voice player. No temp files.
// One persistent player per guild; queue entries are plain data.
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
} = require('@discordjs/voice');
const { search, streamAudio, getPlaylistVideos, getMixPlaylist } = require('./youtube');
const { createLogger } = require('./logger');
const { logEvent } = require('./analytics');
const logger = createLogger('MUSIC_MANAGER');

class TaskQueue {
  constructor() { this.lastTask = Promise.resolve(); }
  queue(fn) {
    const task = this.lastTask.then(() => fn());
    this.lastTask = task.catch(() => {});
    return task;
  }
}

const guilds = new Map();

function getGuildState(guildId) {
  if (!guilds.has(guildId)) {
    guilds.set(guildId, {
      queue: [],
      player: null,
      connection: null,
      nowPlayingMessage: null,
      leaveTimeout: null,
      paused: false,
      currentlyPlaying: null,
      textChannel: null,
      voiceChannel: null,
      loop: false,
      skipRequested: false,
      autoplay: false,
      taskQueue: new TaskQueue(),
      volume: 1.0,
      streamProcess: null,
      currentResource: null,
      startedAt: null,
      seekOffset: 0,
      generation: 0, // increments per track start; stale idle events ignored
    });
  }
  return guilds.get(guildId);
}

function killStream(state) {
  if (state.streamProcess) {
    state.streamProcess.kill('SIGKILL');
    state.streamProcess = null;
  }
}

function deleteGuildState(guildId) {
  const state = guilds.get(guildId);
  if (!state) return;
  clearTimeout(state.leaveTimeout);
  killStream(state);
  if (state.player) state.player.stop(true);
  if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    state.connection.destroy();
  }
  guilds.delete(guildId);
}

function ensurePlayer(guild, state) {
  if (state.player) return state.player;
  const player = createAudioPlayer();
  player.on(AudioPlayerStatus.Idle, () => {
    const gen = state.generation;
    state.taskQueue.queue(() => {
      if (gen !== state.generation) return; // superseded by seek/skip/stop
      return _handleTrackEnd(guild, state);
    });
  });
  player.on('error', err => {
    logger.error(`[${guild.name}] Player error: ${err.message}`);
    state.textChannel?.send(`❌ Playback error on **${state.currentlyPlaying?.title || 'track'}**. Skipping.`).catch(() => {});
    const gen = state.generation;
    state.taskQueue.queue(() => {
      if (gen !== state.generation) return;
      return _handleTrackEnd(guild, state);
    });
  });
  state.player = player;
  return player;
}

function ensureConnection(guild, voiceChannel, state) {
  if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed
      && state.voiceChannel?.id === voiceChannel.id) {
    return state.connection;
  }
  if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    state.connection.destroy();
  }
  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true,
    selfMute: false,
  });
  connection.on('error', err => {
    // Unhandled, this crashes the whole bot process.
    logger.error(`[${guild.name}] Voice connection error: ${err.message}`);
  });
  connection.on(VoiceConnectionStatus.Disconnected, () => {
    state.taskQueue.queue(() => deleteGuildState(guild.id));
  });
  state.connection = connection;
  state.voiceChannel = voiceChannel;
  logger.info(`[${guild.name}] Joined voice channel ${voiceChannel.name}`);
  return connection;
}

async function _play(guild, voiceChannel, textChannel, query, member) {
  const state = getGuildState(guild.id);
  state.textChannel = textChannel;
  clearTimeout(state.leaveTimeout);
  state.leaveTimeout = null;

  const isPlaylist = query.includes('list=') || query.includes('playlist?list=');
  let videos;
  if (isPlaylist) {
    videos = await getPlaylistVideos(query);
    if (videos.length === 0) throw new Error('Playlist is empty.');
  } else {
    videos = [await search(query)];
  }
  videos.forEach(v => { v.requestedBy = member.id; });
  state.queue.push(...videos);
  for (const v of videos) {
    logEvent('music_request', { guildId: guild.id, userId: member.id,
      meta: { title: v.title || null, artist: v.author || v.artist || v.channel || null,
              source: isPlaylist ? 'playlist' : 'search' } });
  }
  logger.info(`[${guild.name}] Added ${videos.length} tracks.`);

  // Verify actual presence every play: force-disconnects and failed
  // connections leave state claiming playback in a channel the bot left.
  const botVoiceId = guild.members.me?.voice?.channelId || null;
  const connectionAlive = state.connection
    && state.connection.state.status !== VoiceConnectionStatus.Destroyed
    && state.connection.state.status !== VoiceConnectionStatus.Disconnected;
  if (!state.currentlyPlaying) {
    await _playNext(guild, voiceChannel, state);
  } else if (!connectionAlive || botVoiceId !== voiceChannel.id) {
    logger.info(`[${guild.name}] Bot not in voice (in: ${botVoiceId || 'none'}), rejoining ${voiceChannel.name}`);
    if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      state.connection.destroy();
    }
    state.connection = null;
    state.queue.unshift(state.currentlyPlaying);
    state.currentlyPlaying = null;
    await _playNext(guild, voiceChannel, state);
  }
  return videos.length;
}

async function _playNext(guild, voiceChannel, state, seekSeconds = 0) {
  if (state.queue.length === 0 && seekSeconds === 0) {
    state.currentlyPlaying = null;
    scheduleLeave(guild, state);
    return;
  }
  const video = seekSeconds > 0 ? state.currentlyPlaying : state.queue.shift();
  state.currentlyPlaying = video;
  state.generation++;
  state.seekOffset = seekSeconds;
  state.startedAt = Date.now();

  const connection = ensureConnection(guild, voiceChannel, state);
  const player = ensurePlayer(guild, state);
  killStream(state);
  const { stream, process: proc } = streamAudio(video.url, seekSeconds);
  state.streamProcess = proc;
  const resource = createAudioResource(stream, { inlineVolume: true });
  resource.volume.setVolume(state.volume);
  state.currentResource = resource;
  player.play(resource);
  connection.subscribe(player);
  state.paused = false;
  logger.info(`[${guild.name}] Streaming "${video.title}"${seekSeconds ? ` from ${seekSeconds}s` : ''}`);

  if (seekSeconds === 0) {
    if (state.nowPlayingMessage) {
      await state.nowPlayingMessage.delete().catch(() => {});
      state.nowPlayingMessage = null;
    }
    const embed = {
      color: 0x215db1,
      author: { name: 'Now Playing 🎶', icon_url: guild.client.user.displayAvatarURL() },
      title: video.title,
      url: video.url,
      description: video.channel || 'Unknown channel',
      image: { url: video.thumbnail || null },
      fields: [
        { name: 'Views', value: formatNumber(video.views), inline: true },
        { name: 'Likes', value: formatNumber(video.likes), inline: true },
        { name: '⏱️ Duration', value: video.duration ? formatDuration(video.duration) : 'Live', inline: true },
        { name: '👤 Requested by', value: guild.members.cache.get(video.requestedBy)?.displayName || 'Unknown', inline: true },
      ],
    };
    state.nowPlayingMessage = await state.textChannel.send({ embeds: [embed] }).catch(() => null);
    maybeQueueAutoplay(guild, state);
  }
}

function maybeQueueAutoplay(guild, state) {
  if (!state.autoplay || state.queue.length > 0 || !state.currentlyPlaying) return;
  const current = state.currentlyPlaying;
  getMixPlaylist(current.url)
    .then(mixVideos => {
      if (mixVideos.length === 0) return;
      const video = mixVideos[Math.floor(Math.random() * mixVideos.length)];
      video.requestedBy = current.requestedBy;
      state.queue.push(video);
      logger.info(`[${guild.name}] Autoplay queued: "${video.title}"`);
    })
    .catch(err => logger.warn(`[${guild.name}] Autoplay Mix fetch failed: ${err.message}`));
}

function scheduleLeave(guild, state) {
  if (!state.connection || state.connection.state.status === VoiceConnectionStatus.Destroyed) return;
  clearTimeout(state.leaveTimeout);
  state.leaveTimeout = setTimeout(() => {
    state.taskQueue.queue(async () => {
      const textChannel = state.textChannel;
      deleteGuildState(guild.id);
      textChannel?.send('🎵 Idle timeout reached – left the voice channel.').catch(() => {});
    });
  }, 10 * 60 * 1000);
}

async function _handleTrackEnd(guild, state) {
  const finished = state.currentlyPlaying;
  killStream(state);
  if (finished?.duration) {
    const durationMs = finished.duration * 1000;
    logEvent('music_played', { guildId: guild.id, userId: finished.requestedBy || null,
      value: state.skipRequested ? 0 : durationMs,
      meta: { title: finished.title || null,
              artist: finished.author || finished.artist || finished.channel || null,
              skipped: !!state.skipRequested } });
  }
  state.skipRequested = false;
  if (state.loop && finished) state.queue.unshift(finished);
  state.currentlyPlaying = null;
  if (state.queue.length > 0) {
    await _playNext(guild, state.voiceChannel, state);
  } else {
    maybeQueueAutoplay(guild, state);
    // Autoplay fetch is async; give it a moment before idle-leave decision.
    setTimeout(() => {
      state.taskQueue.queue(async () => {
        if (!state.currentlyPlaying && state.queue.length > 0) {
          await _playNext(guild, state.voiceChannel, state);
        } else if (!state.currentlyPlaying) {
          scheduleLeave(guild, state);
        }
      });
    }, 3000);
  }
}

// ---------- Public API ----------

function play(guild, voiceChannel, textChannel, query, member) {
  const state = getGuildState(guild.id);
  return state.taskQueue.queue(() => _play(guild, voiceChannel, textChannel, query, member));
}

function skip(guild) {
  const state = getGuildState(guild.id);
  return state.taskQueue.queue(async () => {
    if (!state.currentlyPlaying) return;
    state.skipRequested = true;
    state.generation++; // invalidate the idle event stop() will fire
    killStream(state);
    state.player?.stop(true);
    await _handleTrackEnd(guild, state);
  });
}

function pause(guildId) {
  const state = guilds.get(guildId);
  if (!state) return Promise.resolve();
  return state.taskQueue.queue(() => { state.player?.pause(); state.paused = true; });
}

function resume(guildId) {
  const state = guilds.get(guildId);
  if (!state) return Promise.resolve();
  return state.taskQueue.queue(() => { state.player?.unpause(); state.paused = false; });
}

function stopPlayback(guildId) {
  const state = guilds.get(guildId);
  if (!state) return Promise.resolve();
  return state.taskQueue.queue(async () => {
    state.queue = [];
    state.loop = false;
    state.generation++;
    killStream(state);
    state.player?.stop(true);
    state.currentlyPlaying = null;
    scheduleLeave({ id: guildId }, state);
  });
}

function seekTo(guild, seconds) {
  const state = getGuildState(guild.id);
  return state.taskQueue.queue(async () => {
    if (!state.currentlyPlaying) throw new Error('No song is playing.');
    await _playNext(guild, state.voiceChannel, state, seconds);
  });
}

function setVolume(guildId, level01) {
  const state = getGuildState(guildId);
  state.volume = level01;
  if (state.currentResource?.volume) state.currentResource.volume.setVolume(level01);
  return state.volume;
}

function loop(guildId) {
  const state = guilds.get(guildId);
  if (!state) return Promise.resolve();
  return state.taskQueue.queue(() => { state.loop = true; });
}

function unloop(guildId) {
  const state = guilds.get(guildId);
  if (!state) return Promise.resolve();
  return state.taskQueue.queue(() => { state.loop = false; });
}

function toggleAutoplay(guildId, voiceChannel) {
  const state = getGuildState(guildId);
  return state.taskQueue.queue(async () => {
    state.autoplay = !state.autoplay;
    if (state.autoplay) maybeQueueAutoplay({ id: guildId, name: guildId }, state);
    return state.autoplay;
  });
}

function isPlaying(guildId) {
  return guilds.get(guildId)?.player?.state.status === AudioPlayerStatus.Playing;
}
function getQueue(guildId) { return guilds.get(guildId)?.queue || []; }
function getCurrent(guildId) { return guilds.get(guildId)?.currentlyPlaying || null; }

function formatDuration(seconds) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}
function formatNumber(num) {
  if (num === undefined || num === null) return 'N/A';
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
  return num.toString();
}

module.exports = {
  play, pause, resume, skip,
  stop: stopPlayback, stopPlayback,
  seekTo, setVolume,
  loop, unloop, isPlaying,
  getQueue, getCurrent, getGuildState, toggleAutoplay,
};
