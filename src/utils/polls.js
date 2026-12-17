// Polls with ledger: polls + poll_votes tables. One vote per user,
// changeable until close. Scheduled close is checked at startup and
// periodically, so downtime closes late rather than never.
const { ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');
const { db } = require('./db');
const { createLogger } = require('./logger');
const logger = createLogger('POLLS');

const MAX_OPTIONS = 5;

function createPoll({ guildId, channelId, creatorId, question, options, durationHours, anonymous }) {
  const now = new Date();
  const closesAt = new Date(now.getTime() + durationHours * 3600_000);
  const info = db.prepare(`
    INSERT INTO polls (guild_id, channel_id, message_id, creator_id, question, options, anonymous, created_at, closes_at, status)
    VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'open')`)
    .run(guildId, channelId, creatorId, question, JSON.stringify(options), anonymous ? 1 : 0,
      now.toISOString(), closesAt.toISOString());
  return getPoll(Number(info.lastInsertRowid));
}

function getPoll(id) {
  const row = db.prepare('SELECT * FROM polls WHERE id = ?').get(id);
  if (!row) return null;
  return { ...row, options: JSON.parse(row.options), anonymous: !!row.anonymous };
}

function setPollMessage(id, messageId) {
  db.prepare('UPDATE polls SET message_id = ? WHERE id = ?').run(messageId, id);
}

// Returns 'voted' | 'changed' | 'closed' | 'invalid'
function castVote(pollId, userId, optionIndex) {
  const poll = getPoll(pollId);
  if (!poll || poll.status !== 'open') return 'closed';
  if (Date.now() >= Date.parse(poll.closes_at)) return 'closed';
  if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= poll.options.length) return 'invalid';
  const existing = db.prepare('SELECT option_index FROM poll_votes WHERE poll_id = ? AND user_id = ?').get(pollId, userId);
  db.prepare(`
    INSERT INTO poll_votes (poll_id, user_id, option_index, voted_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index, voted_at = excluded.voted_at`)
    .run(pollId, userId, optionIndex, new Date().toISOString());
  return existing ? 'changed' : 'voted';
}

function pollResults(pollId) {
  const poll = getPoll(pollId);
  if (!poll) return null;
  const votes = db.prepare('SELECT user_id, option_index FROM poll_votes WHERE poll_id = ? ORDER BY voted_at').all(pollId);
  const tallies = poll.options.map((label, i) => ({
    label,
    count: votes.filter(v => v.option_index === i).length,
    voters: votes.filter(v => v.option_index === i).map(v => v.user_id),
  }));
  return { poll, tallies, total: votes.length };
}

function resultsEmbed(pollId, { final = false } = {}) {
  const { poll, tallies, total } = pollResults(pollId);
  const lines = tallies.map((t, i) => {
    const pct = total ? Math.round((t.count / total) * 100) : 0;
    const bar = '█'.repeat(Math.round(pct / 5)).padEnd(20, '░');
    let line = `**${i + 1}. ${t.label}**\n${bar} ${t.count} vote(s) · ${pct}%`;
    if (!poll.anonymous && t.voters.length) {
      line += `\n${t.voters.map(id => `<@${id}>`).join(' ')}`;
    }
    return line;
  });
  return {
    color: 0x27cbfe,
    title: `📊 ${poll.question}`,
    description: lines.join('\n\n'),
    footer: {
      text: `Poll #${poll.id} · ${total} vote(s) · ${poll.anonymous ? 'anonymous' : 'public votes'} · ` +
        (final || poll.status === 'closed' ? 'closed' : `closes <t:${Math.floor(Date.parse(poll.closes_at) / 1000)}:R>`),
    },
    timestamp: new Date().toISOString(),
  };
}

function pollButtons(poll) {
  const row = new ActionRowBuilder();
  poll.options.forEach((label, i) => {
    row.addComponents(new ButtonBuilder()
      .setCustomId(`poll_vote_${poll.id}_${i}`)
      .setLabel(label.slice(0, 80))
      .setStyle(ButtonStyle.Primary));
  });
  return [row];
}

// Close one poll: mark closed in ledger first (idempotent), then edit the
// original message to final results without buttons and post a results note.
async function closePoll(client, pollId, reason = 'scheduled') {
  const info = db.prepare(
    "UPDATE polls SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'")
    .run(new Date().toISOString(), pollId);
  if (info.changes === 0) return false; // already closed
  const poll = getPoll(pollId);
  logger.info(`Poll #${pollId} closed (${reason}) in guild ${poll.guild_id}`);
  try {
    const guild = client.guilds.cache.get(poll.guild_id);
    const channel = guild?.channels.cache.get(poll.channel_id);
    if (channel) {
      if (poll.message_id) {
        const msg = await channel.messages.fetch(poll.message_id).catch(() => null);
        if (msg) await msg.edit({ embeds: [resultsEmbed(pollId, { final: true })], components: [] }).catch(() => null);
      }
      await channel.send({ content: `📊 Poll #${pollId} closed. Final results:`, embeds: [resultsEmbed(pollId, { final: true })] });
    }
  } catch (err) {
    logger.error(`Poll #${pollId} close notification failed: ${err.message}`);
  }
  return true;
}

// Ledger check: close every open poll past its deadline. Runs at startup
// and every minute; downtime only delays closing.
async function checkPolls(client) {
  const due = db.prepare(
    "SELECT id FROM polls WHERE status = 'open' AND closes_at <= ?")
    .all(new Date().toISOString());
  for (const row of due) await closePoll(client, row.id, 'scheduled');
  return due.length;
}

module.exports = { MAX_OPTIONS, createPoll, getPoll, setPollMessage, castVote, pollResults, resultsEmbed, pollButtons, closePoll, checkPolls };
