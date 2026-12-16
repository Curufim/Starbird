// src/slashcommands/utility/ytdownload.js
const { SlashCommandBuilder } = require('discord.js');
const { search, downloadAudio, getVideoTitle } = require('../../utils/youtube');
const fs = require('fs');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:ytdownload');

function isURL(str) {
    try { new URL(str); return true; } catch { return false; }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ytdownload')
        .setDescription('Download a YouTube video as audio.')
        .addStringOption(option =>
            option.setName('query')
                .setDescription('YouTube URL or search term')
                .setRequired(true)
        ),

    async execute(interaction) {
        const query = interaction.options.getString('query');
        if (!query) {
            return interaction.reply({
                content: '❌ Please provide a YouTube URL or search term.',
                ephemeral: true,
            });
        }

        // Defer the reply to give us time to search and download
        await interaction.deferReply();

        let videoUrl;
        let videoTitle;
        let audioFilePath;

        // Initial status update
        await interaction.editReply({
            embeds: [{
                color: 0x27cbfe,
                title: '🔍 Searching…',
                description: `Looking for: \`${query}\``,
            }],
        });

        try {
            if (isURL(query)) {
                logger.info(`[${interaction.guild.name}] ytdownload direct URL: ${query}`);
                videoUrl = query;
                // Extract the title quickly
                try {
                    videoTitle = await getVideoTitle(videoUrl);
                } catch (err) {
                    logger.warn('Could not fetch video title, using fallback: ' + err.message);
                    videoTitle = 'Unknown Title';
                }
            } else {
                const result = await search(query);
                videoUrl = result.url;
                videoTitle = result.title;
            }

            // Update status to downloading
            await interaction.editReply({
                embeds: [{
                    color: 0x27cbfe,
                    title: '⬇️ Downloading audio…',
                    description: `Preparing: **${videoTitle}**`,
                }],
            });

            // Download the audio
            audioFilePath = await downloadAudio(videoUrl);
            logger.info(`[${interaction.guild.name}] Downloaded audio for "${videoTitle}" to ${audioFilePath}`);

            // Check file size (Discord limit for non‑Nitro bots is 10 MB)
            const stats = fs.statSync(audioFilePath);
            const maxSize = 10 * 1024 * 1024;
            if (stats.size > maxSize) {
                fs.unlink(audioFilePath, () => { });
                await interaction.editReply({
                    embeds: [{
                        color: 0xd3324d,
                        title: '❌ File Too Large',
                        description: `The audio file for **${videoTitle}** is larger than 10 MB and cannot be uploaded to Discord.`,
                    }],
                });
                return;
            }

            // Delete the thinking embed (clean up)
            await interaction.deleteReply().catch(() => { });

            // Send the audio file as a follow‑up message (public)
            const fileName = `${videoTitle.replace(/[\\/:"*?<>|]/g, '_')}.opus`;
            await interaction.followUp({
                content: `✅ Here is your audio for **${videoTitle}**`,
                files: [{ attachment: audioFilePath, name: fileName }],
            });
            logger.info(`[${interaction.guild.name}] Sent audio file for "${videoTitle}"`);

        } catch (error) {
            logger.error('ytdownload failed:', error);

            // Build a user‑friendly error message
            let errorMessage = error.message;
            if (error.message.includes('403') || error.message.includes('Forbidden')) {
                errorMessage = 'This video is not available for download (e.g. it may be region‑locked or age‑restricted).';
            } else if (error.code === 40005) {
                errorMessage = 'The downloaded file is too large to send via Discord (max 10 MB).';
            }

            await interaction.editReply({
                embeds: [{
                    color: 0xd3324d,
                    title: '❌ Download Failed',
                    description: errorMessage,
                }],
            }).catch(() => { });

        } finally {
            // Clean up the temporary file
            if (audioFilePath) {
                fs.unlink(audioFilePath, err => {
                    if (err) logger.warn(`Could not delete temp file: ${err.message}`);
                    else logger.info(`Deleted temp file: ${audioFilePath}`);
                });
            }
        }
    },
};