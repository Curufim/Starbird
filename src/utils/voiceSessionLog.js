const { createLogger } = require('./logger');
const logger = createLogger('VOICE');

function label(name, id) {
  return name ? `${JSON.stringify(String(name))} (${id})` : String(id);
}

// Console visibility for voice accounting: one line when a credited
// session is created, and one line at startup when an already-open
// session is picked up from Discord's current voice states.
function logVoiceSessionStart(session, {
  source = 'join',
  userName = null,
  guildName = null,
  channelName = null,
} = {}) {
  if (!session) return;
  logger.info(
    `Voice session started (${source}): ` +
    `user=${label(userName, session.userId)} ` +
    `guild=${label(guildName, session.guildId)} ` +
    `channel=${label(channelName, session.channelId)} ` +
    `session=${session.id} startedAt=${session.startedAt}`);
}

module.exports = { logVoiceSessionStart };
