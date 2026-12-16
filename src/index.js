// src/index.js
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
// Route the gateway WebSocket through the egress proxy when one is configured
// (the host network requires it; discord.js does not expose a ws agent option).
if (process.env.https_proxy || process.env.HTTPS_PROXY) {
  const wsModule = require('ws');
  const { HttpsProxyAgent } = require('https-proxy-agent');
  const agent = new HttpsProxyAgent(process.env.https_proxy || process.env.HTTPS_PROXY);
  class ProxiedWebSocket extends wsModule.WebSocket {
    constructor(url, protocols, options) {
      super(url, protocols, { ...options, agent });
    }
  }
  wsModule.WebSocket = ProxiedWebSocket;
  globalThis.WebSocket = ProxiedWebSocket;
}
const { Client, GatewayIntentBits, Collection, Partials } = require('discord.js');
const { REST, Routes } = require('discord.js');
const { createLogger } = require('./utils/logger');
const logger = createLogger('CORE');
const fs = require('fs');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Reaction, Partials.User],
});

client.commands = new Collection();

const commandsDir = path.join(__dirname, 'commands');
if (fs.existsSync(commandsDir)) {
  const folders = fs.readdirSync(commandsDir).filter(item => {
    return fs.statSync(path.join(commandsDir, item)).isDirectory();
  });

  for (const folder of folders) {
    const folderPath = path.join(commandsDir, folder);
    const commandFiles = fs.readdirSync(folderPath).filter(file => file.endsWith('.js'));
    for (const file of commandFiles) {
      const command = require(`./commands/${folder}/${file}`);
      client.commands.set(command.name, command);
      logger.info(`Loaded command: ${command.name} (${folder})`);
    }
  }
} else {
  logger.warn('Commands directory not found.');
}

// Load events
const eventsPath = path.join(__dirname, 'events');
if (fs.existsSync(eventsPath)) {
  const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith('.js'));
  for (const file of eventFiles) {
    const event = require(`./events/${file}`);
    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args));
    }
    logger.info(`Loaded event: ${event.name}`);
  }
} else {
  logger.warn('Events directory not found.');
}

const token = process.env.TOKEN;
if (!token) {
  logger.error('No token found in .env file!');
  process.exit(1);
}

client.login(token).catch(err => {
  logger.error('Failed to login:', err);
  process.exit(1);
});

// Load slash commands
client.slashCommands = new Collection();
const slashCommandsPath = path.join(__dirname, 'slashcommands');
if (fs.existsSync(slashCommandsPath)) {
  const folders = fs.readdirSync(slashCommandsPath).filter(item =>
    fs.statSync(path.join(slashCommandsPath, item)).isDirectory()
  );
  for (const folder of folders) {
    const folderPath = path.join(slashCommandsPath, folder);
    const commandFiles = fs.readdirSync(folderPath).filter(file => file.endsWith('.js'));
    for (const file of commandFiles) {
      const command = require(`./slashcommands/${folder}/${file}`);
      client.slashCommands.set(command.data.name, command);
      logger.info(`Loaded slash command: ${command.data.name} (${folder})`);
    }
  }
}

// Register slash commands with Discord
const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
client.once('clientReady', async () => {
  const commands = client.slashCommands.map(cmd => cmd.data.toJSON());
  try {
    logger.info(`Registering ${commands.length} slash commands...`);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    logger.info('Slash commands registered.');
  } catch (err) {
    logger.error('Failed to register slash commands:', err);
  }
});

// Handle slash command interactions
client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const command = client.slashCommands.get(interaction.commandName);
  if (!command) return;

  try {
    await command.execute(interaction);
  } catch (error) {
    logger.error(`Slash command error (${interaction.commandName}):`, error);
    require('./utils/analytics').logEvent('command_error', { guildId: interaction.guildId, userId: interaction.user.id, meta: { command: interaction.commandName, error_class: error?.constructor?.name || 'Error' } });
    const reply = { content: '❌ An error occurred.', ephemeral: true };
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(reply);
    } else {
      await interaction.reply(reply);
    }
  }
});