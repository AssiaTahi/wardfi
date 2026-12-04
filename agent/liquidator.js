// Competing liquidator bot for the duel: liquidates any watched position below HF 1.0.
// Usage: node agent/liquidator.js
const fs = require("fs");
const path = require("path");
const { ROOT, deployments, wallet, contracts, ethers } = require("./config");
const { notify } = require("./notify");

const STATE_FILE = path.join(ROOT, "state", "liquidator.json");
const events = [];
function persist() {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify({ updatedAt: Date.now(), totalPenaltyUsd: totalProfitUsd, events }, null, 2));
}

const TICK_MS = Number(process.env.LIQUIDATOR_TICK_MS || 4000);
const liq = wallet("LIQUIDATOR_PRIVATE_KEY");
const c = contracts(liq);
const targets = [
  ["protected", deployments.contracts.vault],
  ["unprotected", deployments.contracts.unprotectedVault],
];
let totalProfitUsd = 0;

async function tick() {
  for (const [label, addr] of targets) {
    const hf = await c.lend.healthFactor(addr);
    if (hf >= ethers.parseEther("1")) continue;
    const debt = await c.lend.debtOf(addr);
    const repay = debt / 2n;
    try {
      const tx = await c.lend.liquidate(addr, repay, { gasLimit: 1_500_000 });
      const rc = await tx.wait();
      const ev = rc.logs.map((l) => { try { return c.lend.interface.parseLog(l); } catch { return null; } }).find((e) => e && e.name === "Liquidated");
      const penalty = ev ? Number(ethers.formatEther(ev.args.penaltyUsd18)) : 0;
      totalProfitUsd += penalty;
      events.push({ t: new Date().toISOString(), target: label, vault: addr, repaidUsdc: Number(ethers.formatUnits(repay, 6)), penaltyUsd: penalty, tx: rc.hash });
      persist();
      await notify(`💀 Liquidator hit the ${label} position: repaid ${ethers.formatUnits(repay, 6)} USDC, penalty taken ${penalty.toFixed(2)} USD (testnet). https://hashscan.io/testnet/transaction/${rc.hash}`);
    } catch (e) {
      console.log(`liquidation of ${label} failed:`, e.shortMessage || e.message);
    }
  }
}

(async () => {
  console.log(`Liquidator ${liq.address} watching ${targets.length} positions`);
  persist();
  for (;;) {
    try { await tick(); } catch (e) { console.log("tick error:", e.shortMessage || e.message); }
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
})();
