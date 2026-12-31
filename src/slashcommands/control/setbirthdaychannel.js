const { makeChannelSetting } = require('../../utils/channelSetting');
const { checkBirthdays } = require('../../utils/birthdayChecker');
module.exports = makeChannelSetting({
  name: 'setbirthdaychannel', label: 'Birthday', key: 'birthdayChannel',
  description: 'Set the birthday announcement channel.',
  // Daily hybrid: a newly set channel may already have a due birthday.
  onSet: interaction => checkBirthdays(interaction.client),
});
