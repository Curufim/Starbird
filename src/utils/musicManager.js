// src/utils/musicManager.js
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
} = require('@discordjs/voice');
const fs = require('fs');
const { search, downloadAudio, getPlaylistVideos, getMixPlaylist } = require('./youtube');
const { createLogger } = require('./logger');
const { incrementEntry } = require('./database');
const { logEvent } = require('./analytics');
const logger = createLogger('MUSIC_MANAGER');

// ---------- Simple promise‑based task queue ----------
class TaskQueue {
  constructor() {
    this.lastTask = Promise.resolve();
  }

  queue(fn) {
    const task = this.lastTask.then(() => fn());
    this.lastTask = task.catch(() => {}); // keep queue alive after errors
    return task;
  }
}

// ---------- Guild state ----------
const guilds = new Map();

function getGuildState(guildId) {
  if (!guilds.has(guildId)) {
    guilds.set(guildId, {
      queue: [],
      player: null,
      connection: null,
      nowPlayingMessage: null,   // we'll delete this and send new ones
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
    });
  }
  return guilds.get(guildId);
}

function deleteGuildState(guildId) {
  const state = guilds.get(guildId);
  if (state) {
    clearTimeout(state.leaveTimeout);
    if (state.connection) state.connection.destroy();
    guilds.delete(guildId);
  }
}

// ---------- Internal playback functions ----------

async function _play(guild, voiceChannel, textChannel, query, member) {
  const state = getGuildState(guild.id);
  state.textChannel = textChannel;

  // --- Handle voice channel mobility ---
  const botCurrentVoice = state.connection?.state.status !== 'destroyed'
    ? state.voiceChannel
    : null;

  // If bot is connected and the user is in a different channel, move now
  if (botCurrentVoice && botCurrentVoice.id !== voiceChannel.id) {
    logger.info(`[${guild.name}] Moving from ${botCurrentVoice.name} to ${voiceChannel.name}`);

    // Destroy old connection
    if (state.connection) state.connection.destroy();
    state.connection = null;

    // Immediately join the new channel
    state.connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });
    logger.info(`[${guild.name}] Reconnected to ${voiceChannel.name}`);

    // Update stored voice channel
    state.voiceChannel = voiceChannel;
  } else if (!botCurrentVoice) {
    // Bot not connected yet – just store the voice channel; connection will be created in _playNext
    state.voiceChannel = voiceChannel;
  }

  if (state.leaveTimeout) {
    clearTimeout(state.leaveTimeout);
    state.leaveTimeout = null;
  }

  const isPlaylist = query.includes('list=') || query.includes('playlist?list=');
  let videos = [];

  if (isPlaylist) {
    videos = await getPlaylistVideos(query);
    if (videos.length === 0) throw new Error('Playlist is empty.');
    videos.forEach(v => v.requestedBy = member.id);
  } else {
    const video = await search(query);
    video.requestedBy = member.id;
    videos.push(video);
  }

  state.queue.push(...videos);
  for (const v of videos) {
    logEvent('music_request', { guildId: guild.id, userId: member.id,
      meta: { title: v.title || null, artist: v.author || v.artist || null, source: isPlaylist ? 'playlist' : 'search' } });
  }
  logger.info(`[${guild.name}] Added ${videos.length} tracks.`);

  if (!state.player || state.player.state.status === AudioPlayerStatus.Idle) {
    await _playNext(guild, voiceChannel);
  }

  return videos.length;
}

async function _playNext(guild, voiceChannel) {
  const state = getGuildState(guild.id);
  if (!state.textChannel) return;

  // If queue empty and not looping → start idle timer
  if (state.queue.length === 0 && !state.loop) {
    if (state.connection && state.connection.state.status !== 'destroyed') {
      state.leaveTimeout = setTimeout(() => {
        state.taskQueue.queue(async () => {
          deleteGuildState(guild.id);
          state.textChannel?.send('🎵 Idle timeout reached – left the voice channel.');
        });
      }, 10 * 60 * 1000);
    }
    return;
  }

  const video = state.queue.shift();
  state.currentlyPlaying = video;

  // Ensure voice connection
  if (!state.connection || state.connection.state.status === 'disconnected') {
    state.connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });
    logger.info(`[${guild.name}] Joined voice channel ${voiceChannel.name}`);
  }

  // Stop any existing player
  if (state.player) state.player.stop();
  state.player = createAudioPlayer();

  let audioFile = null;
  try {
    if (video.audioFile) {
      audioFile = video.audioFile;
      video.audioFile = null;
      logger.info(`[${guild.name}] Using pre‑fetched audio for "${video.title}"`);
    } else {
      audioFile = await downloadAudio(video.url);
    }
  } catch (err) {
    state.textChannel.send(`❌ Failed to download **${video.title}**. Skipping.`);
    return _playNext(guild, voiceChannel);
  }

  const resource = createAudioResource(audioFile, {
    inlineVolume: true,
  });
  if (state.volume !== undefined) {
    resource.volume.setVolume(state.volume);
  }
  state.player.play(resource);
  state.connection.subscribe(state.player);
  state.paused = false;

  // --- Delete old now‑playing message and send a new one ---
  if (state.nowPlayingMessage) {
    await state.nowPlayingMessage.delete().catch(() => {});
    state.nowPlayingMessage = null;
  }

  // Build the new embed with all required fields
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

  state.nowPlayingMessage = await state.textChannel.send({ embeds: [embed] });

  // ---- Pre‑fetch next track (normal queue) ----
  const nextVideo = state.queue[0];
  if (nextVideo && !nextVideo.audioFile) {
    logger.info(`[${guild.name}] Pre‑fetching next track: "${nextVideo.title}"`);
    downloadAudio(nextVideo.url)
      .then(filePath => {
        nextVideo.audioFile = filePath;
        logger.info(`[${guild.name}] Pre‑fetch complete for "${nextVideo.title}"`);
      })
      .catch(err => logger.warn(`[${guild.name}] Pre‑fetch failed: ${err.message}`));
  }

  // ---- Autoplay via YouTube Mix ----
  if (state.autoplay && state.queue.length === 0 && state.currentlyPlaying) {
    const current = state.currentlyPlaying;
    logger.info(`[${guild.name}] Autoplay fetching Mix for "${current.title}"`);

    getMixPlaylist(current.url)
      .then(mixVideos => {
        if (mixVideos.length === 0) return;
        const video = mixVideos[Math.floor(Math.random() * mixVideos.length)];
        video.requestedBy = current.requestedBy;
        downloadAudio(video.url)
          .then(filePath => {
            video.audioFile = filePath;
            state.queue.push(video);
            logger.info(`[${guild.name}] Autoplay queued: "${video.title}"`);
          })
          .catch(err => {
            logger.warn(`[${guild.name}] Autoplay download failed: ${err.message}`);
            state.queue.push(video);
          });
      })
      .catch(err => logger.error(`[${guild.name}] Autoplay Mix fetch failed:`, err));
  }

  // ---- Idle / error / disconnection handlers ----
  const cleanupFile = (file) => {
    if (!file) return;
    setTimeout(() => {
      fs.unlink(file, err => {
        if (err) {
          logger.warn(`Could not delete temp file (will retry): ${err.message}`);
          setTimeout(() => fs.unlink(file, err2 => {
            if (err2) logger.warn(`Failed to delete temp file after retry: ${err2.message}`);
            else logger.info(`Deleted temp file (retry): ${file}`);
          }), 1000);
        } else {
          logger.info(`Deleted temp file: ${file}`);
        }
      });
    }, 1000);
  };

  // Idle event → queue a task to handle song end
  state.player.on(AudioPlayerStatus.Idle, () => {
    state.taskQueue.queue(() => _handleIdle(guild, voiceChannel, audioFile, video));
  });

  // Player error
  state.player.on('error', err => {
    logger.error(`Player error:`, err);
    cleanupFile(audioFile);
    state.textChannel.send(`❌ Playback error on **${video.title}**. Skipping.`);
    state.taskQueue.queue(() => _handleIdle(guild, voiceChannel, audioFile, video));
  });

  // Connection state changes
  state.connection.on('stateChange', (oldState, newState) => {
    if (newState.status === 'disconnected') {
      if (state.player) state.player.stop();
      state.taskQueue.queue(() => deleteGuildState(guild.id));
    }
  });
}

/**
 * Handle the end of a song: cleanup, increment music time, loop, play next.
 */
async function _handleIdle(guild, voiceChannel, audioFile, video) {
  const state = getGuildState(guild.id);

  // Delayed cleanup
  if (audioFile) {
    setTimeout(() => {
      fs.unlink(audioFile, err => {
        if (err) {
          logger.warn(`Could not delete temp file (will retry): ${err.message}`);
          setTimeout(() => fs.unlink(audioFile, err2 => {
            if (err2) logger.warn(`Failed to delete temp file after retry: ${err2.message}`);
          }), 1000);
        } else {
          logger.info(`Deleted temp file: ${audioFile}`);
        }
      });
    }, 1000);
  }

  // Count music time
  if (state.currentlyPlaying?.duration) {
    const durationMs = state.currentlyPlaying.duration * 1000;
    if (!state.skipRequested) {
      try {
        incrementEntry(`music_${guild.id}`, guild.id, 'server', durationMs);
      } catch (err) { logger.error('Failed to increment music time:', err); }
    }
    logEvent('music_played', { guildId: guild.id, userId: state.currentlyPlaying.requestedBy || null,
      value: state.skipRequested ? 0 : durationMs,
      meta: { title: state.currentlyPlaying.title || null,
              artist: state.currentlyPlaying.author || state.currentlyPlaying.artist || null,
              skipped: !!state.skipRequested } });
  }
  state.skipRequested = false;

  // Loop
  if (state.loop && state.currentlyPlaying) {
    state.queue.unshift(state.currentlyPlaying);
  }

  // Continue playing or start idle timeout
  if (state.connection && state.connection.state.status !== 'destroyed') {
    if (state.queue.length > 0 || state.loop) {
      await _playNext(guild, voiceChannel);
    } else {
      state.leaveTimeout = setTimeout(() => {
        state.taskQueue.queue(() => {
          deleteGuildState(guild.id);
          state.textChannel?.send('🎵 Idle timeout reached – left the voice channel.');
        });
      }, 10 * 60 * 1000);
    }
  }
}

// ---------- Autoplay toggle (queued) ----------

async function _toggleAutoplay(guildId, voiceChannel) {
  const state = getGuildState(guildId);
  state.autoplay = !state.autoplay;

  if (state.autoplay && state.currentlyPlaying && state.queue.length === 0) {
    await _triggerAutoplayOn({ id: guildId }, voiceChannel);
  }

  return state.autoplay;
}

async function _triggerAutoplayOn(guild, voiceChannel) {
  const state = getGuildState(guild.id);
  if (!state.currentlyPlaying || state.queue.length > 0) return;

  const current = state.currentlyPlaying;
  logger.info(`[${guild.name}] Autoplay ON – fetching Mix for "${current.title}"`);

  try {
    const mixVideos = await getMixPlaylist(current.url);
    if (mixVideos.length === 0) throw new Error('Mix playlist empty.');
    const video = mixVideos[Math.floor(Math.random() * mixVideos.length)];
    video.requestedBy = current.requestedBy;
    const filePath = await downloadAudio(video.url);
    video.audioFile = filePath;
    state.queue.push(video);
    logger.info(`[${guild.name}] Autoplay queued: "${video.title}"`);
  } catch (err) {
    logger.error(`[${guild.name}] Autoplay pre‑fetch failed:`, err);
  }
}

// ---------- Public API (all queued) ----------

function play(guild, voiceChannel, textChannel, query, member) {
  const state = getGuildState(guild.id);
  return state.taskQueue.queue(() => _play(guild, voiceChannel, textChannel, query, member));
}

function skip(guild) {
  const state = getGuildState(guild.id);
  return state.taskQueue.queue(() => {
    if (!state?.player) return;
    state.skipRequested = true;
    state.player.stop();
  });
}

function pause(guildId) {
  const state = guilds.get(guildId);
  return state.taskQueue.queue(() => {
    if (!state?.player) return;
    state.player.pause();
    state.paused = true;
  });
}

function resume(guildId) {
  const state = guilds.get(guildId);
  return state.taskQueue.queue(() => {
    if (!state?.player) return;
    state.player.unpause();
    state.paused = false;
  });
}

function stopPlayback(guildId) {
  const state = guilds.get(guildId);
  return state.taskQueue.queue(async () => {
    if (!state) return;
    for (const video of state.queue) {
      if (video.audioFile) {
        fs.unlink(video.audioFile, () => {});
        video.audioFile = null;
      }
    }
    state.queue = [];
    if (state.player) state.player.stop();
    if (state.leaveTimeout) clearTimeout(state.leaveTimeout);
    state.currentlyPlaying = null;
  });
}

function loop(guildId) {
  const state = guilds.get(guildId);
  return state.taskQueue.queue(() => {
    if (!state) return;
    state.loop = true;
  });
}

function unloop(guildId) {
  const state = guilds.get(guildId);
  return state.taskQueue.queue(() => {
    if (!state) return;
    state.loop = false;
  });
}

function toggleAutoplay(guildId, voiceChannel) {
  const state = getGuildState(guildId);
  return state.taskQueue.queue(() => _toggleAutoplay(guildId, voiceChannel));
}

// ---------- Read‑only helpers ----------

function isPlaying(guildId) {
  const state = guilds.get(guildId);
  return state?.player?.state.status === AudioPlayerStatus.Playing;
}

function getQueue(guildId) {
  return guilds.get(guildId)?.queue || [];
}

function getCurrent(guildId) {
  return guilds.get(guildId)?.currentlyPlaying || null;
}

// ---------- Formatting helpers ----------

function formatDuration(seconds) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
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
  play,
  pause,
  resume,
  skip,
  stop: stopPlayback,
  stopPlayback,
  loop,
  unloop,
  isPlaying,
  getQueue,
  getCurrent,
  getGuildState,
  toggleAutoplay,
};