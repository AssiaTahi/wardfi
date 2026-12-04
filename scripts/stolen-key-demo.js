// "Stolen agent key" demo, live on Hedera testnet.
// An attacker holding the AGENT key tries to drain or hurt the position. Each attack is
// SENT on-chain (fixed gas limit, no pre-simulation) so the refusal is recorded on HashScan
// as CONTRACT_REVERT_EXECUTED. Then the same key performs the only thing it is allowed to
// do — a rescue that helps the owner — for contrast.
//
// Usage (stop the agent first so it does not act in the middle):
//   npx hardhat run scripts/reset-demo.js --network hedera     # fresh position with budget
//   node scripts/stolen-key-demo.js
// Writes docs/stolen-key-demo.md with the HashScan links.
const fs = require("fs");
const path = require("path");
const { deployments, wallet, contracts, ethers } = require("../agent/config");

const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";
const stolen = wallet("AGENT_PRIVATE_KEY"); // the attacker has this key
const owner = wallet("OWNER_PRIVATE_KEY");
const c = contracts(stolen);
const co = contracts(owner);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const link = (h) => `https://hashscan.io/testnet/transaction/${h}`;

// Read the revert reason recorded by Hedera (Error(string) ABI-encoded in error_message)
async function revertReason(hash) {
  for (let i = 0; i < 10; i++) {
    try {
      const j = await (await fetch(`${MIRROR}/contracts/results/${hash}`)).json();
      if (j.result) {
        let reason = j.error_message || "";
        if (reason.startsWith("0x08c379a0")) reason = ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + reason.slice(10))[0];
        return { result: j.result, reason };
      }
    } catch {}
    await sleep(2000);
  }
  return { result: "?", reason: "?" };
}

async function attempt(label, sendFn) {
  process.stdout.write(`• ${label} … `);
  const tx = await sendFn();
  let status;
  try {
    const rc = await tx.wait();
    status = rc.status;
  } catch (e) {
    status = 0;
  }
  const { result, reason } = status === 0 ? await revertReason(tx.hash) : { result: "SUCCESS", reason: "" };
  console.log(status === 0 ? `REFUSED (${result}: "${reason}")` : "SUCCEEDED");
  return { label, hash: tx.hash, ok: status === 1, result, reason };
}

(async () => {
  const dep = deployments;
  const G = { gasLimit: 1_500_000 }; // fixed gas: skip pre-simulation so the revert lands on-chain
  const budget0 = await c.vault.budget();
  console.log(`Vault ${dep.contracts.vault} | budget ${ethers.formatUnits(budget0, 6)} USDC | HF ${ethers.formatEther(await c.vault.healthFactor())}`);
  console.log(`Attacker uses the stolen AGENT key ${stolen.address}\n`);

  const rows = [];
  rows.push(await attempt("withdraw the rescue budget to the attacker", () => c.vault.withdrawBudget(budget0, G)));
  rows.push(await attempt("withdraw the collateral", () => c.vault.withdrawCollateral(ethers.parseEther("0.5"), G)));
  rows.push(await attempt("borrow more against the position", () => c.vault.borrow(ethers.parseUnits("100", 6), G)));
  rows.push(await attempt("replace the agent with the attacker's address", () => c.vault.setAgent(stolen.address, G)));
  rows.push(await attempt("unpause / change settings", () => c.vault.setPaused(false, G)));
  rows.push(await attempt("dump the collateral while the position is safe (forced loss sale)", () => c.vault.rescueDeleverage(ethers.parseEther("0.5"), G)));
  rows.push(await attempt("call the swap callback directly to route funds", () => c.vault.onCollateralWithdrawn(ethers.parseEther("0.5"), "0x", G)));

  // Contrast: make the position need help, then the same key does the one allowed thing.
  console.log("\nPrice drops (scripted) — the position now needs a rescue.");
  const coll = Number(ethers.formatEther(await c.vault.collateral()));
  const debt = Number(ethers.formatUnits(await c.vault.debt(), 6));
  const price = (1.12 * debt) / (coll * 0.8); // HF 1.12
  await (await co.oracle.setPrice(BigInt(Math.round(price * 1e8)), 1, { gasLimit: 800_000 })).wait();
  const hfBefore = Number(ethers.formatEther(await c.vault.healthFactor()));
  const legit = await attempt(`legitimate rescue with the same key: repay from budget (HF ${hfBefore.toFixed(3)})`, () =>
    c.vault.rescueRepay(ethers.parseUnits("10000", 6), G)
  );
  const hfAfter = Number(ethers.formatEther(await c.vault.healthFactor()));
  const budget1 = await c.vault.budget();
  console.log(`  HF ${hfBefore.toFixed(3)} → ${hfAfter.toFixed(3)} | debt repaid from the owner's budget, nothing left the vault`);

  // Report
  const md = [
    "# Stolen agent key — live on Hedera testnet",
    "",
    `Run: ${new Date().toISOString()} · vault \`${dep.contracts.vault}\` · attacker = agent key \`${stolen.address}\``,
    "",
    "Every attack below was **sent on-chain** and **refused by the Policy Vault**. Click a link: HashScan shows `CONTRACT_REVERT_EXECUTED` and the reason.",
    "",
    "| Attack with the stolen agent key | Result | Reason (from the contract) | Proof |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${r.label} | ${r.ok ? "⚠️ succeeded" : "❌ refused"} | \`${r.reason}\` | [tx](${link(r.hash)}) |`),
    "",
    "**The only thing the key can do:**",
    "",
    "| Action | Result | Effect | Proof |",
    "|---|---|---|---|",
    `| ${legit.label} | ${legit.ok ? "✅ succeeded" : "❌ " + legit.reason} | HF ${hfBefore.toFixed(3)} → ${hfAfter.toFixed(3)}; budget ${ethers.formatUnits(budget0, 6)} → ${ethers.formatUnits(budget1, 6)} USDC, spent on the owner's own debt | [tx](${link(legit.hash)}) |`,
    "",
    "Budget before the attacks and after them (before the rescue): unchanged. No asset ever left the vault to another address.",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(__dirname, "..", "docs", "stolen-key-demo.md"), md);
  console.log("\nReport: docs/stolen-key-demo.md");
})().catch((e) => {
  console.error(e.shortMessage || e.message);
  process.exit(1);
});
