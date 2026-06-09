require("dotenv").config();
const { Client, GatewayIntentBits, EmbedBuilder } = require("discord.js");
const fs = require("fs");

// ─── Config ───────────────────────────────────────────────────────────────────
const TOKEN = process.env.DISCORD_TOKEN;
const SOURCE_CHANNEL_ID = process.env.SOURCE_CHANNEL_ID;   // #updates
const ARCHIVE_CHANNEL_ID = process.env.ARCHIVE_CHANNEL_ID; // #archive
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const CHECK_INTERVAL_MS = 60 * 60 * 1000; // check every hour
const DATA_FILE = "./tracked.json";

// ─── Persistence ──────────────────────────────────────────────────────────────
function loadTracked() {
  if (!fs.existsSync(DATA_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveTracked(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// ─── Client setup ─────────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

let tracked = loadTracked();

// ─── On new message in source channel ─────────────────────────────────────────
client.on("messageCreate", (message) => {
  if (message.author.bot) return;
  if (message.channelId !== SOURCE_CHANNEL_ID) return;

  tracked[message.id] = {
    authorName: message.author.username,
    authorAvatar: message.author.displayAvatarURL(),
    content: message.content || "",
    attachments: message.attachments.map((a) => a.url),
    timestamp: message.createdTimestamp,
    pinned: message.pinned,
  };

  saveTracked(tracked);
  console.log(`[tracked] New message from ${message.author.username} — ID ${message.id}`);
});

// ─── On message deleted from source channel ───────────────────────────────────
client.on("messageDelete", (message) => {
  if (message.channelId !== SOURCE_CHANNEL_ID) return;
  if (tracked[message.id]) {
    delete tracked[message.id];
    saveTracked(tracked);
    console.log(`[untracked] Message ${message.id} was manually deleted`);
  }
});

// ─── Archive check ────────────────────────────────────────────────────────────
async function archiveOldMessages() {
  const now = Date.now();
  const archiveChannel = await client.channels.fetch(ARCHIVE_CHANNEL_ID).catch(() => null);
  const sourceChannel = await client.channels.fetch(SOURCE_CHANNEL_ID).catch(() => null);

  if (!archiveChannel || !sourceChannel) {
    console.error("[error] Could not fetch one or both channels. Check your channel IDs.");
    return;
  }

  for (const [msgId, data] of Object.entries(tracked)) {
    const age = now - data.timestamp;
    if (age < MAX_AGE_MS) continue;
    if (data.pinned) continue; // skip pinned messages

    // Build archive embed
    const embed = new EmbedBuilder()
      .setAuthor({ name: data.authorName, iconURL: data.authorAvatar })
      .setDescription(data.content || "*No text content*")
      .setTimestamp(data.timestamp)
      .setColor(0x5865f2)
      .setFooter({ text: "Archived from #current-updates" });

    // If there's an image attachment, display it in the embed
    const imageAttachment = data.attachments.find((url) =>
      /\.(png|jpg|jpeg|gif|webp)$/i.test(url)
    );
    if (imageAttachment) embed.setImage(imageAttachment);

    // List any non-image attachments as text
    const otherAttachments = data.attachments.filter(
      (url) => !/\.(png|jpg|jpeg|gif|webp)$/i.test(url)
    );
    if (otherAttachments.length > 0) {
      embed.addFields({
        name: "Attachments",
        value: otherAttachments.join("\n"),
      });
    }

    try {
      await archiveChannel.send({ embeds: [embed] });
      console.log(`[archived] Message ${msgId} by ${data.authorName}`);
    } catch (err) {
      console.error(`[error] Could not post to archive channel: ${err.message}`);
      continue;
    }

    // Delete from source channel
    try {
      const original = await sourceChannel.messages.fetch(msgId);
      await original.delete();
      console.log(`[deleted] Message ${msgId} removed from source channel`);
    } catch {
      // Message may already be gone — that's fine
      console.log(`[skipped] Message ${msgId} already deleted from source channel`);
    }

    delete tracked[msgId];
    saveTracked(tracked);
  }
}

// ─── On ready ─────────────────────────────────────────────────────────────────
client.once("ready", async () => {
  console.log(`\n✅ Logged in as ${client.user.tag}`);
  console.log(`   Source channel : ${SOURCE_CHANNEL_ID}`);
  console.log(`   Archive channel: ${ARCHIVE_CHANNEL_ID}`);
  console.log(`   Check interval : every ${CHECK_INTERVAL_MS / 60000} minutes\n`);

  // Backfill: fetch existing messages in source channel on startup
  // so messages posted before the bot was running are also tracked
  try {
    const sourceChannel = await client.channels.fetch(SOURCE_CHANNEL_ID);
    const messages = await sourceChannel.messages.fetch({ limit: 100 });

    let newlyTracked = 0;
    messages.forEach((msg) => {
      if (msg.author.bot) return;
      if (tracked[msg.id]) return; // already tracked

      tracked[msg.id] = {
        authorName: msg.author.username,
        authorAvatar: msg.author.displayAvatarURL(),
        content: msg.content || "",
        attachments: [...msg.attachments.values()].map((a) => a.url),
        timestamp: msg.createdTimestamp,
        pinned: msg.pinned,
      };
      newlyTracked++;
    });

    if (newlyTracked > 0) {
      saveTracked(tracked);
      console.log(`[startup] Backfilled ${newlyTracked} existing message(s) from source channel`);
    }
  } catch (err) {
    console.error(`[startup] Could not backfill messages: ${err.message}`);
  }

  // Run immediately on startup, then on interval
  await archiveOldMessages();
  setInterval(archiveOldMessages, CHECK_INTERVAL_MS);
});

client.login(TOKEN);
