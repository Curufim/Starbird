const { makeChannelSetting } = require('../../utils/channelSetting');
module.exports = makeChannelSetting({
  name: 'setwelcomechannel', label: 'Welcome', key: 'welcomeChannel',
  description: 'Set the welcome/goodbye channel.',
});
