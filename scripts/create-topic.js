// Create the HCS audit topic once and store its id in deployments/hedera.json.
// Usage: node scripts/create-topic.js
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { createTopic } = require("../agent/hcs");

(async () => {
  const file = path.join(__dirname, "..", "deployments", "hedera.json");
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  if (dep.hcsTopicId) return console.log("Topic already exists:", dep.hcsTopicId);
  const id = await createTopic("WardFi audit trail — guardian decisions and heartbeats");
  dep.hcsTopicId = id;
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log("HCS topic:", id, `https://hashscan.io/testnet/topic/${id}`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
