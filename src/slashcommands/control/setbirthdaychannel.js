const { makeChannelSetting } = require('../../utils/channelSetting');
module.exports = makeChannelSetting({
  name: 'setbirthdaychannel', label: 'Birthday', key: 'birthdayChannel',
  description: 'Set the birthday announcement channel.',
});
