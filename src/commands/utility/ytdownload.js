// src/commands/utility/ytdownload.js
const { search, downloadAudio } = require('../../utils/youtube');
const fs = require('fs');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:ytdownload');

function isURL(str) {
  try { new URL(str); return true; } catch { return false; }
}

module.exports = {
  name: 'ytdownload',
  description: 'Download a YouTube video as audio. Usage: !ytdownload <URL or search>',
  async execute(message, args) {
    const query = args.join(' ');
    if (!query) {
      return message.channel.send('❌ Please provide a YouTube URL or search term.');
    }

    // Send temporary status message
    const statusMsg = await message.channel.send({
      embeds: [{
        color: 0x27cbfe,
        title: '🔍 Searching…',
        description: `Looking for: \`${query}\``,
      }],
    });

    let videoUrl;
    let videoTitle;
    let audioFilePath;

    try {
      if (isURL(query)) {
        logger.info(`[${message.guild.name}] ytdownload direct URL: ${query}`);
        videoUrl = query;
        // We can get the title from yt-dlp quickly? But we already have a search function.
        // To avoid extra API call, we'll just call search on the URL itself? That won't work.
        // Instead, we'll let downloadAudio fail first? Actually we can use the search function on the URL.
        // But search expects a query, not a URL. We can use yt-dlp to extract info.
        // Simpler: we'll download first, then if it's 403, we'll catch it.
        // We can get the title from the URL by running a quick `--get-title` with yt-dlp, but that's extra complexity.
        // For now we'll keep videoTitle as 'Unknown Title', but we could later improve.
        videoTitle = 'Unknown Title';
      } else {
        const result = await search(query);
        videoUrl = result.url;
        videoTitle = result.title;
      }

      // Update status to downloading
      await statusMsg.edit({
        embeds: [{
          color: 0x27cbfe,
          title: '⬇️ Downloading audio…',
          description: `Preparing: **${videoTitle}**`,
        }],
      });

      // Download the audio
      audioFilePath = await downloadAudio(videoUrl);
      logger.info(`[${message.guild.name}] Downloaded audio for "${videoTitle}" to ${audioFilePath}`);

      // Check file size before sending (Discord limit is 10 MB for non‑Nitro bots)
      const stats = fs.statSync(audioFilePath);
      const maxSize = 10 * 1024 * 1024; // 10 MB in bytes
      if (stats.size > maxSize) {
        // File too large – remove the file and show a clean error
        fs.unlink(audioFilePath, () => {});
        await statusMsg.edit({
          embeds: [{
            color: 0xd3324d,
            title: '❌ File Too Large',
            description: `The audio file for **${videoTitle}** is larger than 10 MB and cannot be uploaded to Discord.`,
          }],
        });
        return;
      }

      // Delete the status message
      await statusMsg.delete().catch(() => {});

      // Send the audio file as a reply
      const fileName = `${videoTitle.replace(/[\\/:"*?<>|]/g, '_')}.opus`;
      await message.channel.send({
        content: `✅ Here is your audio for **${videoTitle}**`,
        files: [{ attachment: audioFilePath, name: fileName }],
      });
      logger.info(`[${message.guild.name}] Sent audio file for "${videoTitle}"`);

    } catch (error) {
      logger.error('ytdownload failed:', error);

      // Detect specific errors
      let errorMessage = error.message;
      if (error.message.includes('403') || error.message.includes('Forbidden')) {
        errorMessage = 'This video is not available for download (e.g. it may be region‑locked or age‑restricted).';
      } else if (error.code === 40005) {
        errorMessage = 'The downloaded file is too large to send via Discord (max 10 MB).';
      }

      await statusMsg.edit({
        embeds: [{
          color: 0xd3324d,
          title: '❌ Download Failed',
          description: errorMessage,
        }],
      }).catch(() => {});
    } finally {
      // Clean up the temporary file (if it still exists)
      if (audioFilePath) {
        fs.unlink(audioFilePath, err => {
          if (err) logger.warn(`Could not delete temp file: ${err.message}`);
          else logger.info(`Deleted temp file: ${audioFilePath}`);
        });
      }
    }
  },
};