const { makeChannelSetting } = require('../../utils/channelSetting');
module.exports = makeChannelSetting({
  name: 'setinvitelogchannel', label: 'Invite log', key: 'inviteLogChannel',
  description: 'Set the invite log channel.',
});
