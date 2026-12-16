const { exportDatabaseJson, exportConfigJson } = require('../../utils/db');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('COMMAND:backup');

module.exports = {
    name: 'backup',
    description: 'Manually send a backup of the database and config files.',
    requiredPermissions: ['ManageGuild'],
    async execute(message, args) {
        const files = [
            { attachment: Buffer.from(JSON.stringify(exportDatabaseJson(), null, 2)), name: 'database.json' },
            { attachment: Buffer.from(JSON.stringify(exportConfigJson(), null, 2)), name: 'config.json' },
        ];

        try {
            await message.reply({
                content: '<:package:1508838121482096670> Here are the current backup files:',
                files: files,
            });
            logger.info(`Manual backup sent by ${message.author.tag} in ${message.guild.name}`);
        } catch (error) {
            logger.error('Backup command failed:', error);
            await message.reply('❌ Failed to send backup.');
        }
    },
};