// Notifications: Discord webhook (optional) + console.
async function notify(text) {
  const line = `[${new Date().toLocaleTimeString("fr-FR")}] ${text}`;
  console.log("📣", line);
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "WardFi", content: text.slice(0, 1900) }),
    });
  } catch (e) {
    console.log("   (Discord notification failed:", e.message, ")");
  }
}

module.exports = { notify };
