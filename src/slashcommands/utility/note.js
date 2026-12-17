// src/slashcommands/utility/note.js
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder } = require('discord.js');
const { upsertEntry, getEntriesByKey, deleteEntryByUser } = require('../../utils/database');
const { createLogger } = require('../../utils/logger');
const logger = createLogger('SLASH:note');

const MAX_NOTES_PER_GUILD = 5;

// ---------- Database helpers ----------

/**
 * Load a note object by its unique name in a guild.
 * Returns the parsed note data or null if not found.
 */
function getNoteByName(guildId, name) {
  const entry = getEntriesByKey('note', guildId).find(e => e.userid === name);
  if (!entry) return null;
  try {
    return JSON.parse(entry.value);
  } catch (err) {
    logger.warn(`Corrupt note "${name}" in guild ${guildId}`);
    return null;
  }
}

/**
 * Save (upsert) a note object.
 */
function saveNote(guildId, name, noteData) {
  upsertEntry('note', guildId, name, JSON.stringify(noteData));
}

/**
 * Delete a note by name.
 */
function deleteNoteByName(guildId, name) {
  return deleteEntryByUser('note', guildId, name);
}

/**
 * Get the next numeric ID for a note in the guild.
 */
function getNextNoteId(guildId) {
  // Scan all note entries for this guild and extract the stored 'id' field
  const entries = getEntriesByKey('note', guildId);
  const usedIds = entries.map(entry => {
    try { return JSON.parse(entry.value).id; } catch { return 0; }
  }).filter(id => typeof id === 'number' && id > 0);
  if (usedIds.length === 0) return 1;
  const maxUsed = Math.max(...usedIds);
  for (let i = 1; i <= maxUsed + 1; i++) {
    if (!usedIds.includes(i)) return i;
  }
  return 1;
}

/**
 * Count how many notes exist in a guild.
 */
function countNotes(guildId) {
  const entries = getEntriesByKey('note', guildId);
  return entries.length;
}

// ---------- Slash command definition ----------

module.exports = {
  data: new SlashCommandBuilder()
    .setName('note')
    .setDescription('Manage server notes (max 5).')
    // ---- help ----
    .addSubcommand(sub =>
      sub.setName('help')
        .setDescription('Detailed guide on using /note.')
    )
    // ---- create ----
    .addSubcommand(sub =>
      sub.setName('create')
        .setDescription('Create a new note (max 5 per server).')
        .addStringOption(opt =>
          opt.setName('name')
            .setDescription('Note name (max 10 characters, unique)')
            .setRequired(true)
            .setMaxLength(10)
        )
        .addStringOption(opt =>
          opt.setName('content')
            .setDescription('Optional first line of the note')
            .setRequired(false)
        )
        .addBooleanOption(opt =>
          opt.setName('private')
            .setDescription('Only admins can view/modify (default false)')
            .setRequired(false)
        )
    )
    // ---- view ----
    .addSubcommand(sub =>
      sub.setName('view')
        .setDescription('View a note by name.')
        .addStringOption(opt =>
          opt.setName('name')
            .setDescription('The note name')
            .setRequired(true)
            .setMaxLength(10)
        )
    )
    // ---- write (add a line) ----
    .addSubcommand(sub =>
      sub.setName('write')
        .setDescription('Add a line to an existing note.')
        .addStringOption(opt =>
          opt.setName('name')
            .setDescription('The note name')
            .setRequired(true)
            .setMaxLength(10)
        )
        .addStringOption(opt =>
          opt.setName('content')
            .setDescription('The line content to add')
            .setRequired(true)
        )
    )
    // ---- erase (remove a line) ----
    .addSubcommand(sub =>
      sub.setName('erase')
        .setDescription('Remove a specific line from a note.')
        .addStringOption(opt =>
          opt.setName('name')
            .setDescription('The note name')
            .setRequired(true)
            .setMaxLength(10)
        )
        .addIntegerOption(opt =>
          opt.setName('line')
            .setDescription('The line number to delete (1‑based)')
            .setRequired(true)
            .setMinValue(1)
        )
    )
    // ---- delete ----
    .addSubcommand(sub =>
      sub.setName('delete')
        .setDescription('Delete an entire note.')
        .addStringOption(opt =>
          opt.setName('name')
            .setDescription('The note name to delete')
            .setRequired(true)
            .setMaxLength(10)
        )
    )
    // ---- list ----
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('List all notes in this server.')
    ),

  async execute(interaction) {
    const guild = interaction.guild;
    const guildId = guild.id;
    const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageGuild);
    const subcommand = interaction.options.getSubcommand();

    // ---------- HELP ----------
    if (subcommand === 'help') {
      const embed = new EmbedBuilder()
        .setColor(0x27cbfe)
        .setTitle('📝 /note Help Guide')
        .setDescription('Manage server notes (max 5). Notes are text lists with numbered lines.\nEach note has a **name** (max 10 characters) and optional privacy.')
        .addFields(
          {
            name: 'Create a note',
            value: '`/note create <name> [content] [private]`\nCreates a new note. You can add an optional first line. Private notes can only be viewed/modified by admins.',
          },
          {
            name: 'View a note',
            value: '`/note view <name>`\nDisplays the note’s numbered lines.',
          },
          {
            name: 'Add a line',
            value: '`/note write <name> <content>`\nAppends a new line to the note.',
          },
          {
            name: 'Remove a line',
            value: '`/note erase <name> <line>`\nDeletes the specified line number.',
          },
          {
            name: 'Delete a note',
            value: '`/note delete <name>`\nPermanently removes the entire note.',
          },
          {
            name: 'List all notes',
            value: '`/note list`\nShows all note names. Private notes are marked with 🔒 but visible to everyone.',
          },
          {
            name: 'Limits',
            value: 'Max 5 notes per server. Each note name must be unique and ≤10 characters.',
          },
        )
        .setFooter({ text: 'Use /note help to see this again.' });

      return interaction.reply({ embeds: [embed], flags: [MessageFlags.Ephemeral] });
    }

    // ---------- CREATE ----------
    if (subcommand === 'create') {
      const name = interaction.options.getString('name').trim().toLowerCase();
      const content = interaction.options.getString('content');
      const isPrivate = interaction.options.getBoolean('private') || false;

      if (countNotes(guildId) >= MAX_NOTES_PER_GUILD) {
        return interaction.reply({ content: `❌ Maximum ${MAX_NOTES_PER_GUILD} notes already exist.`, flags: [MessageFlags.Ephemeral] });
      }

      if (getNoteByName(guildId, name)) {
        return interaction.reply({ content: `❌ A note named "${name}" already exists.`, flags: [MessageFlags.Ephemeral] });
      }

      const now = new Date().toISOString();
      const userId = interaction.user.id;
      const noteId = getNextNoteId(guildId);
      const lines = [];
      if (content) lines.push(content);

      const noteData = {
        id: noteId,
        name,
        lines,
        private: isPrivate,
        creator: userId,
        editor: userId,
        created: now,
        updated: now,
      };
      saveNote(guildId, name, noteData);
      logger.info(`[${guild.name}] Note "${name}" (ID ${noteId}) created by ${interaction.user.tag}`);
      return interaction.reply(`✅ Note **${name}** created with ID #${noteId}.`);
    }

    // ---------- VIEW ----------
    if (subcommand === 'view') {
      const name = interaction.options.getString('name').trim().toLowerCase();
      const note = getNoteByName(guildId, name);
      if (!note) {
        return interaction.reply({ content: `❌ Note "${name}" not found.`, flags: [MessageFlags.Ephemeral] });
      }
      if (note.private && !isAdmin) {
        return interaction.reply({ content: '🔒 This note is private.', flags: [MessageFlags.Ephemeral] });
      }

      const embed = buildNoteEmbed(note, guild);
      return interaction.reply({ embeds: [embed] });
    }

    // ---------- WRITE ----------
    if (subcommand === 'write') {
      const name = interaction.options.getString('name').trim().toLowerCase();
      const content = interaction.options.getString('content');
      const note = getNoteByName(guildId, name);
      if (!note) {
        return interaction.reply({ content: `❌ Note "${name}" not found.`, flags: [MessageFlags.Ephemeral] });
      }
      if (note.private && !isAdmin) {
        return interaction.reply({ content: '🔒 You cannot modify this private note.', flags: [MessageFlags.Ephemeral] });
      }

      note.lines.push(content);
      note.editor = interaction.user.id;
      note.updated = new Date().toISOString();
      saveNote(guildId, name, note);
      logger.info(`[${guild.name}] Added line to note "${name}" by ${interaction.user.tag}`);
      return interaction.reply(`✅ Line ${note.lines.length} added to **${name}**.`);
    }

    // ---------- ERASE ----------
    if (subcommand === 'erase') {
      const name = interaction.options.getString('name').trim().toLowerCase();
      const lineNum = interaction.options.getInteger('line');
      const note = getNoteByName(guildId, name);
      if (!note) {
        return interaction.reply({ content: `❌ Note "${name}" not found.`, flags: [MessageFlags.Ephemeral] });
      }
      if (note.private && !isAdmin) {
        return interaction.reply({ content: '🔒 You cannot modify this private note.', flags: [MessageFlags.Ephemeral] });
      }
      if (lineNum < 1 || lineNum > note.lines.length) {
        return interaction.reply({ content: `❌ Invalid line number. The note has ${note.lines.length} lines.`, flags: [MessageFlags.Ephemeral] });
      }

      note.lines.splice(lineNum - 1, 1);
      note.editor = interaction.user.id;
      note.updated = new Date().toISOString();
      saveNote(guildId, name, note);
      logger.info(`[${guild.name}] Erased line ${lineNum} from note "${name}" by ${interaction.user.tag}`);
      return interaction.reply(`✅ Line ${lineNum} removed from **${name}**.`);
    }

    // ---------- DELETE ----------
    if (subcommand === 'delete') {
      const name = interaction.options.getString('name').trim().toLowerCase();
      const note = getNoteByName(guildId, name);
      if (!note) {
        return interaction.reply({ content: `❌ Note "${name}" not found.`, flags: [MessageFlags.Ephemeral] });
      }
      if (note.private && !isAdmin) {
        return interaction.reply({ content: '🔒 You cannot delete this private note.', flags: [MessageFlags.Ephemeral] });
      }
      // Optional: allow only creator or admin to delete
      if (note.creator !== interaction.user.id && !isAdmin) {
        return interaction.reply({ content: '❌ You can only delete your own notes.', flags: [MessageFlags.Ephemeral] });
      }

      deleteNoteByName(guildId, name);
      logger.info(`[${guild.name}] Note "${name}" deleted by ${interaction.user.tag}`);
      return interaction.reply(`🗑️ Note **${name}** deleted.`);
    }

    // ---------- LIST ----------
    if (subcommand === 'list') {
      const entries = getEntriesByKey('note', guildId);
      if (entries.length === 0) {
        return interaction.reply({ content: '📭 No notes stored yet.', flags: [MessageFlags.Ephemeral] });
      }

      // Parse all entries
      const notes = entries.map(entry => {
        try { return JSON.parse(entry.value); } catch { return null; }
      }).filter(n => n !== null);

      // Sort by internal ID ascending
      notes.sort((a, b) => a.id - b.id);

      const lines = notes.map(n => {
        const lock = n.private ? ' 🔒' : '';
        return `**#${n.id}** – ${n.name}${lock}`;
      });

      const embed = new EmbedBuilder()
        .setColor(0x27cbfe)
        .setTitle('📋 Server Notes')
        .setDescription(lines.join('\n'))
        .setFooter({ text: `Total: ${notes.length} / ${MAX_NOTES_PER_GUILD}` });

      return interaction.reply({ embeds: [embed] });
    }
  },
};

// ---------- Embed builder ----------

function buildNoteEmbed(note, guild) {
  const embed = new EmbedBuilder()
    .setColor(0x27cbfe)
    .setTitle(`📝 ${note.name}`)
    .setDescription(formatLines(note.lines))
    .setFooter({
      text: `ID #${note.id} | Created by ${guild.members.cache.get(note.creator)?.displayName || note.creator} | Updated: ${new Date(note.updated).toLocaleString()}`,
    });

  return embed;
}

function formatLines(lines) {
  if (lines.length === 0) return '*No lines yet.*';
  return lines.map((text, i) => {
    const num = String(i + 1).padStart(2, '0');
    return `${num}    ${text}`;
  }).join('\n');
}