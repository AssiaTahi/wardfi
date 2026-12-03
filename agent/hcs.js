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

async function log(topicId, payload) {
  const c = getClient();
  if (!c || !topicId) return null;
  try {
    const msg = JSON.stringify(payload).slice(0, 1024); // one HCS chunk
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(msg).execute(c);
    const rc = await tx.getReceipt(c);
    return rc.topicSequenceNumber ? Number(rc.topicSequenceNumber) : null;
  } catch (e) {
    console.log("   (HCS log failed:", e.message, ")");
    return null;
  }
}

module.exports = { createTopic, log };
