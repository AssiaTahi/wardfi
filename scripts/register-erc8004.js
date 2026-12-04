// Register the WardFi agent in the official ERC-8004 Identity Registry on Hedera testnet.
// The owner account mints the agent's identity NFT; its agentURI points to the
// registration file (agent card) published in this repository.
// Usage: node scripts/register-erc8004.js            (register once, then write agentId into the card)
const fs = require("fs");
const path = require("path");
const { deployments, wallet, ethers } = require("../agent/config");

// Official ERC-8004 deployment on Hedera testnet (github.com/erc-8004/erc-8004-contracts)
const IDENTITY_REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
const CARD_URI = "https://raw.githubusercontent.com/AssiaTahi/wardfi/main/agent-card/wardfi.agent.json";

const ABI = [
  "function register(string agentURI) returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
];

(async () => {
  const depFile = path.join(__dirname, "..", "deployments", "hedera.json");
  const cardFile = path.join(__dirname, "..", "agent-card", "wardfi.agent.json");
  const dep = JSON.parse(fs.readFileSync(depFile, "utf8"));
  const owner = wallet("OWNER_PRIVATE_KEY");
  const reg = new ethers.Contract(IDENTITY_REGISTRY, ABI, owner);

  let agentId = dep.erc8004 && dep.erc8004.agentId;
  if (agentId == null) {
    const tx = await reg.register(CARD_URI, { gasLimit: 1_000_000 });
    const rc = await tx.wait();
    const ev = rc.logs.map((l) => { try { return reg.interface.parseLog(l); } catch { return null; } }).find((e) => e && e.name === "Registered");
    if (!ev) throw new Error("Registered event not found");
    agentId = Number(ev.args.agentId);
    dep.erc8004 = { identityRegistry: IDENTITY_REGISTRY, agentId, agentURI: CARD_URI, registerTx: rc.hash, owner: owner.address };
    fs.writeFileSync(depFile, JSON.stringify(dep, null, 2));
    console.log(`Registered agentId ${agentId}  https://hashscan.io/testnet/transaction/${rc.hash}`);
  } else {
    console.log(`Already registered: agentId ${agentId}`);
  }

  // Write the registration back into the agent card (ERC-8004 "registrations" field)
  const card = JSON.parse(fs.readFileSync(cardFile, "utf8"));
  card.registrations = [{ agentId, agentRegistry: `eip155:296:${IDENTITY_REGISTRY}` }];
  fs.writeFileSync(cardFile, JSON.stringify(card, null, 2));

  console.log("on-chain owner :", await reg.ownerOf(agentId));
  console.log("on-chain URI   :", await reg.tokenURI(agentId));
})().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
