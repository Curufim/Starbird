const { makeChannelSetting } = require('../../utils/channelSetting');
module.exports = makeChannelSetting({
  name: 'setvoicelogchannel', label: 'Voice log', key: 'voiceLogChannel',
  description: 'Set the voice activity log channel.',
});
