// src/utils/youtube.js
const { execFile } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { createLogger } = require('./logger');
const logger = createLogger('YTDLP');

const YTDLP_EXE = path.join(__dirname, '..', '..', 'node_modules', 'youtube-dl-exec', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

/**
 * Search YouTube for a single video.
 * @param {string} query - search term
 * @returns {Promise<object>} video info { title, url, duration, thumbnail, likes, views }
 */
function search(query) {
  return new Promise((resolve, reject) => {
    const args = [
      `ytsearch1:${query}`,
      '--dump-json',
      '--quiet',
      '--no-warnings',
      '--default-search', 'ytsearch',
    ];
    execFile(YTDLP_EXE, args, {
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout) => {
      if (err) return reject(new Error(err.message));
      try {
        const video = JSON.parse(stdout.trim());
        resolve({
          title: video.title,
          url: video.webpage_url,
          duration: video.duration,
          thumbnail: video.thumbnail,
          likes: video.like_count,
          views: video.view_count,
          channel: video.uploader,
        });
      } catch (e) {
        reject(new Error('Failed to parse search result'));
      }
    });
  });
}

/**
 * Download best audio from a YouTube video to a temporary file.
 * @param {string} videoUrl
 * @returns {Promise<string>} path to the downloaded .opus file
 */
function downloadAudio(videoUrl) {
  return new Promise((resolve, reject) => {
    const tempFile = path.join(os.tmpdir(), `ytdlp-${Date.now()}.opus`);
    logger.info(`Downloading audio to: ${tempFile}`);

    const args = [
      '--quiet',
      '--no-warnings',
      '-f', 'bestaudio',
      '--audio-format', 'opus',
      '-o', tempFile,
      videoUrl,
    ];

    execFile(YTDLP_EXE, args, {
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    }, (err) => {
      if (err) {
        fs.unlink(tempFile, () => { });
        return reject(new Error('Failed to download audio: ' + err.message));
      }
      fs.stat(tempFile, (statErr, stats) => {
        if (statErr || stats.size === 0) {
          fs.unlink(tempFile, () => { });
          return reject(new Error('Downloaded file is empty or missing'));
        }
        resolve(tempFile);
      });
    });
  });
}

/**
 * Get all videos from a YouTube playlist (flat, no download).
 * @param {string} playlistUrl
 * @returns {Promise<Array>} array of { title, url, duration }
 */
function getPlaylistVideos(playlistUrl) {
  return new Promise((resolve, reject) => {
    const args = [
      '--flat-playlist',
      '--dump-json',
      '--quiet',
      '--no-warnings',
      playlistUrl,
    ];
    execFile(YTDLP_EXE, args, {
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout) => {
      if (err) return reject(new Error('Failed to fetch playlist: ' + err.message));
      const lines = stdout.trim().split('\n');
      const videos = [];
      for (const line of lines) {
        try {
          const data = JSON.parse(line);
          videos.push({
            title: data.title,
            url: data.url || data.webpage_url || `https://www.youtube.com/watch?v=${data.id}`,
            duration: data.duration,
            channel: data.uploader,   // ← add this
          });
        } catch (e) {
          // skip invalid lines
        }
      }
      resolve(videos);
    });
  });
}

/**
 * Fetch the YouTube Mix playlist for a video.
 * Returns all songs from the Mix, excluding the seed video itself.
 * @param {string} videoUrl - the seed video URL
 * @returns {Promise<Array>} array of { title, url, duration, thumbnail }
 */
function getMixPlaylist(videoUrl) {
  return new Promise((resolve, reject) => {
    const videoIdMatch = videoUrl.match(/(?:v=|\/)([a-zA-Z0-9_-]{11})/);
    if (!videoIdMatch) return reject(new Error('Could not extract video ID from URL.'));
    const videoId = videoIdMatch[1];
    const mixUrl = `https://www.youtube.com/watch?v=${videoId}&list=RD${videoId}`;

    const args = [
      '--flat-playlist',
      '--dump-json',
      '--quiet',
      '--no-warnings',
      mixUrl,
    ];
    execFile(YTDLP_EXE, args, {
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout) => {
      if (err) return reject(new Error('Failed to fetch Mix playlist: ' + err.message));
      const lines = stdout.trim().split('\n');
      const videos = [];
      for (const line of lines) {
        try {
          const data = JSON.parse(line);
          // Exclude the seed video
          if (data.id === videoId) continue;
          videos.push({
            title: data.title,
            url: data.url || data.webpage_url || `https://www.youtube.com/watch?v=${data.id}`,
            duration: data.duration,
            thumbnail: data.thumbnail,
            channel: data.uploader,
          });
        } catch (e) {
          // skip invalid lines
        }
      }
      resolve(videos);
    });
  });
}

function downloadAudioFromTimestamp(videoUrl, startSeconds) {
  return new Promise((resolve, reject) => {
    const tempFile = path.join(os.tmpdir(), `ytdlp-seek-${Date.now()}.opus`);
    const end = startSeconds + 10; // download a 10‑second segment to start quickly, but you can increase
    const section = `*${startSeconds}-${end}`;
    logger.info(`Downloading audio segment ${section} for seek`);
    const args = [
      '--quiet',
      '--no-warnings',
      '-f', 'bestaudio',
      '--audio-format', 'opus',
      '--force-keyframes-at-cuts',
      '--download-sections', section,
      '-o', tempFile,
      videoUrl,
    ];
    execFile(YTDLP_EXE, args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true }, (err) => {
      if (err) {
        fs.unlink(tempFile, () => { });
        return reject(new Error('Failed to download audio segment: ' + err.message));
      }
      fs.stat(tempFile, (statErr, stats) => {
        if (statErr || stats.size === 0) {
          fs.unlink(tempFile, () => { });
          return reject(new Error('Downloaded segment is empty'));
        }
        resolve(tempFile);
      });
    });
  });
}

/**
 * Get the title of a YouTube video by URL.
 * @param {string} videoUrl
 * @returns {Promise<string>} video title
 */
function getVideoTitle(videoUrl) {
  return new Promise((resolve, reject) => {
    const args = [
      '--get-title',
      '--quiet',
      '--no-warnings',
      videoUrl,
    ];
    execFile(YTDLP_EXE, args, {
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    }, (err, stdout) => {
      if (err) return reject(new Error('Failed to get title: ' + err.message));
      const title = stdout.trim();
      resolve(title || 'Unknown Title');
    });
  });
}

module.exports = {
  search,
  downloadAudio,
  getPlaylistVideos,
  getMixPlaylist,
  downloadAudioFromTimestamp,
  getVideoTitle,
};