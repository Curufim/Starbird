// src/slashcommands/music/lyrics.js
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getCurrent } = require('../../utils/musicManager');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:lyrics');

const GENIUS_TOKEN = process.env.GENIUS_TOKEN;
const GENIUS_API = 'https://api.genius.com';

// ---------- YouTube title cleaning ----------

/**
 * Remove common YouTube video metadata from a title.
 * Returns the cleaned "Artist - Title" string (or just the title if no dash).
 */
function cleanYoutubeTitle(title) {
  let cleaned = title;

  // Remove common suffixes in parentheses, brackets, or after " - " (case‑insensitive)
  const patterns = [
    /\s*\(.*?(official.*?video|lyrics|audio|hd|4k|remaster|version|edit|1080p|720p|2160p|live|performance).*?\)/gi,
    /\s*\[.*?(official.*?video|lyrics|audio|hd|4k|remaster|version|edit|1080p|720p|2160p|live|performance).*?\]/gi,
    /\s*-\s*(official.*?video|lyrics|audio|hd|4k|remaster|version|edit|1080p|720p|2160p|live|performance)/gi,
    /\b(official|video|lyrics|audio|hd|4k|remaster|version|edit|1080p|720p|2160p)\b/gi,
    /\s*\|.*$/g,   // remove "｜" pipe and everything after
    /\s*\/\//g,    // sometimes double slash
  ];

  for (const pattern of patterns) {
    cleaned = cleaned.replace(pattern, '');
  }

  // Remove multiple spaces, trim
  cleaned = cleaned.replace(/\s{2,}/g, ' ').trim();
  return cleaned;
}

/**
 * Generate multiple search queries for the given (possibly messy) video title.
 * Returns an array of strings, best attempt first.
 */
function generateQueries(fullTitle) {
  const queries = [];

  // 1. Clean the full title first
  let cleaned = cleanYoutubeTitle(fullTitle);
  if (cleaned.length > 3) queries.push(cleaned);

  // 2. Split by " - " (case‑sensitive to avoid matching hyphens inside names)
  const parts = cleaned.split(' - ');
  if (parts.length >= 2) {
    const artist = parts[0].trim();
    const song = parts.slice(1).join(' - ').trim(); // in case of "Artist - Title - extra"

    // 2a. Artist - Song
    if (artist && song) queries.push(`${artist} ${song}`);

    // 2b. Song - Artist (swap)
    if (artist && song) queries.push(`${song} ${artist}`);

    // 2c. Just the song part (if it's long enough)
    if (song && song.length > 3) queries.push(song);
  }

  // 3. If no dash found, try the whole cleaned string as a title-only search
  if (!parts[1] && cleaned.length > 3) {
    queries.push(cleaned); // already pushed in step 1, but safe to keep
  }

  // Remove duplicates
  return [...new Set(queries.filter(q => q.length > 3))];
}

// ---------- Genius scraping ----------

// Replace the extractLyrics function with this version

function extractLyrics(html) {
  // Strategy 1: data-lyrics-container="true" (modern layout)
  const containers = html.match(/<div[^>]*data-lyrics-container="true"[^>]*>([\s\S]*?)<\/div>/gi);
  if (containers) {
    let lyrics = containers
      .map(div => {
        // First replace <br> with newline
        let text = div.replace(/<br\s*\/?>/gi, '\n');
        // Then remove all remaining HTML tags but keep their inner text
        text = text.replace(/<[^>]+>/g, '');
        // Decode entities
        text = text.replace(/&amp;/g, '&')
                   .replace(/&lt;/g, '<')
                   .replace(/&gt;/g, '>')
                   .replace(/&quot;/g, '"')
                   .replace(/&#x27;/g, "'");
        return text;
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (lyrics) return lyrics;
  }

  // Strategy 2: old <div class="lyrics">
  const oldMatch = html.match(/<div class="lyrics">([\s\S]*?)<\/div>/);
  if (oldMatch) {
    let text = oldMatch[1].replace(/<br\s*\/?>/gi, '\n');
    text = text.replace(/<[^>]+>/g, '');
    text = text.replace(/&amp;/g, '&')
               .replace(/&lt;/g, '<')
               .replace(/&gt;/g, '>')
               .replace(/&quot;/g, '"')
               .replace(/&#x27;/g, "'");
    text = text.trim();
    if (text) return text;
  }

  // Strategy 3: Lyrics__Container class
  const classMatch = html.match(/<div[^>]*class="[^"]*Lyrics__Container[^"]*"[^>]*>([\s\S]*?)<\/div>/gi);
  if (classMatch) {
    let text = classMatch
      .map(div => {
        let t = div.replace(/<br\s*\/?>/gi, '\n');
        t = t.replace(/<[^>]+>/g, '');
        t = t.replace(/&amp;/g, '&')
             .replace(/&lt;/g, '<')
             .replace(/&gt;/g, '>')
             .replace(/&quot;/g, '"')
             .replace(/&#x27;/g, "'");
        return t;
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text) return text;
  }

  return null;
}

/**
 * Fetch lyrics from Genius by trying multiple search queries.
 * Returns the first successful lyrics string, or null.
 */
async function fetchLyrics(queries) {
  if (!GENIUS_TOKEN) {
    logger.warn('GENIUS_TOKEN not set – lyrics command disabled.');
    return null;
  }

  for (const query of queries) {
    logger.info(`Searching Genius for: "${query}"`);
    const searchUrl = `${GENIUS_API}/search?q=${encodeURIComponent(query)}`;

    try {
      const searchResp = await fetch(searchUrl, {
        headers: { Authorization: `Bearer ${GENIUS_TOKEN}` },
      });
      if (!searchResp.ok) {
        logger.warn(`Genius search failed (${searchResp.status}) for "${query}"`);
        continue;
      }

      const searchData = await searchResp.json();
      const hits = searchData.response?.hits;
      if (!hits?.length) {
        logger.warn(`No Genius hits for "${query}"`);
        continue;
      }

      const songUrl = hits[0].result.url;
      logger.info(`Trying Genius URL: ${songUrl}`);

      const lyricsResp = await fetch(songUrl);
      const html = await lyricsResp.text();
      const lyrics = extractLyrics(html);

      if (lyrics) {
        logger.info(`Found lyrics for "${query}" (${lyrics.length} chars)`);
        return lyrics;
      }
    } catch (err) {
      logger.error(`Fetch error for "${query}": ${err.message}`);
      // Continue to next query
    }
  }

  return null;
}

// ---------- Slash command ----------

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lyrics')
    .setDescription('Get the lyrics of the currently playing song (via Genius).'),

  async execute(interaction) {
    const currentVideo = getCurrent(interaction.guild.id);
    if (!currentVideo) {
      return interaction.reply({
        content: '❌ No song is playing.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const fullTitle = currentVideo.title;
    if (!fullTitle) {
      return interaction.reply({
        content: '❌ Cannot detect the current song title.',
        flags: [MessageFlags.Ephemeral],
      });
    }

    await interaction.deferReply();

    // Generate all possible search queries
    const queries = generateQueries(fullTitle);
    logger.info(`Queries generated: [${queries.join(' | ')}]`);

    // Try to fetch lyrics
    const lyrics = await fetchLyrics(queries);
    if (!lyrics) {
      return interaction.editReply('❌ Could not find lyrics for this song.');
    }

    // Split into chunks of 4000 characters for Discord embed limit
    const chunks = lyrics.match(/[\s\S]{1,4000}/g) || [lyrics];
    const embeds = chunks.map((chunk, i) => ({
      color: 0x27cbfe,
      title: `🎵 ${fullTitle}`,
      description: chunk,
      footer: i === chunks.length - 1 ? undefined : { text: '... continued' },
    }));

    await interaction.editReply({ embeds: [embeds[0]] });
    for (let i = 1; i < embeds.length; i++) {
      await interaction.followUp({ embeds: [embeds[i]] });
    }

    logger.info(`Lyrics displayed for "${fullTitle}" in ${interaction.guild.name}`);
  },
};