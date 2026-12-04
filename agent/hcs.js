// Audit trail on Hedera Consensus Service (HCS): every decision + heartbeats.
const { Client, AccountId, PrivateKey, TopicMessageSubmitTransaction, TopicCreateTransaction } = require("@hashgraph/sdk");

let client = null;
function getClient() {
  if (client) return client;
  const id = process.env.HEDERA_ACCOUNT_ID;
  const key = process.env.OWNER_PRIVATE_KEY;
  if (!id || !key) return null;
  client = Client.forTestnet();
  client.setOperator(AccountId.fromString(id), PrivateKey.fromStringECDSA(key.replace(/^0x/, "")));
  return client;
}

async function createTopic(memo) {
  const c = getClient();
  if (!c) throw new Error("HEDERA_ACCOUNT_ID / OWNER_PRIVATE_KEY missing");
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).execute(c);
  const rc = await tx.getReceipt(c);
  return rc.topicId.toString();
}

// Keep a message within one 1024-byte HCS chunk without breaking the JSON:
// compact the options first, then shorten the model's reason.
function fit(payload) {
  const LIMIT = 1024;
  let p = { ...payload };
  let s = JSON.stringify(p);
  if (Buffer.byteLength(s) <= LIMIT) return s;
  if (Array.isArray(p.options)) p.options = p.options.map((o) => `${o.id}:${o.hf_after}`);
  s = JSON.stringify(p);
  while (Buffer.byteLength(s) > LIMIT && p.reason && p.reason.length > 20) {
    p.reason = p.reason.slice(0, Math.floor(p.reason.length * 0.8)) + "…";
    s = JSON.stringify(p);
  }
  return s;
}

async function log(topicId, payload) {
  const c = getClient();
  if (!c || !topicId) return null;
  try {
    const msg = fit(payload); // one HCS chunk, always valid JSON
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(msg).execute(c);
    const rc = await tx.getReceipt(c);
    return rc.topicSequenceNumber ? Number(rc.topicSequenceNumber) : null;
  } catch (e) {
    console.log("   (HCS log failed:", e.message, ")");
    return null;
  }
}

module.exports = { createTopic, log };
